import type { JobForm, MailType, Partition, ScriptLine, Severity, Warning } from './types';
import { INSTANCE_PATTERN, defaultForm, getPreset, instanceStyle } from './presets';
import { validate } from './validate';
import { s3After, s3Before } from './s3';
import { describeMinutes, parseSlurmTime } from './time';
import { DIRECTIVES, formatOption, parseMemMB, parseOptions, parseTimeValue } from './options';

export { DIRECTIVES, parseMemMB, parseOptions, parseTimeValue, tokenize } from './options';
export type { Option } from './options';

/**
 * "Explain my script": reads a pasted Slurm script, explains each line,
 * and runs the same checks as the form. It also catches mistakes that only
 * show up in a hand-written script, such as an #SBATCH line placed after
 * the first command.
 */

export interface ExplainedScript {
  lines: ScriptLine[];
  /** The script as form settings, so it can be edited in the form. */
  form: JobForm;
  warnings: Warning[];
  scheduler: 'slurm' | 'pbs' | 'lsf' | 'none';
}


/** Plain explanations for common shell lines in a job script. */
const COMMANDS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^module\s+(?:load|add)\s+(.+)$/, (m) => `Loads ${m[1].trim().split(/\s+/).length === 1 ? 'the module' : 'the modules'} ${m[1].trim()}, which put the software on the path inside the job.`],
  [/^module\s+purge\b/, () => 'Unloads every module, so the job starts from a clean slate.'],
  [/^module\s+list\b/, () => 'Prints the loaded modules into the log, which helps when you ask for support.'],
  [/^module\s+(?:use)\s+(.+)$/, (m) => `Adds ${m[1]} to the places module looks for software.`],
  [/^eval\s+"\$\((?:conda|mamba|micromamba)\s+shell/, () => 'Makes the conda command work inside a batch job, where your login settings are not read.'],
  [/^(?:source|\.)\s+\S*conda\.sh/, () => 'Sets up conda so the activate command works inside the job.'],
  [/^(?:conda|mamba|micromamba)\s+activate\s+(\S+)/, (m) => `Switches to the conda environment "${m[1]}".`],
  [/^(?:source|\.)\s+(?:\S*\/)?activate\s+(\S+)/, (m) => `Switches to the environment "${m[1]}" with the older activate command.`],
  [/^(?:source|\.)\s+(\S+\/bin\/activate)\b/, (m) => `Switches to the Python virtual environment in ${m[1].replace(/\/bin\/activate$/, '')}.`],
  [/^export\s+OMP_NUM_THREADS=/, () => 'Tells threaded programs how many cores to use.'],
  [/^export\s+([A-Za-z_][A-Za-z0-9_]*)=/, (m) => `Sets the environment variable ${m[1]} for the rest of the script.`],
  [/^srun\b/, () => 'Starts the program as a job step, with the tasks and CPUs the job asked for.'],
  [/^(?:mpirun|mpiexec)\b/, () => 'Starts the program as MPI processes across the job\'s tasks.'],
  [/^cd\s*$/, () => 'Moves to your home folder.'],
  [/^cd\s+(.+)$/, (m) => `Moves to the folder ${m[1]}.`],
  [/^aws\s+s3\s+sync\s+["']?(s3:\/\/[^"'\s]+)["']?\s+["']?([^"'\s]+)["']?(\s*\|\|.*)?$/, (m) => `Copies the S3 folder ${m[1]} into ${m[2]}. sync skips files that are already there and unchanged.${m[3] ? ' If the copy fails, the part after || runs.' : ''}`],
  [/^aws\s+s3\s+sync\s+["']?([^"'\s]+)["']?\s+["']?(s3:\/\/[^"'\s]+)["']?(\s*\|\|.*)?$/, (m) => `Uploads ${m[1]} to ${m[2]}. sync skips files that S3 already has.${m[3] ? ' If the upload fails, the part after || runs.' : ''}`],
  [/^aws\s+s3\s+cp\s+"?(s3:\/\/\S+?)"?\s/, (m) => `Copies ${m[1]} from S3 into the job.`],
  [/^aws\s+s3\s+cp\s/, () => 'Copies files to S3.'],
  [/^aws\s+s3\b/, () => 'Works with files in Amazon S3.'],
  [/^gcloud\s+storage\s+rsync\b/, () => 'Copies a folder to or from Google Cloud Storage, skipping files that are already there and unchanged.'],
  [/^gcloud\s+storage\s+cp\b/, () => 'Copies files to or from Google Cloud Storage.'],
  [/^(gcloud\s+storage|gsutil)\b/, () => 'Works with files in Google Cloud Storage.'],
  [/^azcopy\s+(copy|cp|sync)\b/, () => 'Copies files to or from Azure Blob Storage with azcopy.'],
  [/^azcopy\s+login\b/, () => 'Signs azcopy in to Azure.'],
  [/^export\s+AZCOPY_AUTO_LOGIN_TYPE=MSI$/, () => 'Tells azcopy to sign in with the managed identity of the VM, so no keys go in the script.'],
  [/^status=\$\?$/, () => 'Saves the exit code of the command before it, so the script can report it later.'],
  [/^exit\s+"?\$status"?$/, () => 'Ends the job with the saved exit code, so a failed run still shows as failed.'],
  [/^mkdir\b/, () => 'Creates a folder.'],
  [/^(?:cp|rsync)\b/, () => 'Copies files.'],
  [/^mv\b/, () => 'Moves or renames files.'],
  [/^set\s+-[a-z]*e/, () => 'Stops the script at the first command that fails.'],
  [/^set\s+-[a-z]*x/, () => 'Prints each command before it runs, which helps when you debug.'],
  [/^\S+=\$\(sed\s+-n\s+"\$\{?SLURM_ARRAY_TASK_ID\}?p"/, () => 'Picks the line of a file whose number matches this array task.'],
  [/^(?:python3?|python\d\.\d+)\s+(\S+)/, (m) => `Runs the Python script ${m[1]}.`],
  [/^Rscript\s+(\S+)/, (m) => `Runs the R script ${m[1]}.`],
  [/^julia\s+(\S+)/, (m) => `Runs the Julia script ${m[1]}.`],
  [/^matlab\b/, () => 'Runs MATLAB without its window.'],
  [/^nvidia-smi\b/, () => 'Prints the GPUs the job can see, which confirms the GPU request worked.'],
  [/^echo\b/, () => 'Prints a message into the output file.'],
  [/^(?:date|hostname)\b/, () => 'Prints the date or the node name into the output file.'],
  [/^sleep\s+(\d+)/, (m) => `Waits ${m[1]} seconds.`],
  [/^wait\s*$/, () => 'Waits for every background command to finish before the job ends.'],
  [/^exit\b/, () => 'Ends the script here.'],
];

function explainCommand(text: string): string | undefined {
  const t = text.trim();
  for (const [re, fn] of COMMANDS) {
    const m = t.match(re);
    if (m) return fn(m);
  }
  return undefined;
}

const MAIL: MailType[] = ['BEGIN', 'END', 'FAIL'];

export function explainScript(input: string, presetId: string): ExplainedScript {
  const preset = getPreset(presetId);
  const warnings: Warning[] = [];
  const add = (id: string, severity: Severity, message: string) => warnings.push({ id, severity, message });

  if (/\r\n/.test(input)) {
    add('dos-line-breaks', 'error', 'The script has Windows line breaks, and sbatch refuses it. Run dos2unix on the file, or save it with Unix line endings.');
  }
  const rawLines = input.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const lines: ScriptLine[] = [];
  const seen = new Map<string, number>();
  const opts = new Map<string, string>();
  let headerOpen = true;
  let firstCommandLine = 0;
  let pbs = 0;
  let lsf = 0;
  let sbatch = 0;
  const modules: string[] = [];
  let conda = '';
  const commands: string[] = [];

  rawLines.forEach((text, i) => {
    const n = i + 1;
    const trimmed = text.trim();
    if (i === 0 && trimmed.startsWith('#!')) {
      lines.push({ text, kind: 'shebang', explain: /bash|sh\b/.test(trimmed) ? 'Runs the script with this shell. It must be the first line.' : 'Picks the program that runs the script. It must be the first line.' });
      return;
    }
    if (/^#SBATCH\b/.test(text)) {
      sbatch++;
      if (!headerOpen) {
        lines.push({ text, kind: 'directive', explain: 'Slurm ignores this line, because it comes after the first command.' });
        add(`late-sbatch-${n}`, 'error', `Line ${n} comes after the first command on line ${firstCommandLine}, so Slurm ignores it. Move every #SBATCH line above the first command.`);
        return;
      }
      const parsed = parseOptions(text.slice(7));
      const parts: string[] = [];
      for (const o of parsed) {
        if (!o.known) {
          parts.push(`--${o.name} is not in this tool's list. The sbatch manual describes it.`);
          add(`unknown-${o.name}`, 'note', `Line ${n} uses --${o.name}, which this page does not explain yet. Check it in the sbatch manual.`);
        } else {
          parts.push(DIRECTIVES[o.name](o.value));
        }
        if (seen.has(o.name)) {
          add(`dup-${o.name}`, 'warning', `--${o.name} is set on line ${seen.get(o.name)} and again on line ${n}. Slurm uses the last one, which is easy to miss.`);
        }
        seen.set(o.name, n);
        opts.set(o.name, o.value);
      }
      lines.push({ text, kind: 'directive', explain: parts.join(' ') || 'An #SBATCH line with no option.' });
      return;
    }
    if (/^\s*#\s*SBATCH/i.test(text)) {
      lines.push({ text, kind: 'comment', explain: 'Slurm reads only lines that start with exactly #SBATCH, so this line is a plain comment.' });
      add(`sbatch-typo-${n}`, 'warning', `Line ${n} looks like an #SBATCH line, but Slurm skips it. Write #SBATCH at the very start of the line, in capitals, with no space after the #.`);
      return;
    }
    if (/^#PBS\b/.test(text)) {
      pbs++;
      lines.push({ text, kind: 'directive', explain: 'A PBS directive. Slurm ignores it.' });
      return;
    }
    if (/^#BSUB\b/.test(text)) {
      lsf++;
      lines.push({ text, kind: 'directive', explain: 'An LSF directive. Slurm ignores it.' });
      return;
    }
    if (trimmed === '') {
      lines.push({ text, kind: 'blank' });
      return;
    }
    if (trimmed.startsWith('#')) {
      lines.push({ text, kind: 'comment', explain: 'A comment. Bash skips it.' });
      if (!headerOpen) commands.push(text);
      return;
    }
    if (headerOpen) {
      headerOpen = false;
      firstCommandLine = n;
    }
    commands.push(text);
    const mod = /^\s*module\s+(?:load|add)\s+(.+)$/.exec(text);
    if (mod) modules.push(...mod[1].trim().split(/\s+/));
    const env = /^\s*(?:(?:conda|mamba|micromamba)\s+activate|(?:source|\.)\s+(?:\S*\/)?activate)\s+(\S+)/.exec(text);
    if (env) conda = env[1];
    lines.push({ text, kind: 'command', explain: explainCommand(text) });
  });

  const scheduler = sbatch ? 'slurm' : pbs ? 'pbs' : lsf ? 'lsf' : 'none';
  if (!rawLines[0]?.startsWith('#!')) {
    add('no-shebang', 'error', 'The first line should be #!/bin/bash. Without it sbatch refuses the script.');
  }
  if (scheduler === 'none') {
    add('no-directives', 'warning', 'The script has no #SBATCH lines, so it runs with the cluster defaults, which are often 1 CPU and a short time limit.');
  }
  if (pbs || lsf) {
    add('other-scheduler', 'note', `The script has ${pbs ? 'PBS' : 'LSF'} lines. This page explains Slurm lines in detail. Use the form's scheduler menu to write a ${pbs ? 'PBS' : 'LSF'} script.`);
  }

  // Mistakes that only show up in the raw options
  const memOpts = ['mem', 'mem-per-cpu', 'mem-per-gpu'].filter((o) => opts.has(o));
  if (memOpts.length > 1) {
    add('mem-both', 'error', `The script sets ${memOpts.map((o) => `--${o}`).join(' and ')}. Slurm accepts only one of them and refuses the job.`);
  }
  for (const o of ['mem', 'mem-per-cpu']) {
    const v = opts.get(o);
    if (v && /^\d+(\.\d+)?$/.test(v.trim()) && Number(v) < 256) {
      add(`mem-no-unit-${o}`, 'warning', `--${o}=${v} has no unit, so Slurm reads it as ${v} MB. Write ${v}G for gigabytes.`);
    }
  }
  const time = opts.get('time');
  if (time !== undefined) {
    const minutes = parseTimeValue(time);
    if (minutes === null && !/^(infinite|unlimited)$/i.test(time.trim())) {
      add('time-invalid', 'error', `--time=${time} is not a time Slurm reads. Use forms like 30, 2:00:00 or 1-12:00:00.`);
    } else if (/^\d+:\d+$/.test(time.trim()) && minutes !== null && minutes < 60) {
      add('time-mm-ss', 'warning', `--time=${time} means ${time.split(':')[0]} minutes and ${time.split(':')[1]} seconds. For ${Number(time.split(':')[0])} hours, write ${time}:00.`);
    }
  } else if (scheduler === 'slurm') {
    const def = preset.defaultTime ? parseSlurmTime(preset.defaultTime) : null;
    add('time-missing', 'note', def ? `No --time line, so ${preset.name} gives the job ${describeMinutes(def)}.` : 'No --time line, so the cluster default applies. It is often short.');
  }

  const form = toForm(opts, preset.id, modules, conda, commands);
  if (scheduler === 'slurm') {
    const skip = new Set(['time-zero', 'command-missing']);
    for (const w of validate(form, preset)) {
      if (skip.has(w.id) && (w.id !== 'command-missing' || commands.length)) continue;
      if (w.id === 'partition-missing' && preset.partitions.some((p) => p.partition === null)) continue;
      warnings.push({ ...w, field: undefined });
    }
  }
  const order: Record<Severity, number> = { error: 0, warning: 1, note: 2 };
  warnings.sort((a, b) => order[a.severity] - order[b.severity]);
  return { lines, form, warnings, scheduler };
}

/** Best-effort form settings from parsed options. */
function toForm(opts: Map<string, string>, presetId: string, modules: string[], conda: string, commands: string[]): JobForm {
  const preset = getPreset(presetId);
  const form = defaultForm(presetId);
  const int = (v: string | undefined, fallback: number) => {
    const n = v === undefined ? NaN : parseInt(v, 10);
    return Number.isFinite(n) ? n : fallback;
  };
  form.jobName = opts.get('job-name') ?? '';
  form.account = opts.get('account') ?? '';
  const qos = opts.get('qos');
  const constraint = opts.get('constraint');
  const part = opts.get('partition');
  // Several entries can share one Slurm partition and differ by QOS, as batch and debug do on Frontier.
  // An entry that names a QOS matches only that QOS, so a debug job is not read as a batch job.
  const samePartition = (p: Partition) => (p.partition ?? p.name) === part;
  const match =
    preset.partitions.find((p) => (p.partition === null ? p.qos === qos && p.constraint === constraint : samePartition(p) && p.qos === qos)) ??
    preset.partitions.find((p) => p.partition !== null && samePartition(p) && !p.qos);
  form.partition = match ? match.name : part ?? (preset.partitions.length ? preset.defaultPartition : '');
  form.nodes = int(opts.get('nodes')?.split('-')[0], 1);
  const perNode = opts.get('ntasks-per-node');
  form.ntasks = opts.has('ntasks') ? int(opts.get('ntasks'), 1) : perNode ? int(perNode, 1) * form.nodes : 1;
  form.cpusPerTask = int(opts.get('cpus-per-task'), 1);
  const mem = opts.get('mem');
  const memCpu = opts.get('mem-per-cpu');
  const toGB = (v: string) => Math.round(((parseMemMB(v) ?? 0) / 1024) * 1000) / 1000;
  if (memCpu !== undefined) {
    form.memMode = 'per-cpu';
    form.memGB = toGB(memCpu);
  } else {
    form.memMode = 'per-node';
    form.memGB = mem !== undefined ? toGB(mem) : 0;
  }
  const gres = /^gpu(?::([^:,]+))?(?::(\d+))?$/.exec(opts.get('gres') ?? '');
  if (gres) {
    const typeIsCount = gres[1] && /^\d+$/.test(gres[1]);
    form.gpus = Number(gres[2] ?? (typeIsCount ? gres[1] : 1));
    form.gpuType = gres[1] && !typeIsCount ? gres[1] : '';
  } else {
    const g = opts.get('gpus-per-node') ?? opts.get('gpus');
    const gm = g ? /^(?:([^:]+):)?(\d+)$/.exec(g) : null;
    form.gpus = gm ? Number(gm[2]) : 0;
    form.gpuType = gm?.[1] ?? '';
  }
  const t = opts.has('time') ? parseTimeValue(opts.get('time')!) : preset.defaultTime ? parseSlurmTime(preset.defaultTime) : 60;
  const minutes = t ?? 60;
  form.days = Math.floor(minutes / 1440);
  form.hours = Math.floor((minutes % 1440) / 60);
  form.minutes = minutes % 60;
  const excl = opts.get('exclusive');
  form.exclusive = excl !== undefined && excl === '';
  form.arrayEnabled = opts.has('array');
  form.arraySpec = opts.get('array') ?? form.arraySpec;
  const out = opts.get('output') ?? '';
  // The form leaves the output name empty when it is the default one.
  form.output = out === (form.arrayEnabled ? 'slurm-%A_%a.out' : 'slurm-%j.out') ? '' : out;
  form.error = opts.get('error') ?? '';
  const mailValues = (opts.get('mail-type') ?? '').toUpperCase().split(',').filter(Boolean);
  const mailFits = mailValues.every((v) => v === 'ALL' || v === 'NONE' || (MAIL as string[]).includes(v));
  form.mailTypes = mailFits ? MAIL.filter((m) => mailValues.some((v) => v === m || v === 'ALL')) : [];
  form.mailUser = opts.get('mail-user') ?? '';

  // Options the form has no field for stay in the script as they were written.
  const handled = new Set([
    'job-name', 'account', 'partition', 'nodes', 'ntasks', 'cpus-per-task', 'mem', 'mem-per-cpu', 'time',
    'array', 'output', 'error', 'mail-user',
  ]);
  if (!opts.has('ntasks')) handled.add('ntasks-per-node');
  if (match && match.qos === qos) handled.add('qos');
  if (match && match.constraint === constraint) handled.add('constraint');
  else if (instanceStyle(preset) && constraint && INSTANCE_PATTERN[instanceStyle(preset)!].test(constraint)) {
    form.instanceType = constraint;
    handled.add('constraint');
  }
  if (gres) handled.add('gres');
  else if (form.gpus > 0) handled.add(opts.has('gpus-per-node') ? 'gpus-per-node' : 'gpus');
  if (form.exclusive) handled.add('exclusive');
  if (mailFits) handled.add('mail-type');
  form.extraDirectives = [...opts]
    .filter(([name]) => !handled.has(name))
    .map(([name, value]) => formatOption(name, value))
    .join('\n');

  const isComment = (c: string) => c.trim().startsWith('#');
  commands = takeS3(form, commands, isComment);

  // Setup lines move into their own fields only when the generated script runs them in the same order.
  const isModule = (c: string) => /^\s*module\s+(load|add)\b/.test(c);
  const isConda = (c: string) =>
    /^\s*(eval\s+"\$\((conda|mamba|micromamba)\s+shell|(conda|mamba|micromamba)\s+activate|(source|\.)\s+(\S*\/)?activate\s+\S)/.test(c);
  const isGenerated = (c: string) =>
    /^\s*export\s+OMP_NUM_THREADS=\$\{?SLURM_CPUS_PER_TASK\}?\s*$/.test(c) ||
    /^\s*echo\s+"Job \$SLURM_JOB_ID started/.test(c) ||
    /^\s*echo\s+"Array task \$SLURM_ARRAY_TASK_ID"/.test(c);
  const setup = commands.filter((c) => !isComment(c) && !isGenerated(c));
  const firstOther = setup.findIndex((c) => !isModule(c) && !isConda(c));
  const head = firstOther === -1 ? setup : setup.slice(0, firstOther);
  const tail = firstOther === -1 ? [] : setup.slice(firstOther);
  const lastModule = head.map(isModule).lastIndexOf(true);
  const firstConda = head.findIndex(isConda);
  const activations = commands.filter((c) => isConda(c) && !/^\s*eval\b/.test(c)).length;
  const safe =
    !tail.some((c) => isModule(c) || isConda(c)) &&
    (firstConda === -1 || lastModule < firstConda) &&
    activations <= 1;
  form.modules = safe ? modules.join('\n') : '';
  form.condaEnv = safe ? conda : '';
  form.command = commands
    .filter((c) => !isGenerated(c))
    .filter((c) => !safe || (!isModule(c) && !isConda(c)))
    .join('\n');
  return form;
}

/**
 * Finds the S3 lines this page writes and moves them into the S3 fields.
 * They move only when the page would write back exactly the same lines in
 * the same places, so a hand-written copy step stays in the command.
 */
function takeS3(form: JobForm, commands: string[], isComment: (c: string) => boolean): string[] {
  const real = commands.map((c, i) => ({ c: c.trim(), i })).filter((x) => !isComment(x.c));
  const setup = (c: string) =>
    /^module\s+(load|add)\b|^(eval\s+"\$\((conda|mamba|micromamba)\s+shell|(conda|mamba|micromamba)\s+activate|(source|\.)\s+\S*activate\s)|^export\s+OMP_NUM_THREADS=|^echo\s+"(Job \$SLURM_JOB_ID started|Array task )/.test(c);
  const start = real.findIndex((x) => !setup(x.c));
  if (start === -1) return commands;
  const rest = real.slice(start);
  const cand: JobForm = { ...form, s3Enabled: true, s3Input: '', s3Output: '', s3Results: 'results' };
  // Pull the addresses out of lines shaped like ours. Regenerating and comparing below decides whether they really are ours.
  const address = '((?:s3|gs):\\/\\/[^"$]+|https:\\/\\/[a-z0-9]+\\.blob\\.core\\.windows\\.net\\/[^"$]+)';
  let i = rest[0]?.c === 'export AZCOPY_AUTO_LOGIN_TYPE=MSI' ? 1 : 0;
  const copyLine = new RegExp(`^(?:aws s3 (?:sync|cp)|gcloud storage (?:rsync --recursive|cp)|azcopy copy) "${address}" (?:\\.|"[^"]+/") (?:--recursive )?\\|\\| `);
  // Google Cloud and Azure folder copies start with a mkdir line.
  const skip = /^mkdir -p "[^"$]+"$/.test(rest[i]?.c ?? '') && copyLine.test(rest[i + 1]?.c ?? '') ? 1 : 0;
  const copyIn = copyLine.exec(rest[i + skip]?.c ?? '');
  if (copyIn) {
    cand.s3Input = copyIn[1].replace(/\/\*$/, '/');
    i += skip + 1;
  }
  const n = rest.length;
  const dir = /^export RESULTS_DIR="([^"$]+?)(?:\/task-\$SLURM_ARRAY_TASK_ID)?"$/.exec(rest[i]?.c ?? '');
  const out =
    dir && n - i >= 5 && rest[n - 3].c === 'status=$?' && rest[n - 1].c === 'exit $status'
      ? new RegExp(`^(?:aws s3 sync|gcloud storage rsync --recursive|azcopy copy) "\\$RESULTS_DIR\\/\\*?" "${address}\\/job-\\$SLURM_(?:JOB_ID|ARRAY_JOB_ID\\/task-\\$SLURM_ARRAY_TASK_ID)\\/"(?: --recursive)? \\|\\| status=\\$\\?$`).exec(rest[n - 2].c)
      : null;
  if (out) {
    cand.s3Results = dir![1];
    cand.s3Output = `${out[1].replace(/\/+$/, '')}/`;
  }
  if (!cand.s3Input && !cand.s3Output) return commands;
  const before = s3Before(cand).map((l) => l.text);
  const after = s3After(cand).map((l) => l.text);
  const foundBefore = rest.slice(0, before.length).map((x) => x.c);
  const foundAfter = after.length ? rest.slice(n - 3).map((x) => x.c) : [];
  if (before.join('\n') !== foundBefore.join('\n') || after.join('\n') !== foundAfter.join('\n')) return commands;
  const drop = new Set([...rest.slice(0, before.length), ...(after.length ? rest.slice(n - 3) : [])].map((x) => x.i));
  form.s3Enabled = true;
  form.s3Input = cand.s3Input;
  form.s3Output = cand.s3Output;
  form.s3Results = cand.s3Results;
  return commands.filter((_, k) => !drop.has(k));
}
