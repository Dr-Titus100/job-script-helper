// Checks the visible text of the built page and the preset notes for
// em dashes and semicolons, which the house style does not allow.
// Run after `npm run build`.
import { readFileSync, readdirSync } from 'node:fs';

const BANNED = [
  { re: /\u2014/, name: 'em dash' },
  { re: /;/, name: 'semicolon' },
];

const problems = [];
const check = (where, text) => {
  for (const { re, name } of BANNED) {
    if (re.test(text)) problems.push(`${where}: ${name} in "${text.trim().slice(0, 120)}"`);
  }
};

// Visible text of the built page and of the app markup it draws. Scripts, styles and attributes are left out.
const html = (readFileSync('dist/index.html', 'utf8') + readFileSync('src/app.html', 'utf8'))
  .replace(/<script[\s\S]*?<\/script>/g, '')
  .replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<(pre|code)[\s\S]*?<\/\1>/g, '');
for (const chunk of html.split(/<[^>]+>/)) {
  const text = chunk.replace(/&[a-z]+;|&#\d+;/g, ' ').trim();
  if (text) check('the page', text);
}
const meta = /<meta name="description"\s+content="([^"]*)"/.exec(html);
if (meta) check('meta description', meta[1]);

// Notes in every preset.
for (const file of readdirSync('src/presets')) {
  const preset = JSON.parse(readFileSync(`src/presets/${file}`, 'utf8'));
  check(`${file} notes`, preset.notes ?? '');
  for (const p of preset.partitions) check(`${file} ${p.name}`, p.notes ?? '');
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('Copy check passed.');
