/**
 * Mini cascade checker — no browser needed.
 *
 * jsdom has no layout, so it cannot tell you whether a fixed card ends up under
 * its veil. This walks the real stylesheets, matches selectors with the DOM,
 * sorts by specificity + source order and prints which declaration actually
 * wins. That is how the "blurred screen, no player" bug was proven.
 *
 * Run: cd tools/ui-test && node cascade.mjs
 */
import { JSDOM } from "jsdom";

const BASE = process.env.SONORA_URL || "http://localhost:8000";
const html = (await (await fetch(`${BASE}/`)).text()).replace(/<link[^>]*fonts\.googleapis[^>]*>/g, "");
const dom = new JSDOM(html, {
  url: `${BASE}/`,
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
});
await new Promise((r) => dom.window.addEventListener("load", r));
const { document, window } = dom.window;

document.getElementById("focusBtn").click();   // real state: card reparented

const PROPS = process.env.PROPS ? process.env.PROPS.split(",") : ["position", "z-index", "visibility", "display", "animation", "transform", "width", "max-height"];

function specificity(sel) {
  const ids = (sel.match(/#[\w-]+/g) || []).length;
  const classes = (sel.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length;
  const bare = sel.replace(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|::?[\w-]+(\([^)]*\))?/g, " ");
  const types = (bare.match(/\b[a-zA-Z][\w-]*\b/g) || []).length;
  return ids * 1e6 + classes * 1e3 + types;
}

function matchSelectorList(el, selector) {
  return selector.split(",").map((s) => s.trim()).filter(Boolean).some((s) => {
    try { return el.matches(s); } catch { return false; }
  });
}

const VW = window.innerWidth || 1280;
function applies(cond) {
  const max = cond.match(/max-width:\s*(\d+)px/);
  const min = cond.match(/min-width:\s*(\d+)px/);
  if (max && VW > Number(max[1])) return false;
  if (min && VW < Number(min[1])) return false;
  return true;
}

function winner(el, prop) {
  let best = null;
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    const walk = (list) => {
      for (const rule of list) {
        if (rule.cssRules && !rule.selectorText) {
          if (rule.conditionText && !applies(rule.conditionText)) continue; // honour @media width
          walk(rule.cssRules);
          continue;
        }
        if (!rule.selectorText || !rule.style) continue;
        const value = rule.style.getPropertyValue(prop);
        if (!value) continue;
        if (!matchSelectorList(el, rule.selectorText)) continue;
        const score = specificity(rule.selectorText) * 1000 + (best ? 0 : 0);
        const order = ++walk.seen;
        if (!best || score > best.score || (score === best.score && order > best.order)) {
          best = { value, selector: rule.selectorText.trim(), score, order };
        }
      }
    };
    walk.seen = 0;
    walk(rules);
  }
  return best;
}

const cards = [
  ["#stage in focus mode", document.getElementById("stage")],
  [".focus-veil", document.getElementById("focusVeil")],
];
for (const [label, el] of cards) {
  console.log(`${label}  (parent: ${el.parentElement.tagName.toLowerCase()})`);
  for (const prop of PROPS) {
    const w = winner(el, prop);
    console.log(`  ${prop.padEnd(11)} = ${w ? w.value.padEnd(34) : "(none)"}  ← ${w ? w.selector : "-"}`);
  }
}

// ---- invariants: the failure mode that shipped -------------------------------
const stage = document.getElementById("stage");
const cs = dom.window.getComputedStyle(stage);
const veilZ = Number(dom.window.getComputedStyle(document.getElementById("focusVeil")).zIndex);
const problems = [];
if (stage.parentElement !== document.body) problems.push("card is still inside the app shell");
if (!(Number(cs.zIndex) > veilZ)) problems.push(`card (${cs.zIndex}) is not above the veil (${veilZ})`);
if (cs.position !== "fixed") problems.push(`card is ${cs.position}, not fixed`);
if (cs.visibility !== "visible" || cs.display === "none") problems.push("card is hidden");
if (!cs.transform.includes("translate")) problems.push("card is not centred");
console.log(problems.length ? `\n✗ ${problems.join("; ")}` : `\n✓ card is on top of the veil (${cs.zIndex} > ${veilZ}) and centred`);
process.exit(problems.length ? 1 : 0);
