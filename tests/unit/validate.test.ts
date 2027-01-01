import { describe, expect, it } from 'vitest';
import { arraySize, validate } from '../../src/lib/validate';
import { defaultForm, getPreset } from '../../src/lib/presets';
import type { JobForm } from '../../src/lib/types';
import { CASES } from './cases';

const borah = getPreset('borah');
const generic = getPreset('generic');
const base: JobForm = { ...defaultForm('borah'), modules: 'borah-base' };
const ids = (form: Partial<JobForm>, preset = borah) => validate({ ...base, ...form }, preset).map((w) => w.id);

describe('reference cases', () => {
  it('raise no errors', () => {
    for (const [name, form] of Object.entries(CASES)) {
      const errors = validate(form, getPreset(form.cluster)).filter((w) => w.severity === 'error');
      expect(errors, name).toEqual([]);
    }
  });

  it('the default form only warns about loading Python', () => {
    expect(validate(defaultForm('borah'), borah).map((w) => w.id)).toEqual(['software-not-loaded']);
  });
});

describe('the top mistakes', () => {
  it('1. GPU on a CPU partition', () => {
    expect(ids({ gpus: 1 })).toContain('gpu-on-cpu-partition');
  });

  it('2. memory above what a node has', () => {
    expect(ids({ memGB: 500 })).toContain('mem-over-node');
    expect(validate({ ...base, memGB: 500 }, borah).find((w) => w.id === 'mem-over-node')?.message).toContain('bigmem');
    expect(ids({ memMode: 'per-cpu', memGB: 8, cpusPerTask: 48 })).toContain('mem-over-node');
  });

  it('3. memory right at the node limit', () => {
    expect(ids({ memGB: 190 })).toContain('mem-near-node');
    expect(ids({ memGB: 180 })).not.toContain('mem-near-node');
  });

  it('4. wrong partition name', () => {
    expect(ids({ partition: 'bsudfg' })).toContain('partition-unknown');
    expect(ids({ partition: 'whatever' }, generic)).not.toContain('partition-unknown');
  });

  it('5. time above the partition limit', () => {
    expect(ids({ partition: 'short', days: 8 })).toContain('time-over-limit');
    expect(ids({ days: 28, hours: 0 })).not.toContain('time-over-limit');
    expect(ids({ days: 0, hours: 0, minutes: 0 })).toContain('time-zero');
  });

  it('6. tasks mixed up with CPUs per task', () => {
    expect(ids({ ntasks: 8 })).toContain('tasks-vs-cpus');
    expect(ids({ ntasks: 8, command: 'srun ./app' })).not.toContain('tasks-vs-cpus');
    expect(ids({ nodes: 2, ntasks: 2 })).toContain('nodes-without-launcher');
  });

  it('7. more cores than a node has', () => {
    expect(ids({ cpusPerTask: 64 })).toContain('cores-over-node');
    expect(ids({ nodes: 2, ntasks: 96, command: 'srun ./app' })).not.toContain('cores-over-node');
  });

  it('8. software not loaded', () => {
    expect(ids({ modules: '' })).toContain('software-not-loaded');
    expect(ids({ modules: '', condaEnv: 'env' })).not.toContain('software-not-loaded');
    expect(ids({ command: 'mpirun ./a.out', ntasks: 4 })).toContain('mpi-not-loaded');
  });

  it('9. log folder that does not exist', () => {
    expect(ids({ output: 'logs/%j.out' })).toContain('folder-logs');
    expect(ids({ output: 'run-%j.out' }).some((id) => id.startsWith('folder-'))).toBe(false);
  });

  it('10. array tasks writing to one file', () => {
    expect(ids({ arrayEnabled: true, output: 'out.txt' })).toContain('array-output-shared');
    expect(ids({ arrayEnabled: true })).not.toContain('array-output-shared');
    expect(ids({ arrayEnabled: true, arraySpec: '1-x' })).toContain('array-invalid');
  });
});

describe('other checks', () => {
  it('GPU limits and types', () => {
    expect(ids({ partition: 'gpu', gpus: 0 })).toContain('gpu-partition-no-gpu');
    expect(ids({ partition: 'gpu-v100', gpus: 4 })).toContain('gpus-over-node');
    expect(ids({ partition: 'gpu', gpus: 1, gpuType: 'A100' })).toContain('gpu-type-unknown');
    expect(ids({ partition: 'gpu', gpus: 1 })).toContain('gpu-type-mixed');
    expect(ids({ partition: 'gpu-l40', gpus: 1, gpuType: 'L40' })).toContain('gpu-type-not-needed');
  });

  it('node limits per user', () => {
    expect(ids({ partition: 'bigmem', nodes: 2, ntasks: 2, command: 'srun ./a' })).toContain('nodes-over-limit');
    expect(ids({ nodes: 9, ntasks: 9, command: 'srun ./a' })).toContain('nodes-over-limit');
  });

  it('tasks below nodes', () => {
    expect(ids({ nodes: 3, ntasks: 2 })).toContain('tasks-below-nodes');
  });

  it('email', () => {
    expect(ids({ mailUser: 'me@example.edu' })).toContain('mail-no-type');
    expect(ids({ mailTypes: ['FAIL'] })).toContain('mail-no-user');
    expect(ids({ mailTypes: ['FAIL'], mailUser: 'not-an-email' })).toContain('mail-invalid');
  });

  it('preemptable partitions get a note', () => {
    expect(ids({ partition: 'short' })).toContain('preemptable');
  });

  it('a bare cd', () => {
    expect(ids({ command: 'cd\npython run.py' })).toContain('cd-home');
    expect(ids({ command: 'cd ~\npython run.py' })).toContain('cd-home');
    expect(ids({ command: 'cd work\npython run.py' })).not.toContain('cd-home');
  });

  it('empty command', () => {
    expect(ids({ command: '  \n# only a comment\n' })).toContain('command-missing');
  });

  it('errors come first', () => {
    const list = validate({ ...base, gpus: 1, partition: 'short', mailUser: 'x@y.z' }, borah);
    const order = list.map((w) => w.severity);
    expect(order).toEqual([...order].sort((a, b) => ['error', 'warning', 'note'].indexOf(a) - ['error', 'warning', 'note'].indexOf(b)));
  });
});

describe('arraySize', () => {
  it('counts tasks', () => {
    expect(arraySize('1-10')).toBe(10);
    expect(arraySize('1-100%10')).toBe(100);
    expect(arraySize('1,3,5')).toBe(3);
    expect(arraySize('0-20:5')).toBe(5);
    expect(arraySize('5-1')).toBeNull();
    expect(arraySize('a')).toBeNull();
  });
});

describe('new presets and formats', () => {
  const nersc = getPreset('nersc');
  const nids = (form: Partial<JobForm>) => validate({ ...defaultForm('nersc'), modules: 'python', ...form }, nersc).map((w) => w.id);

  it('preempt needs at least two hours', () => {
    expect(nids({ partition: 'cpu-preempt', hours: 1 })).toContain('time-under-min');
    expect(nids({ partition: 'cpu-preempt', hours: 3 })).not.toContain('time-under-min');
  });

  it('debug stops at 30 minutes', () => {
    expect(nids({ partition: 'gpu-debug', gpus: 1, hours: 1 })).toContain('time-over-limit');
  });

  it('notes two threads per core', () => {
    expect(nids({ cpusPerTask: 3 })).toContain('threads-per-core');
    expect(nids({ cpusPerTask: 4 })).not.toContain('threads-per-core');
  });

  it('shared GPU allows two GPUs', () => {
    expect(nids({ partition: 'gpu-shared', gpus: 3 })).toContain('gpus-over-node');
  });

  it('Lemhi high memory for big jobs', () => {
    const msg = validate({ ...defaultForm('lemhi'), modules: 'x', memGB: 500 }, getPreset('lemhi')).find((w) => w.id === 'mem-over-node')?.message;
    expect(msg).toContain('high-memory');
  });

  const fids = (form: Partial<JobForm>) => validate({ ...defaultForm('generic'), modules: 'x', partition: 'q', ...form }, generic).map((w) => w.id);

  it('srun under PBS or LSF', () => {
    expect(fids({ format: 'pbs', command: 'srun ./a' })).toContain('srun-not-slurm');
    expect(fids({ format: 'lsf', command: 'srun ./a' })).toContain('srun-not-slurm');
  });

  it('Slurm variables are swapped or flagged', () => {
    expect(fids({ format: 'pbs', command: 'echo $SLURM_ARRAY_TASK_ID' })).toContain('vars-translated');
    expect(fids({ format: 'lsf', command: 'echo $SLURM_NTASKS' })).toContain('slurm-vars-left');
  });

  it('PBS array limits and file patterns', () => {
    expect(fids({ format: 'pbs', arrayEnabled: true, arraySpec: '1-10%2' })).toContain('pbs-array-simplified');
    expect(fids({ format: 'pbs', output: 'log-%j.txt' })).toContain('pbs-output-pattern');
  });

  it('LSF array tasks writing to one file', () => {
    expect(fids({ format: 'lsf', arrayEnabled: true, output: 'log-%j.txt' })).toContain('lsf-array-output');
    expect(fids({ format: 'lsf', arrayEnabled: true })).not.toContain('lsf-array-output');
  });
});

describe('other Slurm options', () => {
  const base = () => ({ ...defaultForm('borah'), extraDirectives: '--dependency=afterok:1' });
  it('writes nothing wrong for a plain option', () => {
    expect(validate(base(), getPreset('borah')).map((w) => w.id)).not.toContain('extra-not-option');
  });
  it('flags a line without a dash and a repeated option', () => {
    const ids = validate({ ...base(), extraDirectives: 'dependency=afterok:1\n--time=5' }, getPreset('borah')).map((w) => w.id);
    expect(ids).toContain('extra-not-option');
    expect(ids).toContain('extra-duplicate');
  });
  it('warns that PBS and LSF leave them out', () => {
    expect(validate({ ...base(), format: 'pbs', cluster: 'generic' }, getPreset('generic')).map((w) => w.id)).toContain('extra-slurm-only');
  });
});


describe('AWS clusters and S3', () => {
  const ids = (f: Partial<JobForm>, preset = 'aws-parallelcluster') =>
    validate({ ...defaultForm(preset), ...f }, getPreset(preset)).map((w) => w.id);

  it('accepts the reference AWS cases without errors', () => {
    for (const name of ['pcluster-s3', 'pcs-gpu-array', 'pbs-s3-array']) {
      const form = CASES[name];
      const errors = validate(form, getPreset(form.cluster)).filter((w) => w.severity === 'error');
      expect(errors, name).toEqual([]);
    }
  });
  it('checks the instance type', () => {
    expect(ids({ instanceType: 'C6i Large' })).toContain('instance-type-format');
    expect(ids({ instanceType: 'hpc7a.96xlarge' })).not.toContain('instance-type-format');
    expect(ids({ instanceType: 'c6i.large' }, 'aws-pcs')).toContain('pcs-features');
    expect(ids({ instanceType: 'c6i.large' })).not.toContain('pcs-features');
  });
  it('warns about memory per CPU on ParallelCluster only', () => {
    expect(ids({ memMode: 'per-cpu', memGB: 2 })).toContain('pcluster-mem-per-cpu');
    expect(ids({ memMode: 'per-cpu', memGB: 2 }, 'aws-pcs')).not.toContain('pcluster-mem-per-cpu');
  });
  it('checks S3 paths', () => {
    expect(ids({ s3Enabled: true })).toContain('s3-empty');
    expect(ids({ s3Enabled: true, s3Input: 'my-bucket/data' })).toContain('s3-input-url');
    expect(ids({ s3Enabled: true, s3Output: 'https://bucket' })).toContain('s3-output-url');
    expect(ids({ s3Enabled: true, s3Output: 's3://bucket/out/', command: 'python a.py' })).toContain('s3-results-unused');
    expect(ids({ s3Enabled: true, s3Output: 's3://bucket/out/', command: 'python a.py --out results/' })).not.toContain('s3-results-unused');
    expect(ids({ s3Enabled: false, s3Input: 'nonsense' })).not.toContain('s3-input-url');
  });
  it('flags AWS keys in the script on any cluster', () => {
    expect(ids({ command: 'export AWS_SECRET_ACCESS_KEY=abc\npython a.py' }, 'borah')).toContain('aws-keys-in-script');
    expect(ids({ command: 'aws configure set aws_access_key_id AKIAABCDEFGHIJKLMNOP' }, 'generic')).toContain('aws-keys-in-script');
  });
});

describe('NSF ACCESS presets', () => {
  const on = (id: string, form: Partial<JobForm>) =>
    validate({ ...defaultForm(id), ...form }, getPreset(id)).map((w) => w.id);

  it('Bridges-2 GPU partitions need a GPU type', () => {
    expect(on('bridges2', { partition: 'GPU-shared', gpus: 1 })).toContain('gpu-type-required');
    expect(on('bridges2', { partition: 'GPU-shared', gpus: 1, gpuType: 'l40s-48' })).not.toContain('gpu-type-required');
    expect(on('bridges2', { partition: 'GPU-shared', gpus: 1, gpuType: 'a100' })).toContain('gpu-type-unknown');
  });

  it('flags limits from the docs', () => {
    expect(on('anvil', { partition: 'gpu-debug', gpus: 3 })).toContain('gpus-over-node');
    expect(on('anvil', { partition: 'debug', hours: 3 })).toContain('time-over-limit');
    expect(on('expanse', { partition: 'debug', nodes: 3, ntasks: 3 })).toContain('nodes-over-limit');
    expect(on('delta', { partition: 'cpu', gpus: 1 })).toContain('gpu-on-cpu-partition');
    expect(on('delta', { partition: 'gpuA40x4-preempt', gpus: 1 })).toContain('preemptable');
  });

  it('every preset starts on a partition it has', () => {
    for (const id of ['anvil', 'expanse', 'delta', 'bridges2']) {
      const p = getPreset(id);
      expect(p.id).toBe(id);
      expect(p.partitions.map((x) => x.name)).toContain(p.defaultPartition);
    }
  });
});

describe('Frontier', () => {
  const on = (form: Partial<JobForm>) =>
    validate({ ...defaultForm('frontier'), account: 'abc123', ...form }, getPreset('frontier')).map((w) => w.id);

  it('limits time by job size in batch', () => {
    expect(on({ partition: 'batch', nodes: 1, ntasks: 1, hours: 3 })).toContain('time-over-size-limit');
    expect(on({ partition: 'batch', nodes: 100, ntasks: 100, hours: 3 })).not.toContain('time-over-size-limit');
    expect(on({ partition: 'batch', nodes: 100, ntasks: 100, hours: 7 })).toContain('time-over-size-limit');
    expect(on({ partition: 'batch', nodes: 200, ntasks: 200, hours: 12 })).not.toContain('time-over-size-limit');
    expect(on({ partition: 'batch', nodes: 200, ntasks: 200, hours: 13 })).toContain('time-over-limit');
    expect(on({ partition: 'batch', nodes: 200, ntasks: 200, hours: 13 })).not.toContain('time-over-size-limit');
  });

  it('lets small long jobs use extended', () => {
    expect(on({ partition: 'extended', nodes: 1, ntasks: 1, hours: 20 })).not.toContain('time-over-size-limit');
    expect(on({ partition: 'extended', nodes: 1, ntasks: 1, hours: 20 })).not.toContain('time-over-limit');
  });
});

describe('Aurora', () => {
  const on = (form: Partial<JobForm>) =>
    validate({ ...defaultForm('aurora'), account: 'MyProject', ...form }, getPreset('aurora')).map((w) => w.id);

  it('starts as a PBS form', () => {
    expect(defaultForm('aurora').format).toBe('pbs');
  });

  it('keeps small jobs out of prod', () => {
    expect(on({ partition: 'prod', nodes: 10, ntasks: 10 })).toContain('nodes-under-min');
    expect(on({ partition: 'prod', nodes: 300, ntasks: 300, hours: 12 })).not.toContain('nodes-under-min');
    expect(on({ partition: 'prod', nodes: 300, ntasks: 300, hours: 13 })).toContain('time-over-size-limit');
    expect(on({ partition: 'debug-scaling', nodes: 1 })).toContain('nodes-under-min');
  });

  it('explains that nodes are whole', () => {
    const found = on({ partition: 'debug' });
    expect(found).toContain('pbs-whole-nodes');
    expect(found).not.toContain('gpu-partition-no-gpu');
  });
});

describe('cloud storage checks', () => {
  const on = (id: string, form: Partial<JobForm>) =>
    validate({ ...defaultForm(id), s3Enabled: true, command: 'python a.py "$RESULTS_DIR"', ...form }, getPreset(id)).map((w) => w.id);

  it('knows all three kinds of address', () => {
    for (const s3Input of ['s3://bucket/in/', 'gs://bucket/in/', 'https://acct.blob.core.windows.net/c/in/']) {
      expect(on('generic', { s3Input })).not.toContain('s3-input-url');
    }
    expect(on('generic', { s3Input: 'gcs://bucket/in/' })).toContain('s3-input-url');
    expect(on('generic', { s3Output: 'https://example.com/out/' })).toContain('s3-output-url');
  });

  it('flags a SAS token or account key', () => {
    expect(on('azure-cyclecloud', { s3Input: 'https://acct.blob.core.windows.net/c/in/?sv=2024&sig=abc' })).toContain('cloud-keys-in-script');
    expect(on('generic', { command: 'export AZURE_CLIENT_SECRET=x\npython a.py' })).toContain('cloud-keys-in-script');
  });

  it('says how each cloud signs in', () => {
    const notes = (id: string, s3Input: string) =>
      validate({ ...defaultForm(id), s3Enabled: true, s3Input }, getPreset(id)).find((w) => w.id === 's3-credentials')?.message ?? '';
    expect(notes('google-cloud', 'gs://bucket/in/')).toContain('service account');
    expect(notes('azure-cyclecloud', 'https://acct.blob.core.windows.net/c/in/')).toContain('managed identity');
    expect(notes('borah', 'gs://bucket/in/')).toContain('gcloud');
  });

  it('checks Azure VM sizes', () => {
    expect(on('azure-cyclecloud', { s3Enabled: false, instanceType: 'f4s_v2' })).toContain('instance-type-format');
    expect(on('azure-cyclecloud', { s3Enabled: false, instanceType: 'Standard_F4s_v2' })).not.toContain('instance-type-format');
  });
});

describe('MPI module check', () => {
  it('names the launcher and trusts clusters that load MPI by default', () => {
    const w = validate({ ...base, command: 'mpiexec -n 4 ./a', ntasks: 4 }, borah).find((x) => x.id === 'mpi-not-loaded');
    expect(w?.message).toContain('uses mpiexec');
    const aurora = validate({ ...defaultForm('aurora'), command: 'mpiexec -n 4 ./a', ntasks: 4 }, getPreset('aurora')).map((x) => x.id);
    expect(aurora).not.toContain('mpi-not-loaded');
  });
});
