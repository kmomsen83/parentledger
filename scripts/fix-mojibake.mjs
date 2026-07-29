import fs from "fs";
import path from "path";

const roots = ["public", "dist", "docs"].filter((d) => fs.existsSync(d));

const map = [
  ["\u00E2\u20AC\u201D", "\u2014"], // —
  ["\u00E2\u20AC\u0153", "\u201C"], // “
  ["\u00E2\u20AC\u009D", "\u201D"], // ”
  ["\u00E2\u20AC\u2122", "\u2019"], // ’
  ["\u00E2\u20AC\u00A6", "\u2026"], // …
  ["\u00E2\u2020\u201D", "\u2194"], // â†” → ↔
  ["\u00C2\u00B7", "\u00B7"], // ·
  ["\u00C3\u00B1", "\u00F1"], // ñ
  ["\u00C3\u00A7", "\u00E7"], // ç
  ["\u00C3\u00AA", "\u00EA"], // ê
];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === "node_modules" || ent.name === ".git") continue;
      walk(p, out);
    } else if (/\.(html|js|css|md|txt|json)$/i.test(ent.name)) out.push(p);
  }
  return out;
}

const changed = [];
for (const root of roots) {
  for (const f of walk(root)) {
    let t = fs.readFileSync(f, "utf8");
    const before = t;
    for (const [bad, good] of map) t = t.split(bad).join(good);
    if (t !== before) {
      fs.writeFileSync(f, t, "utf8");
      changed.push(path.relative(process.cwd(), f));
    }
  }
}
console.log(`Fixed ${changed.length} files`);
for (const f of changed) console.log(" -", f);
