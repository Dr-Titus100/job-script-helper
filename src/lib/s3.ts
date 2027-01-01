import type { JobForm } from './types';

/**
 * Lines that copy data from Amazon S3 before the command and results back
 * after it. They use Slurm variables. PBS and LSF scripts swap those for
 * their own, like they do for the command.
 */

export interface S3Line {
  text: string;
  key: string;
}

/** The S3 folder for results, without a trailing slash. */
export function s3Base(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** The local folder the program writes results to. */
export function s3ResultsDir(form: JobForm): string {
  return form.s3Results.trim().replace(/\/+$/, '') || 'results';
}

/** The local name a downloaded S3 folder gets: its last part. */
export function s3LocalName(url: string): string {
  const parts = s3Base(url).replace(/^s3:\/\//, '').split('/');
  return parts.length > 1 ? parts[parts.length - 1] : parts[0];
}

/** Where this job's results go, so runs never share a folder. */
export function s3Destination(form: JobForm): string {
  const job = form.arrayEnabled ? 'job-$SLURM_ARRAY_JOB_ID/task-$SLURM_ARRAY_TASK_ID' : 'job-$SLURM_JOB_ID';
  return `${s3Base(form.s3Output)}/${job}/`;
}

/** Lines that run before the command. */
export function s3Before(form: JobForm): S3Line[] {
  if (!form.s3Enabled) return [];
  const out: S3Line[] = [];
  const input = form.s3Input.trim();
  if (input) {
    if (input.endsWith('/')) out.push({ text: `aws s3 sync "${input}" "${s3LocalName(input)}/"`, key: 's3-in-dir' });
    else out.push({ text: `aws s3 cp "${input}" .`, key: 's3-in-file' });
  }
  if (form.s3Output.trim()) out.push({ text: `mkdir -p "${s3ResultsDir(form)}"`, key: 's3-mkdir' });
  return out;
}

/** Lines that run after the command. */
export function s3After(form: JobForm): S3Line[] {
  if (!form.s3Enabled || !form.s3Output.trim()) return [];
  return [
    { text: 'status=$?', key: 's3-status' },
    { text: `aws s3 sync "${s3ResultsDir(form)}/" "${s3Destination(form)}"`, key: 's3-out' },
    { text: 'exit $status', key: 's3-exit' },
  ];
}
