import { describe, expect, it } from 'vitest';
import { DIRECTIVES, explainScript, parseMemMB, parseOptions, parseTimeValue } from '../../src/lib/parse';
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
