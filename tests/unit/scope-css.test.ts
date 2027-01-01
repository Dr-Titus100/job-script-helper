import { describe, expect, it } from 'vitest';
import { scopeCss } from '../../scripts/scope-css.mjs';

describe('scopeCss', () => {
  const out = scopeCss(':root {\n  --ink: #000;\n}\n\nbody {\n  margin: 0;\n}\n\n.btn {\n  color: red;\n}\n/*$vite$:1*/\n');

  it('puts every rule inside the app box', () => {
    expect(out.startsWith('@scope (.jsh) {\n')).toBe(true);
    expect(out.trimEnd().endsWith('}')).toBe(true);
    expect(out).toContain('.btn {\n  color: red;\n}');
  });

  it('moves the page rules onto the box itself', () => {
    expect(out).not.toMatch(/:root|(^|\n)body\s*\{/);
    expect(out).toContain(':where(:scope) {\n  --ink: #000;\n}');
    expect(out).toContain(':where(:scope) {\n  margin: 0;\n}');
  });

  it('drops the build marker and lets the host set the width', () => {
    expect(out).not.toContain('$vite$');
    expect(out).toContain('.wrap {\n  max-width: none;\n  padding: 0;\n}');
  });
});
