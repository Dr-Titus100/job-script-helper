import type { JobForm, Preset, Severity, Warning } from './types';
import { getPartition } from './presets';
import { commandLines, outputPath, splitModules } from './generate';
import { describeMinutes, parseSlurmTime, toMinutes } from './time';

const ARRAY_SPEC = /^\d+(-\d+(:\d+)?)?(,\d+(-\d+(:\d+)?)?)*(%\d+)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LAUNCHERS = /^\s*(srun|mpirun|mpiexec|mpiexec\.hydra|ibrun|charmrun)\b/m;
const NEEDS_SOFTWARE = /^\s*(python3?|Rscript|R|julia|matlab|java|perl|nextflow|snakemake|jupyter)\b/m;

/** Number of tasks an array spec makes, such as 10 for 1-10. null when the spec is not valid. */
export function arraySize(spec: string): number | null {
  const text = spec.trim();
  if (!ARRAY_SPEC.test(text)) return null;
  const body = text.split('%')[0];
  let count = 0;
  for (const part of body.split(',')) {
    const [range, stepText] = part.split(':');
    const [startText, endText] = range.split('-');
    const start = Number(startText);
    const end = endText === undefined ? start : Number(endText);
    if (end < start) return null;
    const step = stepText ? Number(stepText) : 1;
    if (step < 1) return null;
    count += Math.floor((end - start) / step) + 1;
  }
  return count;
}

/** Folder part of a path, or null when the file sits in the submit folder. */
function folderOf(path: string): string | null {
  const i = path.lastIndexOf('/');
  if (i <= 0) return null;
  return path.slice(0, i);
}

/**
 * Compares the form with the preset and lists what would fail or surprise
 * the user. Errors mean Slurm rejects the job or the job fails. Warnings
 * mean a likely mistake. Notes are worth knowing.
 */
export function validate(form: JobForm, preset: Preset): Warning[] {
  const found: Warning[] = [];
  const add = (id: string, severity: Severity, message: string, field?: keyof JobForm) =>
    found.push({ id, severity, message, field });

  const partitionName = form.partition.trim();
  const partition = getPartition(preset, partitionName);
  const known = preset.partitions.length > 0;
  const commands = commandLines(form.command).filter((l) => !l.trim().startsWith('#')).join('\n');

  // Basics
  if (/\s/.test(form.jobName.trim())) {
    add('job-name-space', 'warning', 'The job name has a space. Use letters, numbers, dashes or underscores, so the name works in file names.', 'jobName');
  }
  if (preset.accountRequired && !form.account.trim()) {
    add('account-missing', 'error', `${preset.name} needs an account on every job. Run sacctmgr show associations user=$USER to see yours.`, 'account');
  }
  if (!partitionName) {
    add('partition-missing', 'note', 'No partition is set, so Slurm uses the cluster default. Run sinfo to see the partitions you can use.', 'partition');
  } else if (known && !partition) {
    add('partition-unknown', 'warning', `"${partitionName}" is not a partition in the ${preset.name} preset. Check the spelling with sinfo.`, 'partition');
  }

  // Nodes, tasks and CPUs
  const nodes = Math.floor(form.nodes);
  const ntasks = Math.floor(form.ntasks);
  const cpusPerTask = Math.floor(form.cpusPerTask);
  if (!(nodes >= 1)) add('nodes-min', 'error', 'Ask for at least one node.', 'nodes');
  if (!(ntasks >= 1)) add('ntasks-min', 'error', 'Ask for at least one task.', 'ntasks');
  if (!(cpusPerTask >= 1)) add('cpus-min', 'error', 'Ask for at least one CPU per task.', 'cpusPerTask');
  if (nodes >= 1 && ntasks >= 1 && ntasks < nodes) {
    add('tasks-below-nodes', 'error', `You asked for ${nodes} nodes but only ${ntasks} tasks. Each node needs at least one task, so ask for at least ${nodes} tasks or fewer nodes.`, 'ntasks');
  }
  if (nodes > 1 && !LAUNCHERS.test(commands)) {
    add('nodes-without-launcher', 'warning', `You asked for ${nodes} nodes, but the command does not start with srun or mpirun. Without one, the program runs on the first node only and the rest sit idle.`, 'nodes');
  }
  if (ntasks > 1 && !LAUNCHERS.test(commands)) {
    add('tasks-vs-cpus', 'warning', `You asked for ${ntasks} tasks. Tasks are separate copies of a program, used by MPI and started with srun or mpirun. If your program uses threads, such as Python multiprocessing, OpenMP or R parallel, ask for 1 task with ${ntasks * Math.max(1, cpusPerTask)} CPUs per task instead.`, 'ntasks');
  }

  const tasksPerNode = nodes >= 1 ? Math.ceil(ntasks / nodes) : ntasks;
  const coresPerNodeNeeded = tasksPerNode * cpusPerTask;
  if (partition?.coresPerNode && coresPerNodeNeeded > partition.coresPerNode) {
    add('cores-over-node', 'error', `This asks for ${coresPerNodeNeeded} cores on one node, but nodes in ${partition.name} have ${partition.coresPerNode} at most. Use fewer CPUs per task, or spread the tasks over more nodes.`, 'cpusPerTask');
  }
  if (partition && partition.maxNodesPerUser !== null && nodes > partition.maxNodesPerUser) {
    add('nodes-over-limit', 'error', `${partition.name} lets one user hold ${partition.maxNodesPerUser} ${partition.maxNodesPerUser === 1 ? 'node' : 'nodes'} at most, and you asked for ${nodes}.`, 'nodes');
  }

  // Memory
  if (form.memGB < 0) add('mem-negative', 'error', 'Memory cannot be negative.', 'memGB');
  if (form.memGB === 0) {
    add('mem-default', 'note', 'No memory request, so the cluster default applies. The default is often small, so set a value if your job loads big data.', 'memGB');
  }
  if (form.memGB > 0 && partition?.memPerNodeGB) {
    const perNode = form.memMode === 'per-cpu' ? form.memGB * coresPerNodeNeeded : form.memGB;
    const limit = partition.memPerNodeGB;
    const how = form.memMode === 'per-cpu' ? `${form.memGB} GB per CPU times ${coresPerNodeNeeded} CPUs makes ${round(perNode)} GB per node. ` : '';
    if (perNode > limit) {
      const bigger = preset.partitions.find((p) => p.kind === partition.kind && p.memPerNodeGB !== null && p.memPerNodeGB >= perNode);
      const hint = bigger && bigger.name !== partition.name ? ` The ${bigger.name} partition has ${bigger.memPerNodeGB} GB nodes.` : '';
      add('mem-over-node', 'error', `${how}Nodes in ${partition.name} have ${limit} GB, so this job can never start.${hint}`, 'memGB');
    } else if (perNode > limit * 0.95) {
      add('mem-near-node', 'warning', `${how}That is close to the ${limit} GB a node has. Slurm keeps some memory for the system, so ask for a little less or the job may wait forever.`, 'memGB');
    }
  }

  // GPUs
  const gpus = Math.floor(form.gpus);
  const gpuType = form.gpuType.trim();
  if (gpus < 0) add('gpus-negative', 'error', 'GPUs cannot be negative.', 'gpus');
  if (partition && gpus > 0 && partition.gpusPerNode === 0) {
    const gpuParts = preset.partitions.filter((p) => p.kind === 'gpu').map((p) => p.name);
    const hint = gpuParts.length ? ` GPU partitions include ${gpuParts.slice(0, 3).join(', ')}.` : '';
    add('gpu-on-cpu-partition', 'error', `You asked for a GPU, but ${partition.name} has no GPUs.${hint}`, 'gpus');
  }
  if (partition && partition.kind === 'gpu' && gpus === 0) {
    add('gpu-partition-no-gpu', 'warning', `${partition.name} is a GPU partition, but you asked for no GPU. Ask for at least one, or use a CPU partition so GPU users are not kept waiting.`, 'gpus');
  }
  if (partition && partition.gpusPerNode > 0 && gpus > partition.gpusPerNode) {
    add('gpus-over-node', 'error', `Nodes in ${partition.name} have ${partition.gpusPerNode} GPUs at most, and you asked for ${gpus} per node.`, 'gpus');
  }
  if (partition && gpus > 0 && gpuType) {
    if (partition.gpuTypes.length && !partition.gpuTypes.includes(gpuType)) {
      add('gpu-type-unknown', 'error', `${partition.name} has no ${gpuType} GPUs. It has ${partition.gpuTypes.join(', ')}.`, 'gpuType');
    } else if (!partition.gpuTypes.length) {
      add('gpu-type-not-needed', 'note', `${partition.name} has one GPU type, so you can leave the type empty.`, 'gpuType');
    }
  }
  if (partition && gpus > 0 && partition.gpuTypes.length > 1 && !gpuType) {
    add('gpu-type-mixed', 'note', `${partition.name} mixes GPU types (${partition.gpuTypes.join(', ')}). Pick a type if your code needs a certain one.`, 'gpuType');
  }

  // Time
  const minutes = toMinutes(form.days, form.hours, form.minutes);
  if (minutes === 0) {
    add('time-zero', 'error', 'The time limit is zero. Give the job at least a few minutes.', 'hours');
  }
  const maxMinutes = partition ? parseSlurmTime(partition.maxTime) : null;
  if (partition && maxMinutes !== null && minutes > maxMinutes) {
    add('time-over-limit', 'error', `${partition.name} allows ${describeMinutes(maxMinutes)} at most, and you asked for ${describeMinutes(minutes)}. Slurm will not start this job.`, 'days');
  }
  if (partition?.preemptable) {
    add('preemptable', 'note', `Jobs in ${partition.name} can be stopped and requeued when higher priority work arrives. Save progress as you go so a restart does not lose it.`, 'partition');
  }

  // Job array
  if (form.arrayEnabled) {
    const size = arraySize(form.arraySpec);
    if (size === null) {
      add('array-invalid', 'error', `"${form.arraySpec}" is not a valid array. Use forms like 1-10, 1,3,5 or 1-100%10.`, 'arraySpec');
    }
    const logFile = outputPath(form);
    if (!/%a/.test(logFile) && !/%j/.test(logFile)) {
      add('array-output-shared', 'warning', 'Every array task writes to the same output file, so they overwrite each other. Add %A_%a to the file name.', 'output');
    }
  }

  // Output files
  const logFile = outputPath(form);
  if (!form.arrayEnabled && !/%[jJA]/.test(logFile)) {
    add('output-overwrite', 'note', 'The output file name has no %j, so each run replaces the last log. Add %j to keep one log per job.', 'output');
  }
  const folders = new Set([folderOf(logFile), folderOf(form.error.trim())].filter((f): f is string => Boolean(f)));
  for (const folder of folders) {
    add(`folder-${folder}`, 'warning', `Slurm does not create folders. Run mkdir -p ${folder} before you submit, or the job fails with no log at all.`, 'output');
  }

  // Email
  const mailUser = form.mailUser.trim();
  if (form.mailTypes.length && !mailUser) {
    add('mail-no-user', 'note', 'No email address is set, so Slurm sends the emails to your cluster account, which you may never read. Add your address.', 'mailUser');
  }
  if (mailUser && !form.mailTypes.length) {
    add('mail-no-type', 'warning', 'You gave an email address but picked no events, so Slurm sends nothing. Tick END or FAIL.', 'mailTypes');
  }
  if (mailUser && !EMAIL.test(mailUser)) {
    add('mail-invalid', 'warning', `"${mailUser}" does not look like an email address.`, 'mailUser');
  }

  // Software and command
  if (!commands.trim()) {
    add('command-missing', 'error', 'The script has no command to run. Add the command you would type to run your program.', 'command');
  }
  const modules = splitModules(form.modules);
  if (NEEDS_SOFTWARE.test(commands) && !modules.length && !form.condaEnv.trim()) {
    add('software-not-loaded', 'warning', 'The command runs a program such as Python or R, but no module or conda environment is loaded. The job may get an old system version or fail with "command not found".', 'modules');
  }
  if (LAUNCHERS.test(commands) && /^\s*(mpirun|mpiexec)/m.test(commands) && !modules.some((m) => /mpi/i.test(m))) {
    add('mpi-not-loaded', 'warning', 'The command uses mpirun, but no MPI module is loaded. Load the same MPI module you compiled with.', 'modules');
  }
  if (/^\s*cd(\s+~\/?)?\s*$/m.test(commands)) {
    add('cd-home', 'note', 'Jobs start in the folder you submit from. A bare cd moves to your home folder, which may not be what you want.', 'command');
  }

  if (form.exclusive && coresPerNodeNeeded < (partition?.coresPerNode ?? Infinity) / 2) {
    add('exclusive-small', 'note', 'You reserve whole nodes but use less than half the cores. That makes the wait longer and blocks other users.', 'exclusive');
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, note: 2 };
  return found.sort((a, b) => order[a.severity] - order[b.severity]);
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}
