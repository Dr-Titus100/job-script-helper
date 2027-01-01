import { describe, expect, it } from 'vitest';
import { DIRECTIVES, explainScript, parseMemMB, parseOptions, parseTimeValue } from '../../src/lib/parse';
import { defaultForm } from '../../src/lib/presets';
import type { JobForm } from '../../src/lib/types';
import { generateScript } from '../../src/lib/generate';
import { CASES } from './cases';

const ids = (script: string, preset = 'borah') => explainScript(script, preset).warnings.map((w) => w.id);

describe('reading options', () => {
  it('reads long, short, spaced and quoted forms', () => {
    const opts = parseOptions(' -J run1 --time 2:00:00 -n4 --mem=8G --exclusive -o "my log.txt" # a comment --nodes=9');
    expect(opts.map((o) => [o.name, o.value])).toEqual([
      ['job-name', 'run1'],
      ['time', '2:00:00'],
      ['ntasks', '4'],
      ['mem', '8G'],
      ['exclusive', ''],
      ['output', 'my log.txt'],
    ]);
  });

  it('marks unknown options', () => {
    expect(parseOptions('--frobnicate=1')[0].known).toBe(false);
    expect(parseOptions('--gpus-per-node=2')[0].known).toBe(true);
  });

  it('reads memory and time values', () => {
    expect(parseMemMB('4G')).toBe(4096);
    expect(parseMemMB('500M')).toBe(500);
    expect(parseMemMB('4000')).toBe(4000);
    expect(parseMemMB('2T')).toBe(2 * 1024 * 1024);
    expect(parseMemMB('lots')).toBeNull();
    expect(parseTimeValue('90')).toBe(90);
    expect(parseTimeValue('1-12:00:00')).toBe(36 * 60);
    expect(parseTimeValue('2:00')).toBe(2);
  });
});

describe('explaining generated scripts', () => {
  for (const [name, form] of Object.entries(CASES).filter(([, f]) => f.format === 'slurm')) {
    it(`${name} reads back into the same form`, () => {
      const result = explainScript(generateScript(form), form.cluster);
      expect(result.scheduler).toBe('slurm');
      expect(result.warnings.filter((w) => w.severity === 'error')).toEqual([]);
      expect(result.form).toEqual({ ...form, commentLines: false, command: form.command.replace(/\n+$/, '') });
    });
  }

  it('explains every line of a generated script', () => {
    for (const form of Object.values(CASES).filter((f) => f.format === 'slurm')) {
      const { lines } = explainScript(generateScript(form), form.cluster);
      for (const line of lines.filter((l) => l.kind !== 'blank')) expect(line.explain, line.text).toBeTruthy();
    }
  });
});

describe('mistakes in hand-written scripts', () => {
  it('an #SBATCH line after the first command', () => {
    expect(ids('#!/bin/bash\n#SBATCH --time=1:00:00\necho hi\n#SBATCH --mem=4G\n')).toContain('late-sbatch-4');
  });

  it('a directive Slurm skips because of its spelling', () => {
    expect(ids('#!/bin/bash\n# SBATCH --time=1:00:00\n#sbatch --mem=4G\necho hi\n')).toEqual(
      expect.arrayContaining(['sbatch-typo-2', 'sbatch-typo-3']),
    );
  });

  it('memory with no unit and time in minutes and seconds', () => {
    const list = ids('#!/bin/bash\n#SBATCH --mem=4\n#SBATCH --time=2:00\necho hi\n');
    expect(list).toContain('mem-no-unit-mem');
    expect(list).toContain('time-mm-ss');
  });

  it('two memory options at once', () => {
    expect(ids('#!/bin/bash\n#SBATCH --mem=4G\n#SBATCH --mem-per-cpu=2G\necho hi\n')).toContain('mem-both');
  });

  it('the same option twice', () => {
    expect(ids('#!/bin/bash\n#SBATCH --time=1:00:00\n#SBATCH -t 2:00:00\necho hi\n')).toContain('dup-time');
  });

  it('Windows line breaks and a missing shebang', () => {
    const list = ids('#SBATCH --time=1:00:00\r\necho hi\r\n');
    expect(list).toContain('dos-line-breaks');
    expect(list).toContain('no-shebang');
  });

  it('a bad time value', () => {
    expect(ids('#!/bin/bash\n#SBATCH --time=soon\necho hi\n')).toContain('time-invalid');
  });

  it('no time limit notes the cluster default', () => {
    const w = explainScript('#!/bin/bash\n#SBATCH --mem=4G\necho hi\n', 'borah').warnings.find((x) => x.id === 'time-missing');
    expect(w?.message).toContain('12 hours');
  });

  it('runs the form checks too', () => {
    expect(ids('#!/bin/bash\n#SBATCH -p bsudfq\n#SBATCH --gres=gpu:1\n#SBATCH -t 1:00:00\nnvidia-smi\n')).toContain('gpu-on-cpu-partition');
  });

  it('maps NERSC QOS and constraint back to a preset choice', () => {
    const r = explainScript('#!/bin/bash\n#SBATCH -q debug\n#SBATCH -C gpu\n#SBATCH -t 45\nsrun ./a.out\n', 'nersc');
    expect(r.form.partition).toBe('gpu-debug');
    expect(r.warnings.map((w) => w.id)).toContain('time-over-limit');
  });

  it('spots PBS and LSF scripts', () => {
    expect(explainScript('#!/bin/bash\n#PBS -N x\necho hi\n', 'generic').scheduler).toBe('pbs');
    expect(explainScript('#!/bin/bash\n#BSUB -J x\necho hi\n', 'generic').scheduler).toBe('lsf');
  });

  it('every directive explanation reads cleanly', () => {
    for (const [name, fn] of Object.entries(DIRECTIVES)) {
      expect(fn('4'), name).not.toMatch(/[\u2014;]|undefined/);
    }
  });
});

describe('loading a script into the form', () => {
  const load = (script: string, preset = 'borah') => {
    const form = explainScript(script, preset).form;
    return { form, script: generateScript(form) };
  };

  it('keeps quoted values that follow an equals sign', () => {
    expect(parseOptions(' --output="my log.txt" --job-name=\'a b\'').map((o) => [o.name, o.value])).toEqual([
      ['output', 'my log.txt'],
      ['job-name', 'a b'],
    ]);
    const { form, script } = load('#!/bin/bash\n#SBATCH --output="my log.txt"\npython run.py\n');
    expect(form.output).toBe('my log.txt');
    expect(script).toContain('#SBATCH --output="my log.txt"');
  });

  it('keeps options the form has no field for', () => {
    const { form, script } = load(
      '#!/bin/bash\n#SBATCH --time=1:00:00\n#SBATCH --dependency=afterok:123\n#SBATCH -D /scratch/job\n#SBATCH --requeue\n#SBATCH --mail-type=END,TIME_LIMIT_80\npython run.py\n',
    );
    expect(form.extraDirectives.split('\n')).toEqual([
      '--dependency=afterok:123',
      '--chdir=/scratch/job',
      '--requeue',
      '--mail-type=END,TIME_LIMIT_80',
    ]);
    expect(script).toContain('#SBATCH --dependency=afterok:123\n');
    expect(script).toContain('#SBATCH --chdir=/scratch/job\n');
    expect(script).toContain('#SBATCH --requeue\n');
    expect(script).toContain('#SBATCH --mail-type=END,TIME_LIMIT_80\n');
    expect(script.match(/--mail-type/g)).toHaveLength(1);
  });

  it('keeps a QOS the preset does not know', () => {
    const { form, script } = load('#!/bin/bash\n#SBATCH -p short\n#SBATCH --qos=special\nhostname\n');
    expect(form.partition).toBe('short');
    expect(script).toContain('#SBATCH --partition=short\n');
    expect(script).toContain('#SBATCH --qos=special\n');
  });

  it('keeps module purge before module load', () => {
    const { form, script } = load('#!/bin/bash\n#SBATCH -t 10\nmodule purge\nmodule load python\npython run.py\n');
    expect(form.modules).toBe('');
    const body = script.slice(script.indexOf('module purge'));
    expect(body.startsWith('module purge\nmodule load python\npython run.py')).toBe(true);
  });

  it('keeps a module load that comes after other commands', () => {
    const { script } = load('#!/bin/bash\n#SBATCH -t 10\ncd data\nmodule load python\npython run.py\n');
    expect(script).toContain('cd data\nmodule load python\npython run.py');
  });

  it('still moves modules into the form when the order stays the same', () => {
    const { form } = load('#!/bin/bash\n#SBATCH -t 10\nmodule load gcc python\nconda activate ml\npython run.py\n');
    expect(form.modules).toBe('gcc\npython');
    expect(form.condaEnv).toBe('ml');
    expect(form.command).toBe('python run.py');
  });
});


describe('AWS scripts', () => {
  it('reads an instance type back from --constraint on AWS presets only', () => {
    const script = '#!/bin/bash\n#SBATCH -p compute\n#SBATCH -C c6i.large\n#SBATCH -t 10\nhostname\n';
    expect(explainScript(script, 'aws-parallelcluster').form.instanceType).toBe('c6i.large');
    expect(explainScript(script, 'borah').form.extraDirectives).toBe('--constraint=c6i.large');
    expect(explainScript(script.replace('c6i.large', 'static'), 'aws-parallelcluster').form.extraDirectives).toBe('--constraint=static');
  });
  it('leaves a hand-written S3 step in the command', () => {
    const { form } = explainScript('#!/bin/bash\n#SBATCH -t 10\naws s3 cp s3://b/x.csv data/\npython a.py\naws s3 cp out.txt s3://b/out/\n', 'aws-pcs');
    expect(form.s3Enabled).toBe(false);
    expect(form.command).toBe('aws s3 cp s3://b/x.csv data/\npython a.py\naws s3 cp out.txt s3://b/out/');
  });
  it('explains the S3 lines', () => {
    const { lines } = explainScript(generateScript(CASES['pcluster-s3']), 'aws-parallelcluster');
    const text = lines.map((l) => `${l.text} => ${l.explain}`).join('\n');
    expect(text).toMatch(/aws s3 sync "s3:\/\/my-lab-data\/inputs\/" "inputs\/" \|\| .* => Copies the S3 folder .* If the copy fails/);
    expect(text).toContain('status=$? => Saves the exit code');
  });
});

describe('cloud storage lines read back into the form', () => {
  const cases: Partial<JobForm>[] = [
    { cluster: 'azure-cyclecloud', s3Input: 'https://mylab.blob.core.windows.net/data/in/', s3Output: '' },
    { cluster: 'azure-cyclecloud', s3Input: '', s3Output: 'https://mylab.blob.core.windows.net/data/out/', arrayEnabled: true },
    { cluster: 'google-cloud', s3Input: 'gs://bucket/one.csv', s3Output: 'gs://bucket/out/' },
    { cluster: 'borah', s3Input: 'gs://bucket/in/', s3Output: 's3://other/out/' },
  ];
  for (const c of cases) {
    it(`${c.cluster} ${c.s3Input || c.s3Output}`, () => {
      const form: JobForm = { ...defaultForm(c.cluster), ...c, s3Enabled: true, command: 'python run.py "$RESULTS_DIR"' };
      const back = explainScript(generateScript(form), form.cluster).form;
      expect(back.s3Enabled).toBe(true);
      expect(back.s3Input).toBe(form.s3Input);
      expect(back.s3Output).toBe(form.s3Output);
      expect(back.command).toBe(form.command);
    });
  }
});

describe('partitions that differ only by QOS', () => {
  const script = (qos: string) =>
    `#!/bin/bash\n#SBATCH --account=abc123\n#SBATCH --partition=batch\n${qos}#SBATCH --nodes=100\n#SBATCH --time=04:00:00\nsrun ./a\n`;

  it('reads Frontier batch with the debug QOS as debug', () => {
    const r = explainScript(script('#SBATCH --qos=debug\n'), 'frontier');
    expect(r.form.partition).toBe('debug');
    expect(r.form.extraDirectives).toBe('');
    expect(r.warnings.map((w) => w.id)).toContain('time-over-limit');
  });

  it('reads plain batch as batch', () => {
    expect(explainScript(script(''), 'frontier').form.partition).toBe('batch');
  });

  it('keeps a QOS the preset does not know as an extra option', () => {
    const r = explainScript(script('#SBATCH --qos=special\n'), 'frontier');
    expect(r.form.partition).toBe('batch');
    expect(r.form.extraDirectives).toContain('qos=special');
  });
});
