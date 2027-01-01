/** One partition (queue) of a cluster, as a preset file describes it. */
export interface Partition {
  /** Id used in the form and in share links. Also the Slurm partition name unless `partition` says otherwise. */
  name: string;
  /** Text shown in the menu, when it should differ from the name. */
  label?: string;
  /** Slurm partition to request. Leave out to use `name`, or set null to write no --partition line. */
  partition?: string | null;
  /** QOS to request with --qos, on clusters that pick queues by QOS. */
  qos?: string;
  /** Node feature to request with --constraint, such as cpu or gpu. */
  constraint?: string;
  /** Fewest nodes a job here may ask for. Leave out when it is 1. */
  minNodes?: number;
  /** Time limits that depend on job size, smallest jobs first. A job of up to maxNodes nodes may run for maxTime. */
  nodeTimeLimits?: { maxNodes: number; maxTime: string }[];
  /** Shortest time limit the queue accepts, as D-HH:MM:SS. */
  minTime?: string;
  /** Hardware threads per core when Slurm counts each thread as a CPU. Leave out when it is 1. */
  threadsPerCore?: number;
  kind: 'cpu' | 'gpu';
  /** CPUs Slurm can hand out on the largest node, counting threads when threadsPerCore is above 1. null when unknown. */
  coresPerNode: number | null;
  /** Memory in GB on the largest node in the partition. null when unknown. */
  memPerNodeGB: number | null;
  /** GPUs on the node with the most GPUs. 0 for CPU partitions. */
  gpusPerNode: number;
  /** GPU type names as Slurm expects them in --gres=gpu:TYPE:N. Empty when the partition has one type or none. */
  gpuTypes: string[];
  /** Most nodes one user may hold in this partition. null means no limit. */
  maxNodesPerUser: number | null;
  /** Longest time limit, as D-HH:MM:SS. */
  maxTime: string;
  /** Jobs here may be stopped and requeued for higher priority work. */
  preemptable: boolean;
  /** True when jobs here must name a GPU type. */
  gpuTypeRequired?: boolean;
  /** True when nodes in this partition differ from each other. */
  mixedNodes?: boolean;
  notes?: string;
}

/** A cluster preset, loaded from src/presets/<id>.json. */
export interface Preset {
  id: string;
  name: string;
  /** Date the values were last checked against the sources, as YYYY-MM-DD. */
  checked: string;
  /** Pages the values come from. */
  sources: string[];
  /** Where people report an outdated preset. */
  reportUrl?: string;
  defaultPartition: string;
  /** Time limit Slurm applies when a script gives none, as D-HH:MM:SS. */
  defaultTime?: string;
  /** True when every job must name an account. */
  accountRequired: boolean;
  /** Module names users commonly load. Shown as suggestions. */
  moduleHints: string[];
  notes?: string;
  /** How the script asks for GPUs. gres (the default) writes --gres=gpu:N, and gpus-per-node writes --gpus-per-node=N. */
  gpuFlag?: 'gres' | 'gpus-per-node';
  /** The scheduler the cluster runs, when it is not Slurm. Such presets are offered under that scheduler. */
  scheduler?: 'pbs';
  /** True when an MPI library is loaded by default, so mpiexec works with no module line. */
  mpiLoaded?: boolean;
  /** PBS settings for clusters that run PBS Pro. */
  pbs?: {
    /** Jobs always get whole nodes, so the script asks only for a node count and spreads the chunks out. */
    wholeNodes?: boolean;
    /** Value for -l filesystems=, on clusters that make jobs name the file systems they use. */
    filesystems?: string;
  };
  /** Set for Slurm clusters on Google Cloud or Azure, whose nodes are VMs started on demand. */
  cloud?: 'gcp' | 'azure';
  /** Set for clusters on AWS, whose nodes are EC2 instances started on demand. */
  aws?: 'parallelcluster' | 'pcs';
  partitions: Partition[];
}

export type MemMode = 'per-node' | 'per-cpu';
/** Scheduler the script is written for. */
export type Format = 'slurm' | 'pbs' | 'lsf';
export type MailType = 'BEGIN' | 'END' | 'FAIL';

/** Everything the form collects. */
export interface JobForm {
  format: Format;
  cluster: string;
  jobName: string;
  account: string;
  partition: string;
  nodes: number;
  ntasks: number;
  cpusPerTask: number;
  memMode: MemMode;
  /** Memory in GB, per node or per CPU depending on memMode. 0 means leave it to the cluster default. */
  memGB: number;
  gpus: number;
  /** Empty means any GPU type. */
  gpuType: string;
  /** EC2 instance type on AWS clusters, such as c6i.2xlarge. Empty means any. */
  instanceType: string;
  days: number;
  hours: number;
  minutes: number;
  exclusive: boolean;
  arrayEnabled: boolean;
  /** Slurm array spec, such as 1-10 or 1-100%10. */
  arraySpec: string;
  output: string;
  /** Empty means errors go to the output file. */
  error: string;
  mailTypes: MailType[];
  mailUser: string;
  /** One module per line, or separated by spaces. */
  modules: string;
  condaEnv: string;
  /** Commands to run, one per line. */
  command: string;
  /** More Slurm options the form has no field for, one per line, such as --dependency=afterok:12345. */
  extraDirectives: string;
  /** Copy files from S3 before the command and results to S3 after it. */
  s3Enabled: boolean;
  /** S3 file or folder (ending in /) to copy in. Empty copies nothing in. */
  s3Input: string;
  /** S3 folder that receives the results. Empty uploads nothing. */
  s3Output: string;
  /** Local folder the program writes its results to. */
  s3Results: string;
  /** Write each explanation as a comment above its line. */
  commentLines: boolean;
}

/** One line of a generated script, with the explanation shown beside it. */
export interface ScriptLine {
  text: string;
  /** Key into the explanation table, when the line has one. */
  key?: string;
  /** Plain explanation for this exact line. */
  explain?: string;
  kind: 'shebang' | 'directive' | 'comment' | 'command' | 'blank';
}

export type Severity = 'error' | 'warning' | 'note';

export interface Warning {
  id: string;
  severity: Severity;
  message: string;
  /** Form field the warning is about, so the page can point at it. */
  field?: keyof JobForm;
}
