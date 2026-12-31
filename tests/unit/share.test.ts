import { describe, expect, it } from 'vitest';
import { decodeForm, encodeForm } from '../../src/lib/share';
import { defaultForm } from '../../src/lib/presets';
import { CASES } from './cases';

describe('share links', () => {
  it('round-trips every case', () => {
    for (const form of Object.values(CASES)) {
      expect(decodeForm(encodeForm(form))).toEqual(form);
    }
  });

  it('keeps short links for small changes', () => {
    expect(encodeForm(defaultForm('borah')).length).toBeLessThan(40);
  });

  it('keeps non-ASCII text', () => {
    const form = { ...defaultForm('borah'), jobName: 'análisis' };
    expect(decodeForm(encodeForm(form))?.jobName).toBe('análisis');
  });

  it('ignores damaged links and wrong types', () => {
    expect(decodeForm('#s=@@@')).toBeNull();
    expect(decodeForm('#nothing')).toBeNull();
    const bad = btoa(JSON.stringify({ cluster: 'borah', nodes: 'two', memMode: 'lots', mailTypes: ['END', 'NEVER'] }));
    const form = decodeForm(`#s=${bad.replace(/=+$/, '')}`);
    expect(form?.nodes).toBe(1);
    expect(form?.memMode).toBe('per-node');
    expect(form?.mailTypes).toEqual(['END']);
  });

  it('falls back to a known preset', () => {
    const raw = btoa(JSON.stringify({ cluster: 'nowhere' })).replace(/=+$/, '');
    expect(decodeForm(`#s=${raw}`)?.cluster).toBe('generic');
  });
});
