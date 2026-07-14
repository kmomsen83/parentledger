/**
 * Generates ParentLedger web favicon + PWA icons from lib/assets/emblem.svg.
 * Run: node scripts/generate-web-icons.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const emblemSvg = path.join(root, "lib", "assets", "emblem.svg");
const webDir = path.join(root, "web");
const iconsDir = path.join(webDir, "icons");
const publicDir = path.join(root, "public");

const THEME = "#1f4f9e";

fs.mkdirSync(iconsDir, { recursive: true });

/** Renders the emblem centered on a square canvas (maskable icons need padding). */
async function renderIcon(size, { maskable = false } = {}) {
  const pad = maskable ? Math.round(size * 0.12) : Math.round(size * 0.06);
  const inner = size - pad * 2;
  const emblem = await sharp(emblemSvg)
    .resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const bg = maskable ? THEME : { r: 0, g: 0, b: 0, alpha: 0 };
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: bg,
    },
  })
    .composite([{ input: emblem, gravity: "centre" }])
    .png()
    .toBuffer();
}

async function writePng(dest, buf) {
  await sharp(buf).png().toFile(dest);
  console.log("wrote", path.relative(root, dest));
}

const favicon = await renderIcon(32);
await writePng(path.join(webDir, "favicon.png"), favicon);

for (const size of [192, 512]) {
  await writePng(path.join(iconsDir, `Icon-${size}.png`), await renderIcon(size));
  await writePng(
    path.join(iconsDir, `Icon-maskable-${size}.png`),
    await renderIcon(size, { maskable: true })
  );
}

// Static marketing pages can reuse the same favicon.
await writePng(path.join(publicDir, "favicon.png"), favicon);
console.log("Done.");
