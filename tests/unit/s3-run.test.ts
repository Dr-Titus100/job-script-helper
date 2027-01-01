import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateScript } from '../../src/lib/generate';
import { defaultForm } from '../../src/lib/presets';
import type { JobForm } from '../../src/lib/types';

/**
 * Runs generated scripts with bash, with a fake aws command that logs its
 * arguments and can be told to fail. Nothing reaches AWS.
 */
function run(form: JobForm, opts: { failOn?: 'cp' | 'sync-in' | 'sync-out'; taskId?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 's3-run-'));
  const bin = join(dir, 'bin');
  execFileSync('mkdir', ['-p', bin]);
  writeFileSync(
    join(bin, 'aws'),
    `#!/bin/bash
printf '%s\\n' "$*" >> "${dir}/aws.log"
case "$2 $3" in
  "cp s3:"*) [ "${opts.failOn}" = cp ] && exit 17 ;;
  "sync s3:"*) [ "${opts.failOn}" = sync-in ] && exit 17 ;;
  sync*) [ "${opts.failOn}" = sync-out ] && exit 18 ;;
esac
exit 0
`,
  );
  chmodSync(join(bin, 'aws'), 0o755);
  const script = join(dir, 'job.sh');
  writeFileSync(script, generateScript(form));
  let code = 0;
  try {
    execFileSync('bash', [script], {
      cwd: dir,
      env: { PATH: `${bin}:/usr/bin:/bin`, SLURM_JOB_ID: '42', SLURM_ARRAY_JOB_ID: '40', SLURM_ARRAY_TASK_ID: opts.taskId ?? '3', SLURM_CPUS_PER_TASK: '1' },
      stdio: 'pipe',
    });
  } catch (e) {
    code = (e as { status: number }).status;
  }
  const log = existsSync(join(dir, 'aws.log')) ? readFileSync(join(dir, 'aws.log'), 'utf8') : '';
  return { dir, code, log, ran: existsSync(join(dir, 'ran')) };
}

const base: JobForm = {
  ...defaultForm('aws-parallelcluster'),
  s3Enabled: true,
  s3Input: 's3://bucket/in/',
  s3Output: 's3://bucket/out/',
  command: 'touch ran\necho done > "$RESULTS_DIR/result.txt"',
};

describe('generated S3 steps, run with bash', () => {
  it('copies in, runs the command and uploads', () => {
    const r = run(base);
    expect(r.code).toBe(0);
    expect(r.ran).toBe(true);
    expect(r.log).toBe('s3 sync s3://bucket/in/ in/\ns3 sync results/ s3://bucket/out/job-42/\n');
    expect(existsSync(join(r.dir, 'results/result.txt'))).toBe(true);
  });

  it('stops before the command when the download fails', () => {
    for (const [form, failOn] of [[base, 'sync-in'], [{ ...base, s3Input: 's3://bucket/x.csv' }, 'cp']] as const) {
      const r = run(form, { failOn });
      expect(r.code).toBe(1);
      expect(r.ran).toBe(false);
    }
  });

  it('reports a failure when the upload fails', () => {
    expect(run(base, { failOn: 'sync-out' }).code).toBe(18);
  });

  it('keeps the command exit code after a good upload', () => {
    expect(run({ ...base, command: 'touch ran\nfalse' }).code).toBe(1);
  });

  it('gives every array task its own local and S3 folder', () => {
    const form = { ...base, arrayEnabled: true, arraySpec: '1-2' };
    const r = run(form, { taskId: '2' });
    expect(r.log).toContain('s3 sync results/task-2/ s3://bucket/out/job-40/task-2/\n');
    expect(existsSync(join(r.dir, 'results/task-2/result.txt'))).toBe(true);
  });

  it('uses odd characters in paths as typed and never runs them', () => {
    const r = run({ ...base, s3Input: 's3://bucket/$HOME/`touch pwned`/', s3Output: "s3://bucket/o'ut/$(touch pwned2)", s3Results: 'res $X' });
    expect(r.code).toBe(0);
    expect(existsSync(join(r.dir, 'pwned'))).toBe(false);
    expect(existsSync(join(r.dir, 'pwned2'))).toBe(false);
    expect(r.log).toContain('s3 sync s3://bucket/$HOME/`touch pwned`/ `touch pwned`/\n');
    expect(r.log).toContain("s3 sync res $X/ s3://bucket/o'ut/$(touch pwned2)/job-42/\n");
  });
});
