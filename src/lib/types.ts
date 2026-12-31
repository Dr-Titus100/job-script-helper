/** One partition (queue) of a cluster, as a preset file describes it. */
export interface Partition {
  name: string;
  kind: 'cpu' | 'gpu';
  /** CPU cores on the largest node in the partition. null when unknown. */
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
  partitions: Partition[];
}

export type MemMode = 'per-node' | 'per-cpu';
export type MailType = 'BEGIN' | 'END' | 'FAIL';

/** Everything the form collects. */
export interface JobForm {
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
