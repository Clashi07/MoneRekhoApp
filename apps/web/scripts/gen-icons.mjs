// Generates placeholder brand icons into public/icons. Run: node scripts/gen-icons.mjs
import sharp from "sharp";
import fs from "node:fs";

const out = new URL("../public/icons/", import.meta.url);
fs.mkdirSync(out, { recursive: true });

// Bell glyph, 100x100 viewBox. `fill` set per use.
const bell = (fill) => `
  <path d="M50 14c-14 0-24 10-24 24v14c0 6-3 11-8 16-2 3 0 6 3 6h58c3 0 5-3 3-6-5-5-8-10-8-16V38c0-14-10-24-24-24z" fill="${fill}"/>
  <path d="M41 78a9 9 0 0 0 18 0z" fill="${fill}"/>`;

const tile = ({ pad = 0, round = 0 } = {}) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#4338ca"/></linearGradient></defs>
  <rect width="100" height="100" rx="${round}" fill="url(#g)"/>
  <g transform="translate(${pad} ${pad}) scale(${(100 - pad * 2) / 100})">
    <g transform="translate(18 16) scale(.64)">${bell("#ffffff")}</g>
  </g>
</svg>`;

const badge = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <g transform="translate(6 4) scale(.88)">${bell("#ffffff")}</g>
</svg>`;

const jobs = [
  ["icon-192.png", tile({ round: 22 }), 192],
  ["icon-512.png", tile({ round: 22 }), 512],
  ["maskable-512.png", tile({ pad: 12 }), 512], // full-bleed + safe zone
  ["apple-touch-icon.png", tile(), 180], // iOS rounds the corners itself
  ["badge-96.png", badge, 96], // monochrome, transparent: Android status-bar badge
];

for (const [name, svg, size] of jobs) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(new URL(name, out).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  console.log("wrote", name);
}
