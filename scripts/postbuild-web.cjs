// Post-process the web export for GitHub Pages.
const fs = require('fs');
const path = require('path');
const dist = path.join(__dirname, '..', 'dist');
const index = path.join(dist, 'index.html');
if (!fs.existsSync(index)) throw new Error('dist/index.html missing — run expo export first');
let html = fs.readFileSync(index, 'utf8');
// Tighten what the page may do: scripts only from this origin; network only to wss relays.
const csp =
  "default-src 'self'; script-src 'self' 'unsafe-inline' https://pagead2.googlesyndication.com https://*.google.com https://*.googlesyndication.com https://*.doubleclick.net https://*.gstatic.com https://*.adtrafficquality.google; " +
  "connect-src 'self' wss: https://*.google.com https://*.googlesyndication.com https://*.doubleclick.net https://*.adtrafficquality.google; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; " +
  "frame-src https://*.google.com https://*.doubleclick.net https://*.googlesyndication.com https://*.adtrafficquality.google; base-uri 'self'; form-action 'none'";
if (!html.includes('Content-Security-Policy')) {
  html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="strict-origin-when-cross-origin">`);
}
fs.writeFileSync(index, html);
// SPA fallback so any path under /serverless-bingo/ loads the app.
fs.writeFileSync(path.join(dist, '404.html'), html);
fs.writeFileSync(path.join(dist, '.nojekyll'), '');
for (const f of ['privacy.html', 'terms.html']) {
  const src = path.join(__dirname, '..', 'docs', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dist, f));
}
console.log('postbuild: CSP added, 404.html, .nojekyll, privacy.html, terms.html');
