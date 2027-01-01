import { describe, expect, it } from 'vitest';
import { EXPLAIN } from '../../src/lib/explain';
import { validate } from '../../src/lib/validate';
import { PRESETS, defaultForm } from '../../src/lib/presets';
import type { JobForm } from '../../src/lib/types';
import { CASES } from './cases';

const BANNED = /[\u2014;]/;

// Forms that between them trigger every rule in the validator.
const TRIGGERS: Partial<JobForm>[] = [
  { jobName: 'a b', partition: 'nope' },
  { partition: '' },
  { nodes: 0, ntasks: 0, cpusPerTask: 0 },
  { nodes: 3, ntasks: 2 },
  { nodes: 2, ntasks: 4 },
  { cpusPerTask: 64, memGB: 500, gpus: 1 },
  { memMode: 'per-cpu', memGB: 4, cpusPerTask: 47 },
  { memGB: 0 },
  { memGB: -1, gpus: -1 },
  { partition: 'gpu', gpus: 0 },
  { partition: 'gpu-v100', gpus: 3, gpuType: 'V100' },
  { partition: 'gpu', gpus: 1, gpuType: 'A100' },
  { partition: 'gpu', gpus: 1 },
  { days: 0, hours: 0, minutes: 0 },
  { partition: 'short', days: 9 },
  { arrayEnabled: true, arraySpec: 'x', output: 'logs/out.txt', error: 'err/e.txt' },
  { output: 'out.txt' },
  { mailTypes: ['END'] },
  { mailUser: 'nope' },
  { command: '' },
  { command: 'cd\nmpirun ./a', ntasks: 4 },
  { exclusive: true },
  { partition: 'bigmem', nodes: 2, ntasks: 2, command: 'srun ./a' },
];

const EXTRA: Partial<JobForm>[] = [
  { partition: 'cpu-preempt', hours: 1, cpusPerTask: 3 },
  { format: 'pbs', command: 'srun echo $SLURM_ARRAY_TASK_ID $SLURM_NTASKS', arrayEnabled: true, arraySpec: '1-4%2', output: 'a-%j' },
  { format: 'lsf', arrayEnabled: true, output: 'a-%j' },
  { instanceType: 'C6I Large', memMode: 'per-cpu', memGB: 2, gpus: 1, gpuType: 'A10G' },
  { instanceType: 'g5.xlarge', s3Enabled: true },
  { s3Enabled: true, s3Input: 'my-bucket/data/', s3Output: 'bucket', arrayEnabled: true, arraySpec: '1-2' },
  { s3Enabled: true, s3Input: 's3://ok-bucket/data/', s3Output: 's3://ok-bucket/out/', arrayEnabled: true, arraySpec: '1-2' },
  { command: 'export AWS_SECRET_ACCESS_KEY=abc\npython a.py' },
  { extraDirectives: 'dependency=afterok:1\n--time=5' },
  { format: 'lsf', extraDirectives: '--requeue' },
  { partition: 'GPU-shared', gpus: 1 },
  { partition: 'ai', gpus: 1, memGB: 100 },
  { partition: 'batch', nodes: 1, ntasks: 1, hours: 5 },
  { partition: 'prod', nodes: 10, ntasks: 10 },
  { s3Enabled: true, s3Input: 'gs://b/in/', s3Output: 'https://acct.blob.core.windows.net/c/out/?sig=x' },
  { instanceType: 'f4', s3Enabled: true, s3Input: 'https://acct.blob.core.windows.net/c/in/' },
];

describe('house style', () => {
  it('explanations have no em dashes or semicolons', () => {
    for (const form of Object.values(CASES)) {
      for (const [key, fn] of Object.entries(EXPLAIN)) {
        expect(fn(form), key).not.toMatch(BANNED);
      }
    }
  });

  it('warnings have no em dashes or semicolons', () => {
    const seen = new Set<string>();
    for (const preset of PRESETS) {
      for (const t of [...TRIGGERS, ...EXTRA]) {
        for (const w of validate({ ...defaultForm(preset.id), ...t }, preset)) {
          seen.add(w.id.startsWith('folder-') ? 'folder' : w.id);
          expect(w.message, w.id).not.toMatch(BANNED);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(30);
  });
});
