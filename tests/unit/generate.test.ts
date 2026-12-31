import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatMem, generateLines, generateScript, splitModules, wrapComment } from '../../src/lib/generate';
import { defaultForm } from '../../src/lib/presets';
import { CASES } from './cases';

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}.sh`, import.meta.url), 'utf8');

describe('generateScript matches the reference scripts', () => {
  for (const [name, form] of Object.entries(CASES)) {
    it(name, () => {
      expect(generateScript(form)).toBe(fixture(name));
    });
  }
});

describe('generateLines', () => {
  it('explains every #SBATCH line', () => {
    for (const form of Object.values(CASES)) {
      for (const line of generateLines(form).filter((l) => l.kind === 'directive')) {
        expect(line.explain, line.text).toBeTruthy();
      }
    }
  });

  it('keeps the shebang first and every #SBATCH line before the first command', () => {
    for (const form of Object.values(CASES)) {
      for (const commentLines of [false, true]) {
        const lines = generateLines({ ...form, commentLines });
        expect(lines[0].text).toBe('#!/bin/bash');
        const firstCommand = lines.findIndex((l) => l.kind === 'command');
        const lastDirective = lines.map((l) => l.kind).lastIndexOf('directive');
        expect(lastDirective).toBeLessThan(firstCommand);
      }
    }
  });

  it('adds explanations as comments when asked', () => {
    const script = generateScript({ ...defaultForm('borah'), commentLines: true });
    expect(script.split('\n')[0]).toBe('#!/bin/bash');
    expect(script).toContain('# Sends the job to the "bsudfq" partition');
    expect(script.split('\n').every((l) => l.length <= 80)).toBe(true);
  });

  it('leaves memory out when it is zero', () => {
    expect(generateScript({ ...defaultForm('borah'), memGB: 0 })).not.toMatch(/--mem/);
  });

  it('uses the array file name pattern by default for arrays', () => {
    expect(generateScript({ ...defaultForm('borah'), arrayEnabled: true })).toContain('--output=slurm-%A_%a.out');
  });
});

describe('helpers', () => {
  it('formats memory', () => {
    expect(formatMem(16)).toBe('16G');
    expect(formatMem(0.5)).toBe('512M');
    expect(formatMem(1.5)).toBe('1536M');
  });

  it('splits modules on lines, spaces and commas', () => {
    expect(splitModules('a/1\nb/2, c  d\n')).toEqual(['a/1', 'b/2', 'c', 'd']);
  });

  it('wraps comments', () => {
    const lines = wrapComment('word '.repeat(40), 30);
    expect(lines.every((l) => l.startsWith('# ') && l.length <= 30)).toBe(true);
  });
});
