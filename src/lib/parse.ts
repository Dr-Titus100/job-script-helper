import type { JobForm, MailType, ScriptLine, Severity, Warning } from './types';
import { defaultForm, getPreset } from './presets';
import { validate } from './validate';
import { describeMinutes, parseSlurmTime } from './time';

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

const SHORT: Record<string, string> = {
  J: 'job-name', A: 'account', p: 'partition', N: 'nodes', n: 'ntasks', c: 'cpus-per-task', t: 'time',
  o: 'output', e: 'error', a: 'array', G: 'gpus', q: 'qos', C: 'constraint', D: 'chdir', d: 'dependency',
  w: 'nodelist', x: 'exclude', L: 'licenses', i: 'input', k: 'no-kill', s: 'oversubscribe', W: 'wait',
  H: 'hold', b: 'begin', S: 'core-spec', m: 'distribution',
};

const FLAGS = new Set([
  'exclusive', 'requeue', 'no-requeue', 'hold', 'overcommit', 'contiguous', 'spread-job', 'use-min-nodes',
  'no-kill', 'oversubscribe', 'wait', 'parsable', 'test-only', 'quiet', 'verbose',
]);

const mb = (n: number) => (n >= 1024 ? `${Math.round((n / 1024) * 10) / 10} GB` : `${n} MB`);

/** Megabytes in a Slurm memory value such as 4G, 500M or 4000. null when it cannot be read. */
export function parseMemMB(value: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*([KMGT])?B?$/i.exec(value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const unit = (m[2] ?? 'M').toUpperCase();
  return unit === 'K' ? n / 1024 : unit === 'M' ? n : unit === 'G' ? n * 1024 : n * 1024 * 1024;
}

/** Minutes in a Slurm time value, including the bare minutes form. */
export function parseTimeValue(value: string): number | null {
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v);
  if (/^(infinite|unlimited)$/i.test(v)) return null;
  return parseSlurmTime(v);
}

/** Splits the text after #SBATCH into options, honouring quotes and stopping at an inline comment. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const tok = m[1] ?? m[2] ?? m[3];
    if (m[3] && tok.startsWith('#')) break;
    out.push(tok);
  }
  return out;
}

export interface Option {
  name: string;
  value: string;
  /** False for names this tool does not know. */
  known: boolean;
}

/** Reads the options on one #SBATCH line. */
export function parseOptions(rest: string): Option[] {
  const tokens = tokenize(rest);
  const out: Option[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    let name = '';
    let value = '';
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      name = eq === -1 ? tok.slice(2) : tok.slice(2, eq);
      if (eq !== -1) value = tok.slice(eq + 1);
      else if (!FLAGS.has(name) && i + 1 < tokens.length && !tokens[i + 1].startsWith('-')) value = tokens[++i];
    } else if (tok.startsWith('-') && tok.length >= 2) {
      const long = SHORT[tok[1]];
      name = long ?? tok.slice(1);
      if (tok.length > 2) value = tok.slice(2).replace(/^=/, '');
      else if (!(long && FLAGS.has(long)) && i + 1 < tokens.length && !tokens[i + 1].startsWith('-')) value = tokens[++i];
    } else {
      continue;
    }
    out.push({ name, value, known: name in DIRECTIVES });
  }
  return out;
}

type Describe = (value: string) => string;

const timeWords = (v: string) => {
  const m = parseTimeValue(v);
  return m === null ? `"${v}"` : describeMinutes(m);
};

/** One plain explanation per sbatch option, written by hand. */
export const DIRECTIVES: Record<string, Describe> = {
  'job-name': (v) => `Names the job "${v}". You see this name in squeue.`,
  account: (v) => `Charges the job to the account "${v}".`,
  partition: (v) => `Sends the job to the "${v}" partition, also called a queue.`,
  qos: (v) => `Uses the "${v}" QOS, which sets the job's priority, limits and cost.`,
  constraint: (v) => `Asks for nodes that have the feature "${v}".`,
  nodes: (v) => `Asks for ${v} ${v === '1' ? 'node' : 'nodes'}. A node is one computer in the cluster.`,
  ntasks: (v) => `Starts ${v} ${v === '1' ? 'copy' : 'copies'} of the program when you launch it with srun or mpirun. Tasks are for MPI.`,
  'ntasks-per-node': (v) => `Puts ${v} tasks on each node.`,
  'cpus-per-task': (v) => `Gives each task ${v} CPU ${v === '1' ? 'core' : 'cores'}, for programs that use threads.`,
  mem: (v) => {
    const n = parseMemMB(v);
    return n === null ? `Sets memory per node to "${v}".` : `Asks for ${mb(n)} of memory on each node. A job that uses more is stopped.`;
  },
  'mem-per-cpu': (v) => {
    const n = parseMemMB(v);
    return n === null ? `Sets memory per CPU to "${v}".` : `Asks for ${mb(n)} of memory for each CPU core, so the total grows with the cores.`;
  },
  'mem-per-gpu': (v) => `Asks for ${parseMemMB(v) === null ? v : mb(parseMemMB(v)!)} of memory for each GPU.`,
  gres: (v) => {
    const m = /^gpu(?::([^:,]+))?(?::(\d+))?$/.exec(v);
    if (!m) return `Asks for the generic resource "${v}".`;
    const count = m[2] ?? (m[1] && /^\d+$/.test(m[1]) ? m[1] : '1');
    const type = m[1] && !/^\d+$/.test(m[1]) ? ` of type ${m[1]}` : '';
    return `Asks for ${count} ${count === '1' ? 'GPU' : 'GPUs'}${type} on each node.`;
  },
  gpus: (v) => `Asks for ${v} GPUs for the whole job.`,
  'gpus-per-node': (v) => `Asks for ${v} GPUs on each node.`,
  'gpus-per-task': (v) => `Gives each task ${v} GPUs.`,
  'cpus-per-gpu': (v) => `Gives ${v} CPU cores with each GPU.`,
  time: (v) => `Lets the job run for at most ${timeWords(v)}. Slurm stops it at that point even if it has not finished.`,
  'time-min': (v) => `Lets Slurm start the job sooner with a shorter limit, but no less than ${timeWords(v)}.`,
  array: (v) => `Runs this script once for each number in ${v}. Each copy gets its number in $SLURM_ARRAY_TASK_ID.`,
  output: (v) => `Writes what the job prints to ${v}. %j becomes the job ID, %x the job name, %A and %a the array IDs.`,
  error: (v) => `Writes error messages to ${v}.`,
  input: (v) => `Feeds ${v} to the script as its standard input.`,
  'mail-type': (v) => `Emails you at these points: ${v.split(',').join(', ')}.`,
  'mail-user': (v) => `Sends the job emails to ${v}.`,
  exclusive: () => 'Reserves whole nodes for this job, so no other job shares them.',
  oversubscribe: () => 'Lets other jobs share the nodes with this one.',
  chdir: (v) => `Runs the job in the folder ${v} in place of the submit folder.`,
  dependency: (v) => `Waits to start until another job meets the condition "${v}", such as afterok:12345, which means after job 12345 finishes without error.`,
  requeue: () => 'Puts the job back in the queue if it is stopped early, so it can start again later.',
  'no-requeue': () => 'Keeps the job from being put back in the queue if it is stopped early.',
  nodelist: (v) => `Asks for these exact nodes: ${v}. This can make the wait much longer.`,
  exclude: (v) => `Keeps the job off these nodes: ${v}.`,
  export: (v) => (v === 'NONE' ? 'Starts the job with a clean environment, so nothing from your login shell carries over.' : `Sets which environment variables the job gets from your shell: ${v}.`),
  signal: (v) => `Sends the signal ${v} before the time limit, so the program can save its work.`,
  'open-mode': (v) => (v === 'append' ? 'Adds to the output files in place of replacing them.' : 'Replaces the output files each time.'),
  begin: (v) => `Holds the job until ${v}.`,
  hint: (v) => `Gives Slurm a hint about the job's needs: ${v}.`,
  distribution: (v) => `Sets how tasks are laid out over nodes and sockets: ${v}.`,
  licenses: (v) => `Asks for software licenses: ${v}.`,
  reservation: (v) => `Runs inside the reservation "${v}".`,
  tmp: (v) => `Asks for at least ${v} of local disk on each node.`,
  comment: (v) => `Adds the note "${v}" to the job record.`,
  hold: () => 'Submits the job on hold. It waits until you run scontrol release.',
  'threads-per-core': (v) => `Uses ${v} hardware ${v === '1' ? 'thread' : 'threads'} per core.`,
  mincpus: (v) => `Asks for nodes with at least ${v} CPUs each.`,
  'core-spec': (v) => `Keeps ${v} cores per node free for the system.`,
  wait: () => 'Makes sbatch wait until the job ends before it returns.',
  'no-kill': () => 'Keeps the job running if one of its nodes fails.',
  overcommit: () => 'Lets more tasks share a CPU than it has cores.',
  contiguous: () => 'Asks for nodes that sit next to each other.',
  'spread-job': () => 'Spreads the job over as many nodes as it can.',
  'use-min-nodes': () => 'Uses the smallest node count from a range.',
  'test-only': () => 'Checks when the job would start, without submitting it.',
  parsable: () => 'Prints only the job ID when you submit.',
  quiet: () => 'Prints less when you submit.',
  verbose: () => 'Prints more when you submit.',
};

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
  const match = preset.partitions.find((p) =>
    p.partition === null ? p.qos === qos && p.constraint === constraint : (p.partition ?? p.name) === part,
  );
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
  form.exclusive = opts.has('exclusive');
  form.arrayEnabled = opts.has('array');
  form.arraySpec = opts.get('array') ?? form.arraySpec;
  const out = opts.get('output') ?? '';
  // The form leaves the output name empty when it is the default one.
  form.output = out === (form.arrayEnabled ? 'slurm-%A_%a.out' : 'slurm-%j.out') ? '' : out;
  form.error = opts.get('error') ?? '';
  form.mailTypes = MAIL.filter((m) => (opts.get('mail-type') ?? '').toUpperCase().split(',').some((v) => v === m || v === 'ALL'));
  form.mailUser = opts.get('mail-user') ?? '';
  form.modules = modules.join('\n');
  form.condaEnv = conda;
  form.command = commands
    .filter((c) => !/^\s*module\s+(load|add)\b/.test(c))
    .filter((c) => !/^\s*(eval\s+"\$\((conda|mamba|micromamba)\s+shell|(conda|mamba|micromamba)\s+activate|(source|\.)\s+(\S*\/)?activate)\b/.test(c))
    .filter((c) => !/^\s*export\s+OMP_NUM_THREADS=\$\{?SLURM_CPUS_PER_TASK\}?\s*$/.test(c))
    .filter((c) => !/^\s*echo\s+"Job \$SLURM_JOB_ID started/.test(c) && !/^\s*echo\s+"Array task \$SLURM_ARRAY_TASK_ID"/.test(c))
    .join('\n');
  return form;
}
