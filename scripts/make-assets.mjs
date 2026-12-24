// Renders app icons, splash and Play Store graphics from HTML/SVG using headless Chrome.
// Usage: node scripts/make-assets.mjs  (needs playwright-core + Google Chrome installed)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BG = '#1B1446';
const COLS = ['#4D9DE0', '#E15554', '#8E7DFF', '#3BB273', '#F49D37'];

const ball = (cx, cy, r, color, letter, stroke = '#fff') => `
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="${stroke}" stroke-width="${r * 0.12}"/>
  <circle cx="${cx}" cy="${cy}" r="${r * 0.62}" fill="#fff"/>
  <text x="${cx}" y="${cy + r * 0.25}" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="${r * 0.72}" fill="${BG}" text-anchor="middle">${letter}</text>`;

// Main mark: a big "B" ball with a 3x3 mini card behind it.
const mark = (size, { bg = true, mono = false } = {}) => {
  const s = size;
  const card = [];
  const cw = s * 0.5, x0 = s * 0.18, y0 = s * 0.2, g = cw / 3;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      const on = (r + c) % 2 === 0;
      card.push(`<rect x="${x0 + c * g + g * 0.08}" y="${y0 + r * g + g * 0.08}" width="${g * 0.84}" height="${g * 0.84}" rx="${g * 0.18}" fill="${mono ? (on ? '#fff' : 'none') : on ? COLS[c + 1] : '#F1EEFF'}" ${mono && !on ? 'stroke="#fff" stroke-width="' + g * 0.06 + '"' : ''}/>`);
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
    ${bg ? `<rect width="${s}" height="${s}" fill="${BG}"/>` : ''}
    ${mono ? '' : `<rect x="${x0 - g * 0.12}" y="${y0 - g * 0.12}" width="${cw + g * 0.24}" height="${cw + g * 0.24}" rx="${g * 0.3}" fill="#fff"/>`}
    ${card.join('')}
    ${mono ? `<circle cx="${s * 0.66}" cy="${s * 0.64}" r="${s * 0.2}" fill="#fff"/><text x="${s * 0.66}" y="${s * 0.64 + s * 0.07}" font-family="Arial Black, Arial" font-weight="900" font-size="${s * 0.2}" fill="#000" text-anchor="middle">B</text>` : ball(s * 0.66, s * 0.64, s * 0.2, COLS[0], 'B')}
  </svg>`;
};

const feature = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="500" viewBox="0 0 1024 500">
  <rect width="1024" height="500" fill="${BG}"/>
  ${'BINGO'.split('').map((l, i) => ball(152 + i * 180, 190, 72, COLS[i], l)).join('')}
  <text x="512" y="360" font-family="Arial Black, Arial" font-weight="900" font-size="58" fill="#fff" text-anchor="middle">Serverless Bingo</text>
  <text x="512" y="420" font-family="Arial, sans-serif" font-size="30" fill="#C9C3F0" text-anchor="middle">Play with friends · no server · no sign-up · cheat-proof</text>
</svg>`;

const jobs = [
  { file: 'assets/icon.png', size: 1024, svg: mark(1024) },
  { file: 'assets/favicon.png', size: 196, svg: mark(196) },
  // Adaptive icon: foreground must sit inside the central 66% safe zone.
  { file: 'assets/android-icon-foreground.png', size: 1024, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(205,205) scale(0.6)">${mark(1024, { bg: false }).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>` },
  { file: 'assets/android-icon-background.png', size: 1024, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${BG}"/></svg>` },
  { file: 'assets/android-icon-monochrome.png', size: 1024, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(205,205) scale(0.6)">${mark(1024, { bg: false, mono: true }).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>` },
  { file: 'assets/splash-icon.png', size: 1024, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><g transform="translate(112,112) scale(0.78)">${mark(1024, { bg: false }).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`, transparent: true },
  { file: 'store/icon-512.png', size: 512, svg: mark(512) },
  { file: 'store/feature-graphic-1024x500.png', w: 1024, h: 500, svg: feature },
];

const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
for (const j of jobs) {
  const w = j.w ?? j.size, h = j.h ?? j.size;
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(`<html><body style="margin:0;background:transparent">${j.svg}</body></html>`);
  mkdirSync(dirname(join(root, j.file)), { recursive: true });
  await page.screenshot({ path: join(root, j.file), omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
  await page.close();
  console.log('wrote', j.file);
}
await browser.close();
