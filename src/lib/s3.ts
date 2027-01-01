import type { JobForm } from './types';

/**
 * Lines that copy data from cloud storage before the command and results
 * back after it. The address picks the tool: s3:// uses the AWS CLI, gs://
 * uses gcloud and an Azure blob address uses azcopy. The lines use Slurm
 * variables. PBS and LSF scripts swap those for their own, like they do for
 * the command.
 */

export type StorageKind = 's3' | 'gcs' | 'azure';

/** Which storage an address points at, or null when it is none of them. */
export function storageKind(url: string): StorageKind | null {
  const u = url.trim();
  if (/^s3:\/\/[a-z0-9][a-z0-9.-]+[a-z0-9]/.test(u)) return 's3';
  if (/^gs:\/\/[a-z0-9][a-z0-9._-]+[a-z0-9]/.test(u)) return 'gcs';
  if (/^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net\/[a-z0-9$][a-z0-9-]*/.test(u)) return 'azure';
  return null;
}

export const STORAGE_NAME: Record<StorageKind, string> = {
  s3: 'Amazon S3',
  gcs: 'Google Cloud Storage',
  azure: 'Azure Blob Storage',
};

/** Short names used in the error message a failed copy prints. */
const SHORT_NAME: Record<StorageKind, string> = { s3: 'S3', gcs: 'Cloud Storage', azure: 'Azure' };

/** The kind for an address, with S3 for one the checks already flag as unknown. */
const kindOf = (url: string): StorageKind => storageKind(url) ?? 's3';

/** True when either address is in Azure, so azcopy needs to know how to sign in. */
export function usesAzure(form: JobForm): boolean {
  return form.s3Enabled && [form.s3Input, form.s3Output].some((u) => u.trim() && storageKind(u) === 'azure');
}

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

/** The storage folder for results, without a trailing slash. */
export function s3Base(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** The local folder the program writes results to, as typed. */
export function s3ResultsDir(form: JobForm): string {
  return form.s3Results.trim().replace(/\/+$/, '') || 'results';
}

/** The local name a downloaded folder gets: its last part. */
export function s3LocalName(url: string): string {
  const parts = s3Base(url).replace(/^[a-z0-9]+:\/\//, '').split('/');
  return parts[parts.length - 1];
}

/** The part after the results prefix, so every job, and every array task, gets its own folder. */
export function s3JobSuffix(form: JobForm): string {
  return form.arrayEnabled ? '/job-$SLURM_ARRAY_JOB_ID/task-$SLURM_ARRAY_TASK_ID/' : '/job-$SLURM_JOB_ID/';
}

/** Lines that run before the command. */
export function s3Before(form: JobForm): S3Line[] {
  if (!form.s3Enabled) return [];
  const out: S3Line[] = [];
  if (usesAzure(form)) out.push({ text: 'export AZCOPY_AUTO_LOGIN_TYPE=MSI', key: 's3-azure-login' });
  const input = form.s3Input.trim();
  if (input) {
    const kind = kindOf(input);
    const stop = `|| { echo "Could not copy the input from ${SHORT_NAME[kind]}" >&2; exit 1; }`;
    const src = shellQuote(input);
    if (input.endsWith('/')) {
      const local = s3LocalName(input);
      const dest = shellQuote(`${local}/`);
      if (kind === 's3') {
        out.push({ text: `aws s3 sync ${src} ${dest} ${stop}`, key: 's3-in-dir' });
      } else {
        out.push({ text: `mkdir -p ${shellQuote(local)}`, key: 's3-in-mkdir' });
        out.push({
          text: kind === 'gcs' ? `gcloud storage rsync --recursive ${src} ${dest} ${stop}` : `azcopy copy ${shellQuote(`${input}*`)} ${dest} --recursive ${stop}`,
          key: 's3-in-dir',
        });
      }
    } else {
      const tool = { s3: 'aws s3 cp', gcs: 'gcloud storage cp', azure: 'azcopy copy' }[kind];
      out.push({ text: `${tool} ${src} . ${stop}`, key: 's3-in-file' });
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
  const dest = withSuffix(s3Base(form.s3Output), s3JobSuffix(form));
  const upload = {
    s3: `aws s3 sync "$RESULTS_DIR/" ${dest}`,
    gcs: `gcloud storage rsync --recursive "$RESULTS_DIR/" ${dest}`,
    azure: `azcopy copy "$RESULTS_DIR/*" ${dest} --recursive`,
  }[kindOf(form.s3Output)];
  return [
    { text: 'status=$?', key: 's3-status' },
    { text: `${upload} || status=$?`, key: 's3-out' },
    { text: 'exit $status', key: 's3-exit' },
  ];
}
