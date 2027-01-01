import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { scopeCss } from './scripts/scope-css.mjs';

// The embed build: one JS file and one CSS file that another site loads into a box on its own page.
// See src/embed.ts for how a host page uses them.
const scope: Plugin = {
  name: 'scope-css',
  // Runs on the written file, because the library build adds its CSS after the other bundle hooks.
  writeBundle(options, bundle) {
    for (const name of Object.keys(bundle).filter((n) => n.endsWith('.css'))) {
      const path = join(options.dir!, name);
      writeFileSync(path, scopeCss(readFileSync(path, 'utf8')));
    }
  },
};

export default defineConfig({
  publicDir: false,
  plugins: [scope],
  build: {
    outDir: 'dist-embed',
    emptyOutDir: true,
    cssMinify: false,
    minify: true,
    lib: {
      entry: 'src/embed.ts',
      formats: ['es'],
      fileName: () => 'job-script-helper.js',
      cssFileName: 'job-script-helper',
    },
  },
});
