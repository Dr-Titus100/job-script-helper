import type { JobForm } from '../../src/lib/types';
import { defaultForm } from '../../src/lib/presets';

/** Named form states with a matching reference script in tests/fixtures. */
export const CASES: Record<string, JobForm> = {
  'borah-basic': defaultForm('borah'),

  'borah-gpu-conda': {
    ...defaultForm('borah'),
    jobName: 'train',
    partition: 'gpu',
    cpusPerTask: 8,
    memGB: 64,
    gpus: 1,
    gpuType: 'L40',
    days: 1,
    hours: 6,
    minutes: 30,
    output: 'logs/%x-%j.out',
    error: 'logs/%x-%j.err',
    mailTypes: ['END', 'FAIL'],
    mailUser: 'someone@example.edu',
    condaEnv: 'torch',
    command: '# train the model\npython train.py --epochs 20\npython evaluate.py\n\n',
  },

  'generic-array': {
    ...defaultForm('generic'),
    jobName: 'sweep',
    account: 'lab-123',
    partition: 'compute',
    memMode: 'per-cpu',
    memGB: 1.5,
    hours: 0,
    minutes: 30,
    arrayEnabled: true,
    arraySpec: '1-100%10',
    modules: 'R/4.4.1',
    command: 'Rscript run.R "$SLURM_ARRAY_TASK_ID"',
  },

  'borah-mpi': {
    ...defaultForm('borah'),
    jobName: 'HELLOWORLD',
    nodes: 2,
    ntasks: 96,
    memGB: 180,
    hours: 0,
    minutes: 5,
    output: 'log_slurm.o%j',
    exclusive: true,
    modules: 'borah-base\nopenmpi/4.1.3/gcc/12.1.0',
    command: 'mpirun -n 96 ./hello_world',
  },
};
