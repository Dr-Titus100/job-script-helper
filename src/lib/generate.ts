import type { JobForm, ScriptLine } from './types';
import { explain } from './explain';
import { getPartition, getPreset, instanceStyle } from './presets';
import { lsfLines, pbsLines } from './formats';
import { formatSlurmTime, toMinutes } from './time';
import { explainOptionLine } from './options';
import { s3After, s3Before } from './s3';

/** Memory as Slurm writes it: whole gigabytes as G, anything else in M. */
export function formatMem(gb: number): string {
  if (Number.isInteger(gb)) return `${gb}G`;
  return `${Math.round(gb * 1024)}M`;
}

/** Module names from a free-text field: one per line, or split by spaces or commas. */
export function splitModules(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((m) => m.trim())
    .filter(Boolean);
}

/** Command lines, without trailing blank lines. */
export function commandLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  while (lines.length && lines[0] === '') lines.shift();
  return lines;
}

/** The extra Slurm options, one per entry, without blank lines. */
export function extraOptions(form: JobForm): string[] {
  return (form.extraDirectives ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^#SBATCH\s+/, ''))
    .filter(Boolean);
}

/** Output file name, filling in a sensible default when the field is empty. */
export function outputPath(form: JobForm): string {
  const value = form.output.trim();
  if (value) return value;
  return form.arrayEnabled ? 'slurm-%A_%a.out' : 'slurm-%j.out';
}

/**
 * Turns the form into script lines. Each #SBATCH line and setup line
 * carries its explanation. Values are used as typed, so the validator is
 * where bad values get reported.
 */
export function generateLines(form: JobForm): ScriptLine[] {
  if (form.format === 'pbs') return form.commentLines ? withComments(pbsLines(form)) : pbsLines(form);
  if (form.format === 'lsf') return form.commentLines ? withComments(lsfLines(form)) : lsfLines(form);
  const lines: ScriptLine[] = [];
  const directive = (key: string, flag: string, value?: string | number) => {
    // sbatch splits option lines at spaces, so a value with a space needs quotes.
    const v = typeof value === 'string' && /\s/.test(value) ? `"${value.replace(/"/g, '')}"` : value;
    const text = value === undefined ? `#SBATCH --${flag}` : `#SBATCH --${flag}=${v}`;
    lines.push({ text, key, kind: 'directive', explain: explain(key, form) });
  };
  const command = (text: string, key?: string) => {
    lines.push({ text, key, kind: 'command', explain: key ? explain(key, form) : undefined });
  };

  lines.push({ text: '#!/bin/bash', key: 'shebang', kind: 'shebang', explain: explain('shebang', form) });

  if (form.jobName.trim()) directive('job-name', 'job-name', form.jobName.trim());
  if (form.account.trim()) directive('account', 'account', form.account.trim());
  const known = getPartition(getPreset(form.cluster), form.partition.trim());
  const slurmPartition = known ? (known.partition === undefined ? known.name : known.partition) : form.partition.trim();
  if (slurmPartition) directive('partition', 'partition', slurmPartition);
  if (known?.qos) directive('qos', 'qos', known.qos);
  if (known?.constraint) directive('constraint', 'constraint', known.constraint);
  if (instanceStyle(getPreset(form.cluster)) && form.instanceType.trim()) directive('aws-instance', 'constraint', form.instanceType.trim());
  directive('nodes', 'nodes', form.nodes);
  directive('ntasks', 'ntasks', form.ntasks);
  directive('cpus-per-task', 'cpus-per-task', form.cpusPerTask);
  if (form.memGB > 0) {
    if (form.memMode === 'per-cpu') directive('mem-per-cpu', 'mem-per-cpu', formatMem(form.memGB));
    else directive('mem', 'mem', formatMem(form.memGB));
  }
  if (form.gpus > 0) {
    const type = form.gpuType.trim();
    const count = type ? `${type}:${form.gpus}` : `${form.gpus}`;
    if (getPreset(form.cluster).gpuFlag === 'gpus-per-node') directive('gres', 'gpus-per-node', count);
    else directive('gres', 'gres', `gpu:${count}`);
  }
  directive('time', 'time', formatSlurmTime(toMinutes(form.days, form.hours, form.minutes)));
  if (form.arrayEnabled && form.arraySpec.trim()) directive('array', 'array', form.arraySpec.trim());
  directive('output', 'output', outputPath(form));
  if (form.error.trim()) directive('error', 'error', form.error.trim());
  if (form.mailTypes.length) directive('mail-type', 'mail-type', form.mailTypes.join(','));
  if (form.mailUser.trim()) directive('mail-user', 'mail-user', form.mailUser.trim());
  if (form.exclusive) directive('exclusive', 'exclusive');
  for (const opt of extraOptions(form)) {
    lines.push({ text: `#SBATCH ${opt}`, kind: 'directive', explain: explainOptionLine(opt) });
  }

  lines.push({ text: '', kind: 'blank' });
  command('echo "Job $SLURM_JOB_ID started on $(hostname) at $(date)"', 'job-info');
  if (form.arrayEnabled) command('echo "Array task $SLURM_ARRAY_TASK_ID"', 'array-info');

  const modules = splitModules(form.modules);
  const conda = form.condaEnv.trim();
  if (modules.length || conda || form.cpusPerTask > 1) lines.push({ text: '', kind: 'blank' });
  if (modules.length) command(`module load ${modules.join(' ')}`, 'module');
  if (conda) {
    command('eval "$(conda shell.bash hook)"', 'conda-hook');
    command(`conda activate ${conda}`, 'conda-activate');
  }
  if (form.cpusPerTask > 1) command('export OMP_NUM_THREADS=$SLURM_CPUS_PER_TASK', 'omp');

  const before = s3Before(form);
  if (before.length) {
    lines.push({ text: '', kind: 'blank' });
    for (const l of before) command(l.text, l.key);
  }

  const cmds = commandLines(form.command);
  if (cmds.length) {
    lines.push({ text: '', kind: 'blank' });
    let explained = false;
    for (const text of cmds) {
      if (text.trim().startsWith('#')) {
        lines.push({ text, kind: 'comment' });
      } else if (!explained) {
        command(text, 'command');
        explained = true;
      } else {
        command(text);
      }
    }
  }

  const after = s3After(form);
  if (after.length) {
    lines.push({ text: '', kind: 'blank' });
    for (const l of after) command(l.text, l.key);
  }

  return form.commentLines ? withComments(lines) : lines;
}

/** Wraps text into comment lines no wider than about 78 characters. */
export function wrapComment(text: string, width = 78): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '#';
  for (const word of words) {
    if (line.length + 1 + word.length > width && line !== '#') {
      out.push(line);
      line = '#';
    }
    line += ` ${word}`;
  }
  if (line !== '#') out.push(line);
  return out;
}

/** Puts each explanation as a comment above its line. The shebang stays first. */
function withComments(lines: ScriptLine[]): ScriptLine[] {
  const out: ScriptLine[] = [];
  for (const line of lines) {
    if (line.explain && line.kind !== 'shebang') {
      for (const c of wrapComment(line.explain)) out.push({ text: c, kind: 'comment' });
    }
    out.push(line);
  }
  return out;
}

/** The finished script text, ending with a newline. */
export function generateScript(form: JobForm): string {
  return generateLines(form).map((l) => l.text).join('\n') + '\n';
}
