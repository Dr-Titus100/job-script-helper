import type { Format, JobForm, Partition, Preset } from './types';
import generic from '../presets/generic.json';
import borah from '../presets/borah.json';
import lemhi from '../presets/lemhi.json';
import nersc from '../presets/nersc.json';
import awsParallelCluster from '../presets/aws-parallelcluster.json';
import awsPcs from '../presets/aws-pcs.json';
import anvil from '../presets/anvil.json';
import expanse from '../presets/expanse.json';
import delta from '../presets/delta.json';
import bridges2 from '../presets/bridges2.json';
import frontier from '../presets/frontier.json';
import aurora from '../presets/aurora.json';
import googleCloud from '../presets/google-cloud.json';
import azureCycleCloud from '../presets/azure-cyclecloud.json';

/**
 * Every cluster preset the page offers. To add a cluster, put a JSON file
 * in src/presets/ and add it to this list. CONTRIBUTING.md has the steps.
 */
export const PRESETS: Preset[] = [generic as Preset, borah as Preset, lemhi as Preset, nersc as Preset,
  anvil as Preset, expanse as Preset, delta as Preset, bridges2 as Preset,
  frontier as Preset, aurora as Preset,
  awsParallelCluster as Preset, awsPcs as Preset, googleCloud as Preset, azureCycleCloud as Preset];

export function getPreset(id: string): Preset {
  return PRESETS.find((p) => p.id === id) ?? PRESETS[0];
}

/** The kind of machine name the instance field takes, or null when the cluster has no such field. */
export function instanceStyle(preset: Preset): 'aws' | 'azure' | null {
  if (preset.aws) return 'aws';
  if (preset.cloud === 'azure') return 'azure';
  return null;
}

/** Instance types as the cluster names them, such as c6i.2xlarge on AWS or Standard_F4s_v2 on Azure. */
export const INSTANCE_PATTERN = { aws: /^[a-z][a-z0-9-]*\.[a-z0-9-]+$/, azure: /^Standard_[A-Za-z0-9_]+$/ } as const;

/** True when the preset can be used to write a script for this scheduler. */
export function usableWith(preset: Preset, format: Format): boolean {
  if (preset.id === 'generic') return true;
  return (preset.scheduler ?? 'slurm') === format;
}

/** The presets to offer for a scheduler. The plain preset comes first. */
export function presetsFor(format: Format): Preset[] {
  return PRESETS.filter((p) => usableWith(p, format));
}

export function getPartition(preset: Preset, name: string): Partition | undefined {
  return preset.partitions.find((p) => p.name === name);
}

/** Name to show for a partition in messages. */
export function partitionLabel(p: Partition): string {
  return p.label ?? p.name;
}

/** The form a new visitor starts with. */
export function defaultForm(presetId = 'generic'): JobForm {
  const preset = getPreset(presetId);
  return {
    format: preset.scheduler ?? 'slurm',
    cluster: preset.id,
    jobName: 'my-job',
    account: '',
    partition: preset.defaultPartition,
    nodes: 1,
    ntasks: 1,
    cpusPerTask: 1,
    memMode: 'per-node',
    memGB: 4,
    gpus: 0,
    gpuType: '',
    instanceType: '',
    days: 0,
    hours: 1,
    minutes: 0,
    exclusive: false,
    arrayEnabled: false,
    arraySpec: '1-10',
    output: '',
    error: '',
    mailTypes: [],
    mailUser: '',
    modules: '',
    condaEnv: '',
    command: 'python my_script.py',
    extraDirectives: '',
    s3Enabled: false,
    s3Input: '',
    s3Output: '',
    s3Results: 'results',
    commentLines: false,
  };
}
