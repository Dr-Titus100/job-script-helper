import type { JobForm, ScriptLine } from './types';
import { explain } from './explain';
import { toMinutes } from './time';
import { s3After, s3Before } from './s3';
import { getPreset } from './presets';

/**
 * PBS Pro and LSF versions of the same job. The form is the same, and these
 * functions turn it into the other scheduler's directives. Slurm variables
 * in the command are swapped for the matching ones.
 */

const SLURM_TO_PBS: Record<string, string> = {
  SLURM_ARRAY_TASK_ID: 'PBS_ARRAY_INDEX',
  SLURM_ARRAY_JOB_ID: 'PBS_ARRAY_ID',
  SLURM_JOB_ID: 'PBS_JOBID',
  SLURM_JOBID: 'PBS_JOBID',
  SLURM_SUBMIT_DIR: 'PBS_O_WORKDIR',
  SLURM_JOB_NAME: 'PBS_JOBNAME',
};

const SLURM_TO_LSF: Record<string, string> = {
  SLURM_ARRAY_TASK_ID: 'LSB_JOBINDEX',
  SLURM_ARRAY_JOB_ID: 'LSB_JOBID',
  SLURM_JOB_ID: 'LSB_JOBID',
  SLURM_JOBID: 'LSB_JOBID',
  SLURM_SUBMIT_DIR: 'LS_SUBCWD',
  SLURM_JOB_NAME: 'LSB_JOBNAME',
};

/** Swaps Slurm environment variables for another scheduler's. Returns the new text and the names it changed. */
export function translateVars(text: string, table: Record<string, string>): { text: string; changed: string[] } {
  const changed: string[] = [];
  const out = text.replace(/\$(\{?)(SLURM_[A-Z_]+)(\}?)/g, (whole, open: string, name: string, close: string) => {
    const to = table[name];
    if (!to) return whole;
    if (!changed.includes(name)) changed.push(name);
    return `$${open}${to}${close}`;
  });
  return { text: out, changed };
}

export const pbsVars = (text: string) => translateVars(text, SLURM_TO_PBS);
export const lsfVars = (text: string) => translateVars(text, SLURM_TO_LSF);

const pad = (n: number) => String(n).padStart(2, '0');

/** Shared numbers both formats need. */
export function shape(form: JobForm) {
  const nodes = Math.max(1, Math.floor(form.nodes) || 1);
  const ntasks = Math.max(1, Math.floor(form.ntasks) || 1);
  const cpusPerTask = Math.max(1, Math.floor(form.cpusPerTask) || 1);
  const tasksPerNode = Math.ceil(ntasks / nodes);
  const cpusPerNode = tasksPerNode * cpusPerTask;
  const memPerNodeGB = form.memMode === 'per-cpu' ? form.memGB * cpusPerNode : form.memGB;
  const minutes = toMinutes(form.days, form.hours, form.minutes);
  return { nodes, ntasks, cpusPerTask, tasksPerNode, cpusPerNode, memPerNodeGB, minutes };
}

/** Memory as PBS writes it, such as 16gb or 1536mb. */
export function pbsMem(gb: number): string {
  return Number.isInteger(gb) ? `${gb}gb` : `${Math.ceil(gb * 1024)}mb`;
}

/** Memory as LSF writes it in rusage, such as 4GB or 1536MB. */
export function lsfMem(gb: number): string {
  return Number.isInteger(gb) ? `${gb}GB` : `${Math.ceil(gb * 1024)}MB`;
}

/** The PBS array spec, keeping only the parts PBS Pro reads: one range with an optional step. */
export function pbsArray(spec: string): string {
  return spec.trim().split('%')[0].split(',')[0];
}

/** Slurm file name patterns turned into LSF ones. %x has no LSF match, so the job name goes in. */
export function lsfPath(path: string, jobName: string): string {
  return path
    .replace(/%A/g, '%J')
    .replace(/%j/g, '%J')
    .replace(/%a/g, '%I')
    .replace(/%x/g, jobName.trim() || 'job');
}

type Push = (text: string, key?: string, kind?: ScriptLine['kind']) => void;

function body(form: JobForm, lines: ScriptLine[], push: Push, vars: (t: string) => { text: string }): void {
  const modules = form.modules.split(/[\s,]+/).filter(Boolean);
  const conda = form.condaEnv.trim();
  if (modules.length || conda || form.cpusPerTask > 1) lines.push({ text: '', kind: 'blank' });
  if (modules.length) push(`module load ${modules.join(' ')}`, 'module');
  if (conda) {
    push('eval "$(conda shell.bash hook)"', 'conda-hook');
    push(`conda activate ${conda}`, 'conda-activate');
  }
  if (form.cpusPerTask > 1) push(`export OMP_NUM_THREADS=${Math.floor(form.cpusPerTask)}`, 'omp');

  const before = s3Before(form);
  if (before.length) {
    lines.push({ text: '', kind: 'blank' });
    for (const l of before) push(vars(l.text).text, l.key);
  }

  const cmds = form.command.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
  while (cmds.length && !cmds[cmds.length - 1]) cmds.pop();
  while (cmds.length && !cmds[0]) cmds.shift();
  const after = s3After(form);
  const upload = () => {
    if (!after.length) return;
    lines.push({ text: '', kind: 'blank' });
    for (const l of after) push(vars(l.text).text, l.key);
  };
  if (!cmds.length) return upload();
  lines.push({ text: '', kind: 'blank' });
  let explained = false;
  for (const raw of cmds) {
    const text = vars(raw).text;
    if (text.trim().startsWith('#')) lines.push({ text, kind: 'comment' });
    else if (!explained) {
      push(text, 'command');
      explained = true;
    } else push(text);
  }
  upload();
}

export function pbsLines(form: JobForm): ScriptLine[] {
  const s = shape(form);
  const lines: ScriptLine[] = [];
  const push: Push = (text, key, kind = 'command') => lines.push({ text, key, kind, explain: key ? explain(key, form) : undefined });
  const d = (text: string, key: string) => push(`#PBS ${text}`, key, 'directive');

  push('#!/bin/bash', 'shebang', 'shebang');
  if (form.jobName.trim()) d(`-N ${form.jobName.trim()}`, 'pbs-name');
  if (form.account.trim()) d(`-A ${form.account.trim()}`, 'pbs-account');
  if (form.partition.trim()) d(`-q ${form.partition.trim()}`, 'pbs-queue');

  const preset = getPreset(form.cluster);
  const pbs = preset.scheduler === 'pbs' ? preset.pbs : undefined;
  if (pbs?.wholeNodes) {
    d(`-l select=${s.nodes}`, 'pbs-select-whole');
  } else {
    const chunk = [`select=${s.nodes}`, `ncpus=${s.cpusPerNode}`, `mpiprocs=${s.tasksPerNode}`];
    if (s.cpusPerTask > 1) chunk.push(`ompthreads=${s.cpusPerTask}`);
    if (form.memGB > 0) chunk.push(`mem=${pbsMem(s.memPerNodeGB)}`);
    if (form.gpus > 0) chunk.push(`ngpus=${Math.floor(form.gpus)}`);
    d(`-l ${chunk.join(':')}`, 'pbs-select');
  }

  const hours = Math.floor(s.minutes / 60);
  d(`-l walltime=${pad(hours)}:${pad(s.minutes % 60)}:00`, 'pbs-walltime');
  if (pbs?.wholeNodes) d('-l place=scatter', 'pbs-scatter');
  else if (form.exclusive) d('-l place=excl', 'pbs-place');
  if (pbs?.filesystems) d(`-l filesystems=${pbs.filesystems}`, 'pbs-filesystems');
  if (form.arrayEnabled && form.arraySpec.trim()) d(`-J ${pbsArray(form.arraySpec)}`, 'pbs-array');

  const out = form.output.trim();
  const err = form.error.trim();
  const usable = (p: string) => p && !p.includes('%');
  if (usable(out)) d(`-o ${out}`, 'pbs-output');
  if (usable(err)) d(`-e ${err}`, 'pbs-error');
  else d('-j oe', 'pbs-join');

  const flags = [form.mailTypes.includes('BEGIN') ? 'b' : '', form.mailTypes.includes('END') ? 'e' : '', form.mailTypes.includes('FAIL') ? 'a' : '']
    .filter(Boolean)
    .join('');
  if (flags) d(`-m ${flags}`, 'pbs-mail');
  if (form.mailUser.trim()) d(`-M ${form.mailUser.trim()}`, 'pbs-mail-user');

  lines.push({ text: '', kind: 'blank' });
  push('cd "$PBS_O_WORKDIR"', 'pbs-cd');
  push('echo "Job $PBS_JOBID started on $(hostname) at $(date)"', 'job-info');
  if (form.arrayEnabled) push('echo "Array task $PBS_ARRAY_INDEX"', 'array-info');
  body(form, lines, push, pbsVars);
  return lines;
}

export function lsfLines(form: JobForm): ScriptLine[] {
  const s = shape(form);
  const lines: ScriptLine[] = [];
  const push: Push = (text, key, kind = 'command') => lines.push({ text, key, kind, explain: key ? explain(key, form) : undefined });
  const d = (text: string, key: string) => push(`#BSUB ${text}`, key, 'directive');
  const name = form.jobName.trim() || 'job';

  push('#!/bin/bash', 'shebang', 'shebang');
  if (form.arrayEnabled && form.arraySpec.trim()) {
    const [range, limit] = form.arraySpec.trim().split('%');
    d(`-J "${name}[${range}]${limit ? `%${limit}` : ''}"`, 'lsf-array');
  } else if (form.jobName.trim()) {
    d(`-J ${name}`, 'lsf-name');
  }
  if (form.account.trim()) d(`-P ${form.account.trim()}`, 'lsf-project');
  if (form.partition.trim()) d(`-q ${form.partition.trim()}`, 'lsf-queue');

  const slots = s.ntasks * s.cpusPerTask;
  d(`-n ${slots}`, 'lsf-slots');
  d(s.nodes === 1 ? '-R "span[hosts=1]"' : `-R "span[ptile=${s.cpusPerNode}]"`, s.nodes === 1 ? 'lsf-span-one' : 'lsf-span-ptile');
  if (form.memGB > 0) {
    const perSlot = form.memMode === 'per-cpu' ? form.memGB : s.memPerNodeGB / s.cpusPerNode;
    d(`-R "rusage[mem=${lsfMem(Math.round(perSlot * 1024) / 1024)}]"`, 'lsf-mem');
  }
  if (form.gpus > 0) {
    const type = form.gpuType.trim();
    d(`-gpu "num=${Math.floor(form.gpus)}${type ? `:gmodel=${type}` : ''}"`, 'lsf-gpu');
  }
  d(`-W ${Math.floor(s.minutes / 60)}:${pad(s.minutes % 60)}`, 'lsf-walltime');

  const out = form.output.trim() || (form.arrayEnabled ? 'lsf-%J_%I.out' : 'lsf-%J.out');
  d(`-o ${lsfPath(out, name)}`, 'lsf-output');
  if (form.error.trim()) d(`-e ${lsfPath(form.error.trim(), name)}`, 'lsf-error');
  if (form.mailTypes.includes('BEGIN')) d('-B', 'lsf-mail-begin');
  if (form.mailTypes.includes('END') || form.mailTypes.includes('FAIL')) d('-N', 'lsf-mail-end');
  if (form.mailUser.trim()) d(`-u ${form.mailUser.trim()}`, 'lsf-mail-user');
  if (form.exclusive) d('-x', 'lsf-exclusive');

  lines.push({ text: '', kind: 'blank' });
  push('echo "Job $LSB_JOBID started on $(hostname) at $(date)"', 'job-info');
  if (form.arrayEnabled) push('echo "Array task $LSB_JOBINDEX"', 'array-info');
  body(form, lines, push, lsfVars);
  return lines;
}
