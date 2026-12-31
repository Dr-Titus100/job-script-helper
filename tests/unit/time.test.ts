import { describe, expect, it } from 'vitest';
import { describeMinutes, formatSlurmTime, parseSlurmTime, toMinutes } from '../../src/lib/time';

describe('time', () => {
  it('formats under a day as HH:MM:SS', () => {
    expect(formatSlurmTime(5)).toBe('00:05:00');
    expect(formatSlurmTime(12 * 60 + 50)).toBe('12:50:00');
  });

  it('formats a day or more as D-HH:MM:SS', () => {
    expect(formatSlurmTime(toMinutes(1, 20, 0))).toBe('1-20:00:00');
    expect(formatSlurmTime(toMinutes(0, 25, 0))).toBe('1-01:00:00');
  });

  it('parses the forms presets use', () => {
    expect(parseSlurmTime('28-00:00:00')).toBe(28 * 1440);
    expect(parseSlurmTime('7-12')).toBe(7 * 1440 + 12 * 60);
    expect(parseSlurmTime('12:00:00')).toBe(720);
    expect(parseSlurmTime('30:00')).toBe(30);
    expect(parseSlurmTime('soon')).toBeNull();
  });

  it('describes minutes in words', () => {
    expect(describeMinutes(1441)).toBe('1 day 1 minute');
    expect(describeMinutes(120)).toBe('2 hours');
    expect(describeMinutes(0)).toBe('0 minutes');
  });
});
