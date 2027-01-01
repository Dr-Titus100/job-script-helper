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

/**
 * Quotes a typed value for bash. Plain values get double quotes, which read
 * well. A value with $, `, " or \ gets single quotes, so bash uses it as
 * typed and never expands or runs anything in it.
 */
export function shellQuote(value: string): string {
  if (!/[$`"\\]/.test(value)) return `"${value}"`;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A typed value followed by a generated part that bash must expand, such as /job-$SLURM_JOB_ID/. */
function withSuffix(value: string, suffix: string): string {
  const q = shellQuote(value);
  return q.startsWith('"') ? `${q.slice(0, -1)}${suffix}"` : `${q}"${suffix}"`;
}

/** The S3 folder for results, without a trailing slash. */
export function s3Base(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** The local folder the program writes results to, as typed. */
export function s3ResultsDir(form: JobForm): string {
  return form.s3Results.trim().replace(/\/+$/, '') || 'results';
}

/** The local name a downloaded S3 folder gets: its last part. */
export function s3LocalName(url: string): string {
  const parts = s3Base(url).replace(/^s3:\/\//, '').split('/');
  return parts[parts.length - 1];
}

/** The part after the results prefix, so every job, and every array task, gets its own S3 folder. */
export function s3JobSuffix(form: JobForm): string {
  return form.arrayEnabled ? '/job-$SLURM_ARRAY_JOB_ID/task-$SLURM_ARRAY_TASK_ID/' : '/job-$SLURM_JOB_ID/';
}

/** Lines that run before the command. */
export function s3Before(form: JobForm): S3Line[] {
  if (!form.s3Enabled) return [];
  const out: S3Line[] = [];
  const input = form.s3Input.trim();
  const stop = '|| { echo "Could not copy the input from S3" >&2; exit 1; }';
  if (input) {
    if (input.endsWith('/')) {
      out.push({ text: `aws s3 sync ${shellQuote(input)} ${shellQuote(`${s3LocalName(input)}/`)} ${stop}`, key: 's3-in-dir' });
    } else {
      out.push({ text: `aws s3 cp ${shellQuote(input)} . ${stop}`, key: 's3-in-file' });
    }
  }
  if (form.s3Output.trim()) {
    // Array tasks share the folder they start in, so each one gets its own results folder.
    const dir = form.arrayEnabled ? withSuffix(s3ResultsDir(form), '/task-$SLURM_ARRAY_TASK_ID') : shellQuote(s3ResultsDir(form));
    out.push({ text: `export RESULTS_DIR=${dir}`, key: 's3-results-dir' });
    out.push({ text: 'mkdir -p "$RESULTS_DIR"', key: 's3-mkdir' });
  }
  return out;
}

/** Lines that run after the command. */
export function s3After(form: JobForm): S3Line[] {
  if (!form.s3Enabled || !form.s3Output.trim()) return [];
  return [
    { text: 'status=$?', key: 's3-status' },
    { text: `aws s3 sync "$RESULTS_DIR/" ${withSuffix(s3Base(form.s3Output), s3JobSuffix(form))} || status=$?`, key: 's3-out' },
    { text: 'exit $status', key: 's3-exit' },
  ];
}
