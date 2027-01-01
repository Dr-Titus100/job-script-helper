import type { JobForm, Preset, Severity, Warning } from './types';
import { INSTANCE_PATTERN, getPartition, partitionLabel } from './presets';
import { STORAGE_NAME, storageKind, type StorageKind } from './s3';
import { commandLines, extraOptions, outputPath, splitModules } from './generate';
import { parseOptions } from './options';
import { describeMinutes, parseSlurmTime, toMinutes } from './time';
import { lsfPath, lsfVars, pbsArray, pbsVars } from './formats';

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
  const pl = partition ? partitionLabel(partition) : partitionName;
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

  if (partition?.threadsPerCore && partition.threadsPerCore > 1 && cpusPerTask > 1 && cpusPerTask % partition.threadsPerCore !== 0) {
    add('threads-per-core', 'note', `On this machine Slurm counts each core as ${partition.threadsPerCore} CPUs. ${cpusPerTask} CPUs per task gives ${cpusPerTask / partition.threadsPerCore} cores, so use a multiple of ${partition.threadsPerCore}.`, 'cpusPerTask');
  }
    const tasksPerNode = nodes >= 1 ? Math.ceil(ntasks / nodes) : ntasks;
  const coresPerNodeNeeded = tasksPerNode * cpusPerTask;
  if (partition?.coresPerNode && coresPerNodeNeeded > partition.coresPerNode) {
    add('cores-over-node', 'error', `This asks for ${coresPerNodeNeeded} cores on one node, but nodes in ${pl} have ${partition.coresPerNode} at most. Use fewer CPUs per task, or spread the tasks over more nodes.`, 'cpusPerTask');
  }
  if (partition?.minNodes && nodes > 0 && nodes < partition.minNodes) {
    add('nodes-under-min', 'error', `${pl} takes jobs of ${partition.minNodes} nodes or more, and you asked for ${nodes}. Pick a queue meant for smaller jobs.`, 'nodes');
  }
  if (partition && partition.maxNodesPerUser !== null && nodes > partition.maxNodesPerUser) {
    add('nodes-over-limit', 'error', `${pl} lets one user hold ${partition.maxNodesPerUser} ${partition.maxNodesPerUser === 1 ? 'node' : 'nodes'} at most, and you asked for ${nodes}.`, 'nodes');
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
      const hint = bigger && bigger.name !== partition.name ? ` The ${partitionLabel(bigger)} choice has ${bigger.memPerNodeGB} GB nodes.` : '';
      add('mem-over-node', 'error', `${how}Nodes in ${pl} have ${limit} GB, so this job can never start.${hint}`, 'memGB');
    } else if (perNode > limit * 0.95) {
      add('mem-near-node', 'warning', `${how}That is close to the ${limit} GB a node has. Slurm keeps some memory for the system, so ask for a little less or the job may wait forever.`, 'memGB');
    }
  }

  // GPUs
  const gpus = Math.floor(form.gpus);
  const gpuType = form.gpuType.trim();
  if (gpus < 0) add('gpus-negative', 'error', 'GPUs cannot be negative.', 'gpus');
  if (partition && gpus > 0 && partition.gpusPerNode === 0) {
    const gpuParts = preset.partitions.filter((p) => p.kind === 'gpu').map((p) => partitionLabel(p));
    const hint = gpuParts.length ? ` GPU choices include ${gpuParts.slice(0, 3).join(', ')}.` : '';
    add('gpu-on-cpu-partition', 'error', `You asked for a GPU, but ${pl} has no GPUs.${hint}`, 'gpus');
  }
  const wholeNodes = form.format === 'pbs' && preset.scheduler === 'pbs' && preset.pbs?.wholeNodes;
  if (wholeNodes) {
    add('pbs-whole-nodes', 'note', `${preset.name} gives every job whole nodes with all their cores, memory and GPUs, so the script asks only for the node count. The CPU, memory and GPU fields are used only for the checks and for OMP_NUM_THREADS.`, 'nodes');
  } else if (partition && partition.kind === 'gpu' && gpus === 0) {
    add('gpu-partition-no-gpu', 'warning', `${pl} is a GPU partition, but you asked for no GPU. Ask for at least one, or use a CPU partition so GPU users are not kept waiting.`, 'gpus');
  }
  if (partition && partition.gpusPerNode > 0 && gpus > partition.gpusPerNode) {
    add('gpus-over-node', 'error', `Nodes in ${pl} have ${partition.gpusPerNode} GPUs at most, and you asked for ${gpus} per node.`, 'gpus');
  }
  if (partition && gpus > 0 && gpuType) {
    if (partition.gpuTypes.length && !partition.gpuTypes.includes(gpuType)) {
      add('gpu-type-unknown', 'error', `${pl} has no ${gpuType} GPUs. It has ${partition.gpuTypes.join(', ')}.`, 'gpuType');
    } else if (!partition.gpuTypes.length) {
      add('gpu-type-not-needed', 'note', `${pl} has one GPU type, so you can leave the type empty.`, 'gpuType');
    }
  }
  if (partition && gpus > 0 && partition.gpuTypeRequired && !gpuType) {
    add('gpu-type-required', 'error', `${pl} needs a GPU type. Pick one of ${partition.gpuTypes.join(', ')}.`, 'gpuType');
  } else if (partition && gpus > 0 && partition.gpuTypes.length > 1 && !gpuType) {
    add('gpu-type-mixed', 'note', `${pl} mixes GPU types (${partition.gpuTypes.join(', ')}). Pick a type if your code needs a certain one.`, 'gpuType');
  }

  // Time
  const minutes = toMinutes(form.days, form.hours, form.minutes);
  if (minutes === 0) {
    add('time-zero', 'error', 'The time limit is zero. Give the job at least a few minutes.', 'hours');
  }
  const maxMinutes = partition ? parseSlurmTime(partition.maxTime) : null;
  if (partition && maxMinutes !== null && minutes > maxMinutes) {
    add('time-over-limit', 'error', `${pl} allows ${describeMinutes(maxMinutes)} at most, and you asked for ${describeMinutes(minutes)}. Slurm will not start this job.`, 'days');
  }
  const bin = partition?.nodeTimeLimits?.find((b) => Math.max(1, Math.floor(form.nodes)) <= b.maxNodes);
  const binMinutes = bin ? parseSlurmTime(bin.maxTime) : null;
  if (partition && binMinutes !== null && minutes > binMinutes && (maxMinutes === null || minutes <= maxMinutes)) {
    const n = Math.max(1, Math.floor(form.nodes));
    add('time-over-size-limit', 'error', `In ${pl}, jobs of ${n === 1 ? '1 node' : `${n} nodes`} may run ${describeMinutes(binMinutes)} at most, and you asked for ${describeMinutes(minutes)}. Larger jobs get longer limits. ${describeLimits(partition.nodeTimeLimits!)}`, 'days');
  }
  const minMinutes = partition?.minTime ? parseSlurmTime(partition.minTime) : null;
  if (partition && minMinutes !== null && minutes > 0 && minutes < minMinutes) {
    add('time-under-min', 'error', `${pl} needs a time limit of at least ${describeMinutes(minMinutes)}, and you asked for ${describeMinutes(minutes)}.`, 'hours');
  }
    if (partition?.preemptable) {
    add('preemptable', 'note', `Jobs in ${pl} can be stopped and requeued when higher priority work arrives. Save progress as you go so a restart does not lose it.`, 'partition');
  }

  // Job array
  if (form.arrayEnabled) {
    const size = arraySize(form.arraySpec);
    if (size === null) {
      add('array-invalid', 'error', `"${form.arraySpec}" is not a valid array. Use forms like 1-10, 1,3,5 or 1-100%10.`, 'arraySpec');
    }
    const logFile = outputPath(form);
    if (form.format === 'slurm' && !/%a/.test(logFile) && !/%j/.test(logFile)) {
      add('array-output-shared', 'warning', 'Every array task writes to the same output file, so they overwrite each other. Add %A_%a to the file name.', 'output');
    }
  }

  // Output files
  const logFile = outputPath(form);
  if (form.format === 'slurm' && !form.arrayEnabled && !/%[jJA]/.test(logFile)) {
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
  const mpiLauncher = /^\s*(mpirun|mpiexec)/m.exec(commands)?.[1];
  if (mpiLauncher && !preset.mpiLoaded && !modules.some((m) => /mpi/i.test(m))) {
    add('mpi-not-loaded', 'warning', `The command uses ${mpiLauncher}, but no MPI module is loaded. Load the same MPI module you compiled with.`, 'modules');
  }
  if (/^\s*cd(\s+~\/?)?\s*$/m.test(commands)) {
    add('cd-home', 'note', 'Jobs start in the folder you submit from. A bare cd moves to your home folder, which may not be what you want.', 'command');
  }

  if (form.exclusive && coresPerNodeNeeded < (partition?.coresPerNode ?? Infinity) / 2) {
    add('exclusive-small', 'note', 'You reserve whole nodes but use less than half the cores. That makes the wait longer and blocks other users.', 'exclusive');
  }

  // Azure CycleCloud
  if (form.format === 'slurm' && preset.cloud === 'azure') {
    const type = form.instanceType.trim();
    if (type && !INSTANCE_PATTERN.azure.test(type)) {
      add('instance-type-format', 'warning', `"${type}" does not look like an Azure VM size. They look like Standard_F4s_v2 or Standard_NC24ads_A100_v4.`, 'instanceType');
    }
    if (type) {
      add('azure-dynamic', 'note', 'Only dynamic partitions tag nodes with their VM size. The hpc, htc and gpu partitions each have one size, so leave the VM size empty there.', 'instanceType');
    }
  }

  // AWS clusters
  if (form.format === 'slurm' && preset.aws) {
    const type = form.instanceType.trim();
    if (type && !INSTANCE_PATTERN.aws.test(type)) {
      add('instance-type-format', 'warning', `"${type}" does not look like an EC2 instance type. They look like c6i.2xlarge or g5.xlarge, in lower case.`, 'instanceType');
    }
    if (type && preset.aws === 'pcs') {
      add('pcs-features', 'note', 'PCS knows the instance type only if your admin added it as a feature on the compute node group. Run sinfo -o "%P %f" to check. If it is not there, leave the instance type empty.', 'instanceType');
    }
    if (preset.aws === 'parallelcluster' && form.memGB > 0 && form.memMode === 'per-cpu') {
      add('pcluster-mem-per-cpu', 'warning', 'AWS advises against memory per CPU unless the admin turned on memory-based scheduling, which is off by default. Ask for memory per node.', 'memMode');
    }
    if (form.gpus > 0 && form.gpuType.trim()) {
      add('aws-gpu-type', 'warning', 'AWS clusters seldom name GPU types in Slurm. Pick the GPU through the instance type, such as g5.xlarge for an A10G, and leave the GPU type empty.', 'gpuType');
    }
  }

  // Cloud storage
  const keyPattern = /AWS_SECRET_ACCESS_KEY|aws_secret_access_key|\bAKIA[0-9A-Z]{16}\b|aws\s+configure\s+set/;
  if (keyPattern.test(form.command) || keyPattern.test(form.extraDirectives)) {
    add('aws-keys-in-script', 'error', 'The script holds AWS keys, so anyone who can read it or the job details can see them. Use the instance role on AWS, or an AWS profile set up on the cluster.', 'command');
  }
  const cloudKeyPattern = /AccountKey=|AZCOPY_SPA_CLIENT_SECRET|AZURE_CLIENT_SECRET|[?&]sig=|"private_key"\s*:/;
  const addresses = form.s3Enabled ? `${form.s3Input}\n${form.s3Output}` : '';
  if (cloudKeyPattern.test(form.command) || cloudKeyPattern.test(form.extraDirectives) || cloudKeyPattern.test(addresses)) {
    add('cloud-keys-in-script', 'error', 'The script holds a storage key, a SAS token or a client secret, so anyone who can read it or the job details can see it. Let the nodes sign in with their own identity, such as a managed identity on Azure or a service account on Google Cloud.', form.s3Enabled && cloudKeyPattern.test(addresses) ? 's3Input' : 'command');
  }
  if (form.s3Enabled) {
    const input = form.s3Input.trim();
    const output = form.s3Output.trim();
    if (!input && !output) {
      add('s3-empty', 'warning', 'Copying to and from cloud storage is on, but no address is set. Fill in where to copy from, where to upload to, or both.', 's3Input');
    }
    const shapes = 'Use s3://bucket/path/ for Amazon S3, gs://bucket/path/ for Google Cloud Storage, or https://ACCOUNT.blob.core.windows.net/CONTAINER/path/ for Azure.';
    if (input && !storageKind(input)) {
      add('s3-input-url', 'error', `"${input}" is not a storage address this page knows. ${shapes}`, 's3Input');
    }
    if (output && !storageKind(output)) {
      add('s3-output-url', 'error', `"${output}" is not a storage address this page knows. ${shapes}`, 's3Output');
    }
    if (input.endsWith('/') && form.arrayEnabled) {
      add('s3-array-input', 'note', 'Every array task downloads the whole input folder. For a big folder, copy only the file each task needs in your command.', 's3Input');
    }
    const dir = form.s3Results.trim().replace(/\/+$/, '') || 'results';
    if (output && form.arrayEnabled && !commands.includes('RESULTS_DIR')) {
      add('s3-array-results', 'warning', `Array tasks run in the same folder, so they would overwrite each other's results. Save each task's output in "$RESULTS_DIR", which is ${dir}/task-N, a folder for each task. Only that folder gets uploaded.`, 'command');
    } else if (output && !commands.includes('RESULTS_DIR') && !commands.includes(dir)) {
      add('s3-results-unused', 'note', `Only files in ${dir}/ get uploaded. Save your output there, or use "$RESULTS_DIR" in your command.`, 's3Results');
    }
    const kinds = new Set([input, output].filter(Boolean).map((u) => storageKind(u)).filter((k): k is StorageKind => k !== null));
    const home = { s3: preset.aws, gcs: preset.cloud === 'gcp', azure: preset.cloud === 'azure' };
    const how = {
      s3: 'The nodes reach S3 through their instance role, so no keys go in the script. The role needs read access to the input and write access to the results.',
      gcs: 'The nodes reach Cloud Storage through their service account, so no keys go in the script. It needs read access to the input and write access to the results.',
      azure: 'The nodes reach Blob Storage through their managed identity, so no keys go in the script. It needs Storage Blob Data Reader on the input and Contributor on the results.',
    };
    const tool = { s3: 'the AWS CLI', gcs: 'gcloud', azure: 'azcopy' };
    for (const k of kinds) {
      add(
        kinds.size > 1 ? `s3-credentials-${k}` : 's3-credentials',
        'note',
        home[k] ? how[k] : `The nodes need ${tool[k]} and permission to use ${STORAGE_NAME[k]}. Ask your admin how that is set up on this cluster.`,
        's3Input',
      );
    }
  }

  // Options typed in the "other options" field
  const extra = extraOptions(form);
  if (form.format !== 'slurm' && extra.length) {
    add('extra-slurm-only', 'warning', `The other Slurm options are left out of the ${form.format === 'pbs' ? 'PBS' : 'LSF'} script, because they only work under Slurm. Add the matching lines by hand.`, 'extraDirectives');
  }
  if (form.format === 'slurm') {
    const bad = extra.filter((l) => !l.startsWith('-'));
    if (bad.length) {
      add('extra-not-option', 'error', `"${bad[0]}" in the other options does not start with a dash, so sbatch cannot read it. Write it like --dependency=afterok:12345.`, 'extraDirectives');
    }
    const formWrites = new Set(['job-name', 'account', 'partition', 'nodes', 'ntasks', 'cpus-per-task', 'time', 'output']);
    const twice = extra.flatMap((l) => parseOptions(l).map((o) => o.name)).filter((n) => formWrites.has(n));
    if (twice.length) {
      add('extra-duplicate', 'warning', `The form already writes --${twice[0]}. Slurm uses the last one, so the line in the other options wins. Set it in the form.`, 'extraDirectives');
    }
  }

  // PBS and LSF output
  if (form.format !== 'slurm') {
    const name = form.format === 'pbs' ? 'PBS' : 'LSF';
    if (/^\s*srun\b/m.test(commands)) {
      add('srun-not-slurm', 'warning', `srun only works under Slurm. Under ${name}, start MPI programs with mpirun or mpiexec.`, 'command');
    }
    const { changed } = (form.format === 'pbs' ? pbsVars : lsfVars)(form.command);
    if (changed.length) {
      add('vars-translated', 'note', `The script swaps ${changed.map((v) => `$${v}`).join(', ')} for the ${name} version, so the command works as it is.`, 'command');
    }
    const left = [...new Set(form.command.match(/SLURM_[A-Z_]+/g) ?? [])].filter((v) => !changed.includes(v));
    if (left.length) {
      add('slurm-vars-left', 'warning', `${left.map((v) => `$${v}`).join(', ')} has no ${name} match, so it will be empty when the job runs.`, 'command');
    }
  }
  if (form.format === 'pbs') {
    if (form.arrayEnabled && /[,%]/.test(form.arraySpec)) {
      add('pbs-array-simplified', 'warning', `PBS Pro reads one range, so the script uses ${pbsArray(form.arraySpec)}. Lists and the % limit are left out.`, 'arraySpec');
    }
    if (/%/.test(form.output) || /%/.test(form.error)) {
      add('pbs-output-pattern', 'note', 'PBS does not fill in %j style patterns, so the script leaves that file name out and PBS names the log after the job.', 'output');
    }
  }
  if (form.format === 'lsf' && form.arrayEnabled) {
    const out = lsfPath(form.output.trim() || 'lsf-%J_%I.out', form.jobName);
    if (!out.includes('%I')) {
      add('lsf-array-output', 'warning', 'Every array task writes to the same output file, so they overwrite each other. Add %I to the file name.', 'output');
    }
  }

  const order: Record<Severity, number> = { error: 0, warning: 1, note: 2 };
  return found.sort((a, b) => order[a.severity] - order[b.severity]);
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Reads out size-based time limits, such as "Up to 91 nodes: 2 hours. Up to 183 nodes: 6 hours." */
function describeLimits(limits: { maxNodes: number; maxTime: string }[]): string {
  return limits
    .map((b) => `Up to ${b.maxNodes.toLocaleString('en-US')} nodes: ${describeMinutes(parseSlurmTime(b.maxTime) ?? 0)}.`)
    .join(' ');
}
