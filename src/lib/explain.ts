import type { JobForm } from './types';
import { describeMinutes, toMinutes } from './time';

/**
 * Hand-written explanations, one per kind of line. Each takes the form so
 * the text can use the visitor's own numbers. Keep every explanation to one
 * or two short sentences, with no em dashes and no semicolons.
 */
type Explainer = (f: JobForm) => string;

const plural = (n: number, word: string) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);

export const EXPLAIN: Record<string, Explainer> = {
  shebang: () =>
    'Runs the script with bash. It must be the first line, and Slurm reads the #SBATCH lines right after it.',

  'job-name': (f) =>
    `Names the job "${f.jobName}". You see this name in squeue, and %x in a file name stands for it.`,

  account: (f) =>
    `Charges the job to the account "${f.account}". Some clusters need this to know which group or grant pays for the time.`,

  partition: (f) =>
    `Sends the job to the "${f.partition}" partition, also called a queue. Each partition has its own nodes, limits and wait times.`,

  nodes: (f) =>
    f.nodes === 1
      ? 'Keeps the whole job on one node, which is one computer in the cluster. Most jobs need only one.'
      : `Spreads the job over ${f.nodes} nodes. Only programs written for many computers, such as MPI programs, can use more than one.`,

  ntasks: (f) =>
    f.ntasks === 1
      ? 'Runs one copy of your program. A program that uses threads still counts as one task.'
      : `Starts ${f.ntasks} copies of your program when you launch it with srun or mpirun. Use this for MPI. For threads, ask for one task with more CPUs per task.`,

  'cpus-per-task': (f) =>
    `Gives each task ${plural(f.cpusPerTask, 'CPU core')}. This is the setting for programs that use threads, such as OpenMP, Python multiprocessing or R parallel.`,

  mem: (f) =>
    `Asks for ${f.memGB} GB of memory on each node. If the job uses more, Slurm stops it with an out of memory error.`,

  'mem-per-cpu': (f) =>
    `Asks for ${f.memGB} GB of memory for each CPU core, so the total grows with the cores you ask for. Use either this or --mem, never both.`,

  gres: (f) =>
    f.gpuType
      ? `Asks for ${plural(f.gpus, 'GPU')} of type ${f.gpuType} on each node.`
      : `Asks for ${plural(f.gpus, 'GPU')} on each node, of whatever type the partition has free.`,

  time: (f) =>
    `Lets the job run for at most ${describeMinutes(toMinutes(f.days, f.hours, f.minutes))}. Slurm stops it at that point even if it has not finished, so leave some room. Shorter limits often start sooner.`,

  array: (f) =>
    `Runs this script once for each number in ${f.arraySpec}. Each copy gets its own number in $SLURM_ARRAY_TASK_ID. A % sign at the end caps how many run at once.`,

  output: () =>
    'Writes what the job prints to this file. %j becomes the job ID, %x the job name, %A the array job ID and %a the array task number.',

  error: () =>
    'Writes error messages to this file. Without this line they go to the output file.',

  'mail-type': (f) =>
    `Emails you when the job reaches these points: ${f.mailTypes.join(', ')}. FAIL is the most useful one.`,

  'mail-user': (f) => `Sends the job emails to ${f.mailUser}.`,

  exclusive: () =>
    'Reserves whole nodes for this job, so no other job shares them. It can make the wait longer.',

  'job-info': () =>
    'Prints the job ID, the node and the start time at the top of the output file. This helps when you ask for support.',

  'array-info': () =>
    'Prints which array task this is. Use $SLURM_ARRAY_TASK_ID to pick an input file or a parameter for each task.',

  module: (f) =>
    `Loads ${f.modules.trim().split(/[\s,]+/).filter(Boolean).length === 1 ? 'this module' : 'these modules'}, which put the software on the path inside the job. The job does not see modules you loaded on the login node.`,

  'conda-hook': () =>
    'Makes the conda command work inside a batch job, where your login settings are not read.',

  'conda-activate': (f) => `Switches to your conda environment "${f.condaEnv}" before the program runs.`,

  omp: (f) =>
    `Tells threaded programs to use the ${plural(f.cpusPerTask, 'core')} you asked for. Without it some programs use one core, and others try to use the whole node.`,

  command: () => 'Your command. It runs on the compute node once Slurm starts the job.',
};

export function explain(key: string, form: JobForm): string | undefined {
  const fn = EXPLAIN[key];
  return fn ? fn(form) : undefined;
}
