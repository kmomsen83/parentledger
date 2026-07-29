/**
 * Generates ParentLedger web favicon + PWA icons from lib/assets/app_icon.png.
 * Run: node scripts/generate-web-icons.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const appIcon = path.join(root, "lib", "assets", "app_icon.png");
const webDir = path.join(root, "web");
const iconsDir = path.join(webDir, "icons");
const publicDir = path.join(root, "public");

const THEME = { r: 15, g: 40, b: 90, alpha: 1 };

fs.mkdirSync(iconsDir, { recursive: true });

if (!fs.existsSync(appIcon)) {
  throw new Error(`Missing ${path.relative(root, appIcon)}`);
}

async function renderIcon(size, { maskable = false } = {}) {
  if (!maskable) {
    return sharp(appIcon)
      .resize(size, size, { fit: "cover" })
      .png()
      .toBuffer();
  }

  const pad = Math.round(size * 0.1);
  const inner = size - pad * 2;
  const icon = await sharp(appIcon)
    .resize(inner, inner, { fit: "cover" })
    .png()
    .toBuffer();

  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: THEME,
    },
  })
    .composite([{ input: icon, gravity: "centre" }])
    .png()
    .toBuffer();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes via a temp file + rename, retrying the swap. On Windows the icon
 * files are routinely held open by Explorer thumbnails, the search indexer, or
 * antivirus, which used to fail the hosting predeploy build outright.
 * Byte-identical output is skipped so an unchanged icon can never block a deploy.
 */
async function writePng(dest, buf) {
  const out = await sharp(buf).png().toBuffer();
  const rel = path.relative(root, dest);

  if (fs.existsSync(dest)) {
    try {
      if (fs.readFileSync(dest).equals(out)) {
        console.log("unchanged", rel);
        return;
      }
    } catch {
      // Unreadable target: fall through and try to replace it.
    }
  }

  const tmp = `${dest}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, out);
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.rmSync(dest, { force: true });
      fs.renameSync(tmp, dest);
      break;
    } catch (err) {
      if (attempt >= 6) {
        fs.rmSync(tmp, { force: true });
        throw new Error(
          `Could not replace ${rel} after ${attempt} attempts — another ` +
            `process is holding the file open. (${err.code ?? err.message})`
        );
      }
      await sleep(200 * attempt);
    }
  }
  console.log("wrote", rel);
}

const favicon = await renderIcon(64);
await writePng(path.join(webDir, "favicon.png"), favicon);

for (const size of [192, 512]) {
  await writePng(path.join(iconsDir, `Icon-${size}.png`), await renderIcon(size));
  await writePng(
    path.join(iconsDir, `Icon-maskable-${size}.png`),
    await renderIcon(size, { maskable: true })
  );
}

await writePng(path.join(publicDir, "favicon.png"), favicon);

const brandIcon = await renderIcon(180);
await writePng(path.join(publicDir, "brand-icon.png"), brandIcon);
await writePng(path.join(webDir, "brand-icon.png"), brandIcon);

console.log("Done.");
