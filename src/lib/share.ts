import type { JobForm, MailType } from './types';
import { defaultForm } from './presets';

const MAIL_TYPES: MailType[] = ['BEGIN', 'END', 'FAIL'];

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Settings as a URL hash, holding only the fields that differ from the
 * defaults. Nothing is stored on a server: the link carries everything.
 */
export function encodeForm(form: JobForm): string {
  const base = defaultForm(form.cluster);
  const diff: Record<string, unknown> = { cluster: form.cluster };
  for (const key of Object.keys(form) as (keyof JobForm)[]) {
    if (JSON.stringify(form[key]) !== JSON.stringify(base[key])) diff[key] = form[key];
  }
  return `#s=${toBase64Url(JSON.stringify(diff))}`;
}

/**
 * Reads settings from a URL hash. Unknown keys and values of the wrong type
 * are dropped, so a damaged link falls back to the defaults.
 */
export function decodeForm(hash: string): JobForm | null {
  const match = /[#&]s=([A-Za-z0-9_-]+)/.exec(hash);
  if (!match) return null;
  let data: unknown;
  try {
    data = JSON.parse(fromBase64Url(match[1]));
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const form = defaultForm(typeof raw.cluster === 'string' ? raw.cluster : undefined);
  const target = form as unknown as Record<string, unknown>;
  for (const key of Object.keys(form)) {
    if (!(key in raw)) continue;
    const value = raw[key];
    const current = target[key];
    if (key === 'mailTypes') {
      if (Array.isArray(value)) form.mailTypes = MAIL_TYPES.filter((t) => value.includes(t));
    } else if (key === 'format') {
      if (value === 'slurm' || value === 'pbs' || value === 'lsf') form.format = value;
    } else if (key === 'memMode') {
      if (value === 'per-node' || value === 'per-cpu') form.memMode = value;
    } else if (key === 'cluster') {
      // Already applied through defaultForm, which falls back to a known preset.
    } else if (typeof value === typeof current && (typeof value !== 'number' || Number.isFinite(value))) {
      target[key] = value;
    }
  }
  return form;
}
