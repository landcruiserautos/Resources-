/**
 * Focus-mode geometry check — no browser needed.
 *
 * Reads the real declarations out of static/styles.css, evaluates min/clamp
 * with vw/vh for common desktop sizes and asserts the card stays proportional:
 * inside the viewport, 30–75% of the viewport height, and a text column of at
 * least 300px so the waveform never stretches across a wide screen.
 *
 * Run: cd tools/ui-test && node geometry.mjs
 */
import fs from "fs";

const css = fs.readFileSync(new URL("../../static/styles.css", import.meta.url), "utf8");
const rule = (sel) => new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*\\{([^}]*)\\}").exec(css)[1];
const val = (block, prop) => new RegExp(`(?<![\\w-])${prop}:\\s*([^;]+);`).exec(block)?.[1].trim();

function ev(expr, vw, vh) {
  const e = expr
    .replace(/\bmin\(/g, "Math.min(")
    .replace(/\bmax\(/g, "Math.max(")
    .replace(/clamp\(([^()]*)\)/g, (_, a) => {
      const [x, y, z] = a.split(",").map((s) => s.trim());
      return `Math_MIN(Math_MAX(${x},${y}),${z})`;
    })
    .replace(/Math_MIN/g, "Math.min")
    .replace(/Math_MAX/g, "Math.max")
    .replace(/calc\(/g, "(")
    .replace(/(-?[\d.]+)vw/g, "($1*vw/100)")
    .replace(/(-?[\d.]+)vh/g, "($1*vh/100)")
    .replace(/(-?[\d.]+)px/g, "($1)");
  return Function("vw", "vh", `return ${e};`)(vw, vh);
}

const card = rule("body.focus-mode .stage");
const inner = rule("body.focus-mode .stage-inner");
const pad = val(inner, "padding");
const gap = val(inner, "gap");
const wide = { card: val(card, "width"), art: val(rule("body.focus-mode .stage-art"), "width") };
const narrowBlock = /@media \(max-width: 1040px\)\s*\{([\s\S]*?)\n\}/.exec(css)[1];
const narrow = {
  card: /\.stage \{\s*width:\s*([^;]+);/.exec(narrowBlock)[1],
  art: /\.stage-art \{\s*width:\s*([^;]+);/.exec(narrowBlock)[1],
};

const sizes = [[1280, 720], [1366, 768], [1440, 900], [1536, 864], [1920, 1080], [2560, 1440], [1024, 768]];
let bad = 0;
console.log("focus card proportions");
console.log("viewport      card     h   h/vh   art  body");
for (const [vw, vh] of sizes) {
  const set = vw <= 1040 ? narrow : wide;
  const cw = ev(set.card, vw, vh);
  const aw = ev(set.art, vw, vh);
  const p = ev(pad, vw, vh);
  const g = ev(gap, vw, vh);
  const body = cw - 2 * p - aw - g;
  const ch = aw + 2 * p;
  const inside = cw <= vw - 8 && ch <= vh - 8;
  const ok = inside && ch / vh >= 0.3 && ch / vh <= 0.75 && body >= 300;
  if (!ok) bad++;
  console.log(
    `${String(vw + "x" + vh).padEnd(11)} ${cw.toFixed(0).padStart(5)} ${ch.toFixed(0).padStart(5)}  ${(ch / vh).toFixed(2)}  ${aw.toFixed(0).padStart(4)} ${body.toFixed(0).padStart(5)} ${ok ? "✓" : "✗"}`
  );
}
console.log(bad ? `\n✗ ${bad} viewport(s) out of proportion` : "\n✓ proportional at every size, nothing clipped");
process.exit(bad ? 1 : 0);
