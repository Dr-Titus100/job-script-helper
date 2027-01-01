import type { JobForm } from './types';
import { describeMinutes, toMinutes } from './time';
import { getPartition, getPreset } from './presets';
import { STORAGE_NAME, s3LocalName, s3ResultsDir, storageKind, type StorageKind } from './s3';

/**
 * Hand-written explanations, one per kind of line. Each takes the form so
 * the text can use the visitor's own numbers. Keep every explanation to one
 * or two short sentences, with no em dashes and no semicolons.
 */
type Explainer = (f: JobForm) => string;

const known = (f: JobForm) => getPartition(getPreset(f.cluster), f.partition);
const qosName = (f: JobForm) => known(f)?.qos ?? '';
const constraintName = (f: JobForm) => known(f)?.constraint ?? '';

const aws = (f: JobForm) => (f.format === 'slurm' ? getPreset(f.cluster).aws : undefined);
const cloud = (f: JobForm) => (f.format === 'slurm' ? getPreset(f.cluster).cloud : undefined);
const kind = (url: string): StorageKind => storageKind(url) ?? 's3';
const store = (url: string) => STORAGE_NAME[kind(url)];

const schedulerName = (f: JobForm) => (f.format === 'pbs' ? 'PBS' : f.format === 'lsf' ? 'LSF' : 'Slurm');
const arrayVar = (f: JobForm) =>
  f.format === 'pbs' ? 'PBS_ARRAY_INDEX' : f.format === 'lsf' ? 'LSB_JOBINDEX' : 'SLURM_ARRAY_TASK_ID';
const pbsShape = (f: JobForm) => {
  const nodes = Math.max(1, Math.floor(f.nodes) || 1);
  const mpi = Math.ceil(Math.max(1, Math.floor(f.ntasks) || 1) / nodes);
  return { nodes, mpi, cpus: mpi * Math.max(1, Math.floor(f.cpusPerTask) || 1) };
};
const listWords = (list: string[]) =>
  list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join('');
const mailWords = (f: JobForm) => {
  const words = { BEGIN: 'starts', END: 'ends', FAIL: 'fails' } as const;
  const list = f.mailTypes.map((t) => words[t]);
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list.join('');
};

const plural = (n: number, word: string) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);

export const EXPLAIN: Record<string, Explainer> = {
  shebang: () =>
    'Runs the script with bash. It must be the first line, and Slurm reads the #SBATCH lines right after it.',

  'job-name': (f) =>
    `Names the job "${f.jobName}". You see this name in squeue, and %x in a file name stands for it.`,

  account: (f) =>
    `Charges the job to the account "${f.account}". Some clusters need this to know which group or grant pays for the time.`,

  partition: (f) =>
    aws(f)
      ? `Sends the job to the "${f.partition}" queue. On AWS a queue starts EC2 instances when jobs need them, so a job can wait a few minutes while its nodes boot.`
      : cloud(f)
        ? `Sends the job to the "${f.partition}" partition. On ${cloud(f) === 'gcp' ? 'Google Cloud' : 'Azure'} a partition starts VMs when jobs need them, so a job can wait a few minutes while its nodes boot.`
        : `Sends the job to the "${f.partition}" partition, also called a queue. Each partition has its own nodes, limits and wait times.`,

  'aws-instance': (f) =>
    cloud(f) === 'azure'
      ? `Asks for ${f.instanceType.trim()} VMs. CycleCloud tags nodes in dynamic partitions with their VM size, so this picks the machine the job runs on.`
      : aws(f) === 'pcs'
      ? `Asks for nodes with the feature "${f.instanceType.trim()}". On PCS this works when your admin added the instance type as a feature on the compute node group.`
      : `Asks for ${f.instanceType.trim()} instances. ParallelCluster tags every node with its EC2 instance type, so this picks the machine the job runs on.`,

  qos: (f) => `Uses the "${qosName(f)}" QOS. The QOS decides the job's priority, its limits and what it costs.`,

  constraint: (f) =>
    `Asks for nodes with the feature "${constraintName(f)}", which picks the kind of node, such as CPU or GPU nodes.`,

  requeue: () => 'Puts the job back in the queue if it is stopped early, so it can start again later.',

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
    aws(f) === 'parallelcluster'
      ? `Asks for nodes with at least ${f.memGB} GB of memory. ParallelCluster only holds the job to this amount when the admin turned on memory-based scheduling.`
      : `Asks for ${f.memGB} GB of memory on each node. If the job uses more, Slurm stops it with an out of memory error.`,

  'mem-per-cpu': (f) =>
    `Asks for ${f.memGB} GB of memory for each CPU core, so the total grows with the cores you ask for. Use either this or --mem, never both.`,

  gres: (f) =>
    f.gpuType
      ? `Asks for ${plural(f.gpus, 'GPU')} of type ${f.gpuType} on each node.`
      : `Asks for ${plural(f.gpus, 'GPU')} on each node, of whatever type the partition has free.`,

  time: (f) =>
    `Lets the job run for at most ${describeMinutes(toMinutes(f.days, f.hours, f.minutes))}. Slurm stops it at that point even if it has not finished, so leave some room. Shorter limits often start sooner.${aws(f) || cloud(f) ? ' In the cloud you pay for the nodes while the job runs, so the limit also caps the cost.' : ''}`,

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

  's3-azure-login': () =>
    'Tells azcopy to sign in with the managed identity of the VM, so no keys go in the script. The identity needs a Storage Blob Data role on the storage account.',

  's3-in-mkdir': (f) => `Makes the ${s3LocalName(f.s3Input)} folder, so the input has a place to go.`,

  's3-in-file': (f) =>
    `Copies ${f.s3Input.trim()} from ${store(f.s3Input)} into the job's folder before your command runs. If the copy fails, the job stops here, so your program never runs on missing input.`,

  's3-in-dir': (f) =>
    `Copies the ${store(f.s3Input)} folder ${f.s3Input.trim()} into ${s3LocalName(f.s3Input)}/ before your command runs.${kind(f.s3Input) === 'azure' ? '' : ` ${kind(f.s3Input) === 's3' ? 'sync' : 'rsync'} skips files that are already there and unchanged.`} If the copy fails, the job stops here.`,

  's3-results-dir': (f) =>
    f.arrayEnabled
      ? `Sets RESULTS_DIR to ${s3ResultsDir(f)}/task-N, a separate folder for each array task, so tasks do not overwrite each other. Save your output in "$RESULTS_DIR".`
      : `Sets RESULTS_DIR to ${s3ResultsDir(f)}. Save your output in "$RESULTS_DIR" so it gets uploaded.`,

  's3-mkdir': () => 'Makes the results folder, so your program has a place to write its output.',

  's3-status': () => 'Saves the exit code of your last command, so the job still shows a failure after the upload.',

  's3-out': (f) =>
    `Uploads the results folder to ${store(f.s3Output)} when your command ends, even if it failed. If the upload fails, the job reports a failure too. Each ${f.arrayEnabled ? 'array task gets its own folder, named after the job ID and task number' : 'job gets its own folder, named after its job ID'}, so runs do not overwrite each other.`,

  's3-exit': (f) => `Ends the job with your command's exit code, so ${schedulerName(f)} marks a failed run as failed.`,

  'job-info': () =>
    'Prints the job ID, the node and the start time at the top of the output file. This helps when you ask for support.',

  'array-info': (f) =>
    `Prints which array task this is. Use $${arrayVar(f)} to pick an input file or a parameter for each task.`,

  module: (f) =>
    `Loads ${f.modules.trim().split(/[\s,]+/).filter(Boolean).length === 1 ? 'this module' : 'these modules'}, which put the software on the path inside the job. The job does not see modules you loaded on the login node.`,

  'conda-hook': () =>
    'Makes the conda command work inside a batch job, where your login settings are not read.',

  'conda-activate': (f) => `Switches to your conda environment "${f.condaEnv}" before the program runs.`,

  omp: (f) =>
    `Tells threaded programs to use the ${plural(f.cpusPerTask, 'core')} you asked for. Without it some programs use one core, and others try to use the whole node.`,

  command: (f) => `Your command. It runs on the compute node once ${schedulerName(f)} starts the job.`,

  // PBS Pro
  'pbs-name': (f) => `Names the job "${f.jobName}". You see this name in qstat.`,
  'pbs-account': (f) => `Charges the job to the project "${f.account}".`,
  'pbs-queue': (f) => `Sends the job to the "${f.partition}" queue. Run qstat -Q to see the queues you can use.`,
  'pbs-select': (f) => {
    const s = pbsShape(f);
    const parts = [plural(s.cpus, 'CPU')];
    if (s.mpi > 1) parts.push(`${s.mpi} MPI processes`);
    if (f.memGB > 0) parts.push('the memory shown');
    if (f.gpus > 0) parts.push(plural(Math.floor(f.gpus), 'GPU'));
    return `Asks for ${plural(s.nodes, 'chunk')}, one node each here, with ${listWords(parts)} in each.`;
  },
  'pbs-walltime': (f) =>
    `Lets the job run for at most ${describeMinutes(toMinutes(f.days, f.hours, f.minutes))}. PBS writes days as hours, so 2 days is 48:00:00.`,
  'pbs-place': () => 'Reserves whole nodes for this job, so no other job shares them.',
  'pbs-select-whole': (f) =>
    `Asks for ${plural(pbsShape(f).nodes, 'node')}. ${getPreset(f.cluster).name} gives every job whole nodes with all their cores, memory and GPUs, so the node count is all PBS needs. Set ranks per node when you start the program, such as mpiexec -n 24 -ppn 12.`,
  'pbs-scatter': () => 'Puts each chunk on its own node. ALCF recommends this line for every Aurora job.',
  'pbs-filesystems': (f) =>
    `Names the file systems the job uses, here ${(getPreset(f.cluster).pbs?.filesystems ?? '').split(':').join(' and ')}. PBS holds the job while any of them is down. Add daos_user_fs if the job reads or writes DAOS.`,
  'pbs-array': () =>
    'Runs this script once for each number in the range. PBS Pro reads one range with an optional step, such as 1-10 or 1-10:2.',
  'pbs-output': () => 'Writes what the job prints to this file. PBS has no %j style patterns, so give a plain name.',
  'pbs-error': () => 'Writes error messages to this file.',
  'pbs-join': () =>
    'Puts error messages in the same file as the output. Without a name, PBS names the file after the job, such as my-job.o12345.',
  'pbs-mail': (f) => `Emails you when the job ${mailWords(f)}. In PBS b is begin, e is end and a is abort.`,
  'pbs-mail-user': (f) => `Sends the job emails to ${f.mailUser}.`,
  'pbs-cd': () =>
    'Moves to the folder you submitted from. PBS starts jobs in your home folder, so without this line relative paths break.',

  // LSF
  'lsf-name': (f) => `Names the job "${f.jobName}". You see this name in bjobs.`,
  'lsf-array': (f) =>
    `Names the job and makes it an array. LSF runs it once for each number in ${f.arraySpec.split('%')[0]}, and a % at the end caps how many run at once.`,
  'lsf-project': (f) => `Charges the job to the project "${f.account}".`,
  'lsf-queue': (f) => `Sends the job to the "${f.partition}" queue. Run bqueues to see the queues you can use.`,
  'lsf-slots': (f) =>
    `Asks for ${Math.max(1, Math.floor(f.ntasks) || 1) * Math.max(1, Math.floor(f.cpusPerTask) || 1)} slots in all. LSF counts one slot per CPU core.`,
  'lsf-span-one': () => 'Keeps every slot on one host, which threaded programs need.',
  'lsf-span-ptile': () => 'Puts this many slots on each host, which spreads the job over the nodes you asked for.',
  'lsf-mem': () => 'Reserves this much memory for each slot. Some clusters count it per job instead, so check your local docs.',
  'lsf-gpu': () => 'Asks for this many GPUs on each host.',
  'lsf-walltime': (f) =>
    `Lets the job run for at most ${describeMinutes(toMinutes(f.days, f.hours, f.minutes))}. LSF writes the limit as hours and minutes.`,
  'lsf-output': () => 'Writes what the job prints to this file. %J becomes the job ID and %I the array index.',
  'lsf-error': () => 'Writes error messages to this file. Without this line they go to the output file.',
  'lsf-mail-begin': () => 'Emails you when the job starts.',
  'lsf-mail-end': () => 'Emails you when the job finishes, whether it worked or failed.',
  'lsf-mail-user': (f) => `Sends the job emails to ${f.mailUser}.`,
  'lsf-exclusive': () => 'Reserves whole hosts for this job, so no other job shares them.',

};

export function explain(key: string, form: JobForm): string | undefined {
  const fn = EXPLAIN[key];
  return fn ? fn(form) : undefined;
}
