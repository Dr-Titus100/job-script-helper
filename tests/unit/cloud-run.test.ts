import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateScript } from '../../src/lib/generate';
import { defaultForm } from '../../src/lib/presets';
import type { JobForm } from '../../src/lib/types';

/**
 * Runs generated scripts with bash, with fake gcloud and azcopy commands
 * that log their arguments and can be told to fail. Nothing leaves the
 * machine.
 */
function run(form: JobForm, failOn?: 'in' | 'out') {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-run-'));
  const bin = join(dir, 'bin');
  execFileSync('mkdir', ['-p', bin]);
  const fake = (name: string) => {
    writeFileSync(
      join(bin, name),
      `#!/bin/bash
printf '%s|%s\\n' "\${AZCOPY_AUTO_LOGIN_TYPE:-none}" "$*" >> "${dir}/tool.log"
case "$*" in
  *RESULTS_DIR*|*results/*) [ "${failOn}" = out ] && exit 18 ;;
  *) [ "${failOn}" = in ] && exit 17 ;;
esac
exit 0
`,
    );
    chmodSync(join(bin, name), 0o755);
  };
  fake('gcloud');
  fake('azcopy');
  const script = join(dir, 'job.sh');
  writeFileSync(script, generateScript(form));
  let code = 0;
  try {
    execFileSync('bash', [script], {
      cwd: dir,
      env: { PATH: `${bin}:/usr/bin:/bin`, SLURM_JOB_ID: '42', SLURM_ARRAY_JOB_ID: '40', SLURM_ARRAY_TASK_ID: '3', SLURM_CPUS_PER_TASK: '1' },
      stdio: 'pipe',
    });
  } catch (e) {
    code = (e as { status: number }).status;
  }
  const log = existsSync(join(dir, 'tool.log')) ? readFileSync(join(dir, 'tool.log'), 'utf8') : '';
  return { dir, code, log, ran: existsSync(join(dir, 'ran')) };
}

const command = 'touch ran\necho done > "$RESULTS_DIR/result.txt"';

describe('Google Cloud Storage steps, run with bash', () => {
  const gcs: JobForm = { ...defaultForm('google-cloud'), s3Enabled: true, s3Input: 'gs://bucket/in/', s3Output: 'gs://bucket/out/', command };

  it('copies in with gcloud, runs the command and uploads', () => {
    const r = run(gcs);
    expect(r.code).toBe(0);
    expect(r.ran).toBe(true);
    expect(r.log).toBe('none|storage rsync --recursive gs://bucket/in/ in/\nnone|storage rsync --recursive results/ gs://bucket/out/job-42/\n');
    expect(existsSync(join(r.dir, 'in'))).toBe(true);
  });

  it('copies a single file with gcloud storage cp', () => {
    expect(run({ ...gcs, s3Input: 'gs://bucket/x.csv' }).log).toContain('none|storage cp gs://bucket/x.csv .\n');
  });

  it('stops before the command when the download fails, and reports a failed upload', () => {
    const r = run(gcs, 'in');
    expect(r.code).toBe(1);
    expect(r.ran).toBe(false);
    expect(run(gcs, 'out').code).toBe(18);
  });
});

describe('Azure Blob Storage steps, run with bash', () => {
  const blob = 'https://mylab.blob.core.windows.net/data';
  const az: JobForm = { ...defaultForm('azure-cyclecloud'), s3Enabled: true, s3Input: `${blob}/in/`, s3Output: `${blob}/out/`, command };

  it('signs in with the managed identity and copies with azcopy', () => {
    const r = run(az);
    expect(r.code).toBe(0);
    expect(r.ran).toBe(true);
    expect(r.log).toBe(`MSI|copy ${blob}/in/* in/ --recursive\nMSI|copy results/* ${blob}/out/job-42/ --recursive\n`);
  });

  it('gives every array task its own folder', () => {
    const r = run({ ...az, arrayEnabled: true, arraySpec: '1-4' });
    expect(r.log).toContain(`copy results/task-3/* ${blob}/out/job-40/task-3/ --recursive`);
    expect(existsSync(join(r.dir, 'results/task-3/result.txt'))).toBe(true);
  });

  it('stops before the command when the download fails, and reports a failed upload', () => {
    const r = run(az, 'in');
    expect(r.code).toBe(1);
    expect(r.ran).toBe(false);
    expect(run(az, 'out').code).toBe(18);
  });
});
