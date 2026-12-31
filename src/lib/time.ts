const pad = (n: number): string => String(n).padStart(2, '0');

/** Total minutes in a days, hours and minutes choice. Negative or missing parts count as zero. */
export function toMinutes(days: number, hours: number, minutes: number): number {
  const d = Math.max(0, Math.floor(days || 0));
  const h = Math.max(0, Math.floor(hours || 0));
  const m = Math.max(0, Math.floor(minutes || 0));
  return d * 24 * 60 + h * 60 + m;
}

/**
 * Slurm time string for a number of minutes: HH:MM:SS under a day,
 * D-HH:MM:SS from one day up.
 */
export function formatSlurmTime(totalMinutes: number): string {
  const total = Math.max(0, Math.floor(totalMinutes));
  const days = Math.floor(total / (24 * 60));
  const hours = Math.floor((total % (24 * 60)) / 60);
  const minutes = total % 60;
  const hms = `${pad(hours)}:${pad(minutes)}:00`;
  return days > 0 ? `${days}-${hms}` : hms;
}

/**
 * Minutes in a Slurm time string. Accepts the forms presets use:
 * D-HH:MM:SS, D-HH:MM, D-HH, HH:MM:SS and MM:SS. Returns null when the
 * string is not one of these.
 */
export function parseSlurmTime(value: string): number | null {
  const text = value.trim();
  const withDays = /^(\d+)-(\d+)(?::(\d+))?(?::(\d+))?$/.exec(text);
  if (withDays) {
    const [, d, h, m = '0', s = '0'] = withDays;
    return Number(d) * 1440 + Number(h) * 60 + Number(m) + Math.ceil(Number(s) / 60);
  }
  const parts = text.split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.length === 3) return nums[0] * 60 + nums[1] + Math.ceil(nums[2] / 60);
  return nums[0] + Math.ceil(nums[1] / 60);
}

/** Plain words for a number of minutes, such as "2 days 4 hours". */
export function describeMinutes(totalMinutes: number): string {
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const part = (n: number, word: string) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);
  const out: string[] = [];
  if (days) out.push(part(days, 'day'));
  if (hours) out.push(part(hours, 'hour'));
  if (minutes || out.length === 0) out.push(part(minutes, 'minute'));
  return out.join(' ');
}
