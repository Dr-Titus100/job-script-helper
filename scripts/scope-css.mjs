// Turns the page's stylesheet into one that only styles the app's own box, for the embed build.
//
// The whole sheet goes inside `@scope (.jsh)`, so no rule can reach the rest of the host page. The rules
// the standalone page writes for :root and body (colours, fonts, the page background) apply to the box
// itself. A host page can set the same colour variables on its own .jsh rule to match its theme.
// The header, footer and page width rules stay in, but match nothing in the embed.
export function scopeCss(css) {
  const body = css
    .replace(/\/\*\$vite\$:\d+\*\/\n?/g, '')
    .trimEnd()
    .replace(/:root\b/g, ':scope')
    .replace(/(^|\n)body\s*\{/g, '$1:scope {');
  return `@scope (.jsh) {\n${body}\n\n/* The host page sets the width and the outer spacing. */\n.wrap {\n  max-width: none;\n  padding: 0;\n}\n}\n`;
}
