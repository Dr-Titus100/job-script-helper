import { describeMinutes, parseSlurmTime } from './time';

/** Reading and explaining sbatch options, shared by the parser and the generator. */

export const SHORT: Record<string, string> = {
  J: 'job-name', A: 'account', p: 'partition', N: 'nodes', n: 'ntasks', c: 'cpus-per-task', t: 'time',
  o: 'output', e: 'error', a: 'array', G: 'gpus', q: 'qos', C: 'constraint', D: 'chdir', d: 'dependency',
  w: 'nodelist', x: 'exclude', L: 'licenses', i: 'input', k: 'no-kill', s: 'oversubscribe', W: 'wait',
  H: 'hold', b: 'begin', S: 'core-spec', m: 'distribution',
};

export const FLAGS = new Set([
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
  // A token is a run of plain characters and quoted parts, so --output="my log.txt" stays whole.
  const re = /(?:"[^"]*"|'[^']*'|[^\s"']+|["'])+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[0];
    if (raw.startsWith('#')) break;
    out.push(raw.replace(/"([^"]*)"|'([^']*)'/g, (_all, a, b) => a ?? b ?? ''));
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

/** An option as one #SBATCH argument, quoting a value that has spaces. */
export function formatOption(name: string, value: string): string {
  if (value === '' && FLAGS.has(name)) return `--${name}`;
  const v = /\s/.test(value) ? `"${value.replace(/"/g, '')}"` : value;
  return `--${name}=${v}`;
}

/** Explanation for an #SBATCH line the form does not build itself. */
export function explainOptionLine(line: string): string {
  const parts = parseOptions(line).map((o) =>
    o.known ? DIRECTIVES[o.name](o.value) : `--${o.name} is not in this tool's list. The sbatch manual describes it.`,
  );
  return parts.join(' ') || 'An option the form has no field for.';
}
