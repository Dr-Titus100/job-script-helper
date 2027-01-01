import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The embed build on a made-up host site. Run `npm run build` first, which writes dist-embed/.
const HOST = 'https://host.test';
const page = (view: string, extra = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="stylesheet" href="/jsh.css" />
<style>.jsh { --card: rgb(1, 2, 3); }</style></head>
<body><p id="host-text">Host page text with <code id="host-code">code</code>.</p>
<label><input type="checkbox" name="commentLines" id="host-box" /> A host checkbox with the same name as one of the app's</label>
<div data-job-script-helper data-view="${view}" ${extra}></div>
<script type="module" src="/jsh.js"></script></body></html>`;

async function host(p: Page): Promise<string[]> {
  const errors: string[] = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.route(`${HOST}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/jsh.js') return route.fulfill({ contentType: 'text/javascript', body: readFileSync('dist-embed/job-script-helper.js') });
    if (path === '/jsh.css') return route.fulfill({ contentType: 'text/css', body: readFileSync('dist-embed/job-script-helper.css') });
    if (path === '/write/') return route.fulfill({ contentType: 'text/html', body: page('write') });
    if (path === '/explain/') return route.fulfill({ contentType: 'text/html', body: page('explain', 'data-write-url="/write/"') });
    return route.fulfill({ status: 404, body: 'not found' });
  });
  return errors;
}

test('the Write view opens with no tabs and a working script', async ({ page: p }) => {
  const errors = await host(p);
  await p.goto(`${HOST}/write/`);
  await expect(p.locator('#script .line').first()).toHaveText(/#!\/bin\/bash/);
  await expect(p.locator('#view-write')).toBeVisible();
  await expect(p.locator('#view-explain')).toBeHidden();
  await expect(p.locator('.tabs')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the Explain view sends a pasted script to the Write page', async ({ page: p }) => {
  const errors = await host(p);
  await p.goto(`${HOST}/explain/`);
  await expect(p.locator('#view-explain')).toBeVisible();
  await expect(p.locator('#view-write')).toBeHidden();
  await expect(p.locator('.tabs')).toBeHidden();
  await p.click('#explain-example');
  await expect(p.locator('#explain-lines li').first()).toBeVisible();
  await p.click('#explain-edit');
  await p.waitForURL(/\/write\/#s=/);
  await expect(p.locator('#view-write')).toBeVisible();
  await expect(p.locator('#script')).toContainText('#SBATCH --job-name=analysis');
  await expect(p.locator('#script')).toContainText('#SBATCH --partition=bsudfq');
  expect(errors).toEqual([]);
});

test('the app styles stay inside its box', async ({ page: p }) => {
  await host(p);
  await p.goto(`${HOST}/write/`);
  await expect(p.locator('#script .line').first()).toBeVisible();
  const outside = await p.evaluate(() => {
    const body = getComputedStyle(document.body);
    const code = getComputedStyle(document.getElementById('host-code')!);
    return { margin: body.margin, background: body.backgroundColor, code: code.fontFamily };
  });
  expect(outside).toEqual({ margin: '8px', background: 'rgba(0, 0, 0, 0)', code: 'monospace' });
  const inside = await p.locator('.jsh').evaluate((el) => getComputedStyle(el).getPropertyValue('--ink').trim());
  expect(inside).toMatch(/^#/);
});

test('a host rule on .jsh sets the app colours', async ({ page: p }) => {
  await host(p);
  await p.goto(`${HOST}/write/`);
  await expect(p.locator('#script .line').first()).toBeVisible();
  const card = await p.locator('.jsh').evaluate((el) => getComputedStyle(el).getPropertyValue('--card').trim());
  expect(card).toBe('rgb(1, 2, 3)');
});

test('the app reads its own checkboxes, not ones on the host page', async ({ page: p }) => {
  await host(p);
  await p.goto(`${HOST}/write/`);
  await expect(p.locator('#script .line').first()).toBeVisible();
  await p.locator('.jsh #cluster').selectOption('borah');
  await p.locator('.jsh [name=commentLines]').check();
  await expect(p.locator('#script')).toContainText('# Sends the job to the "bsudfq" partition');
  await expect(p.locator('#host-box')).not.toBeChecked();
});
