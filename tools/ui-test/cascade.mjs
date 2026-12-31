/**
 * Cascade + responsive checker — no browser needed.
 *
 * jsdom has no layout, so it cannot tell you whether a fixed card ends up under
 * its veil, or whether a media query actually hides a panel. This walks the real
 * stylesheets, matches selectors against the DOM, resolves specificity + source
 * order (honouring @media width conditions) and asserts the outcomes we rely on.
 *
 * Run: cd tools/ui-test && node cascade.mjs
 */
import { JSDOM } from "jsdom";

const BASE = process.env.SONORA_URL || "http://localhost:8000";
const html = (await (await fetch(`${BASE}/`)).text()).replace(/<link[^>]*fonts\.googleapis[^>]*>/g, "");
const dom = new JSDOM(html, { url: `${BASE}/`, runScripts: "dangerously", resources: "usable", pretendToBeVisual: true });
await new Promise((r) => dom.window.addEventListener("load", r));
const { document, window } = dom.window;

let VW = window.innerWidth || 1280;

function specificity(sel) {
  const ids = (sel.match(/#[\w-]+/g) || []).length;
  const classes = (sel.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length;
  const bare = sel.replace(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|::?[\w-]+(\([^)]*\))?/g, " ");
  const types = (bare.match(/\b[a-zA-Z][\w-]*\b/g) || []).length;
  return ids * 1e6 + classes * 1e3 + types;
}

function applies(cond) {
  const max = cond.match(/max-width:\s*(\d+)px/);
  const min = cond.match(/min-width:\s*(\d+)px/);
  if (max && VW > Number(max[1])) return false;
  if (min && VW < Number(min[1])) return false;
  if (/prefers-reduced-(motion|transparency)/.test(cond)) return false; // assume the nicer defaults
  return true;
}

function matches(el, selectorList) {
  return selectorList.split(",").map((s) => s.trim()).filter(Boolean).some((sel) => {
    try { return el.matches(sel); } catch { return false; }
  });
}

function winner(el, prop) {
  let best = null;
  let order = 0;
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    const walk = (list) => {
      for (const rule of list) {
        if (rule.cssRules && !rule.selectorText) {
          if (rule.conditionText && !applies(rule.conditionText)) continue;
          walk(rule.cssRules);
          continue;
        }
        if (!rule.selectorText || !rule.style) continue;
        const value = rule.style.getPropertyValue(prop);
        if (!value) continue;
        if (!matches(el, rule.selectorText)) continue;
        order++;
        const score = specificity(rule.selectorText);
        if (!best || score > best.score || (score === best.score && order > best.order)) {
          best = { value, selector: rule.selectorText.trim(), score, order };
        }
      }
    };
    walk(rules);
  }
  return best;
}

function at(el, prop, vw) {
  const keep = VW;
  VW = vw;
  try { return winner(el, prop); } finally { VW = keep; }
}

// ---- 1. focus-mode layering ------------------------------------------------
document.getElementById("focusBtn").click();
const stage = document.getElementById("stage");
const veil = document.getElementById("focusVeil");
const cs = window.getComputedStyle(stage);
const veilZ = Number(window.getComputedStyle(veil).zIndex);
const layer = [];
if (stage.parentElement !== document.body) layer.push("card is still inside the app shell");
if (!(Number(cs.zIndex) > veilZ)) layer.push(`card (${cs.zIndex}) is not above the veil (${veilZ})`);
if (cs.position !== "fixed") layer.push(`card is ${cs.position}, not fixed`);
if (cs.visibility !== "visible" || cs.display === "none") layer.push("card is hidden");
if (!cs.transform.includes("translate")) layer.push("card is not centred");
console.log(`focus layers: card z-${cs.zIndex} / veil z-${veilZ} / ${cs.position} / animation "${at(stage, "animation", 1280).value.split(" ")[0]}"`);
console.log(layer.length ? `  ✗ ${layer.join("; ")}` : "  ✓ card paints above the veil");
document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

// ---- 2. the "In rotation" table: gone on desktop, kept on small screens -----
const table = document.querySelector(".tracklist");
const rail = document.querySelector(".rightbar");
const hero = document.querySelector(".hero");
const get = (el, prop, vw) => at(el, prop, vw)?.value ?? "(unset)";

// idle state: no stage open
document.body.classList.remove("stage-open");
const heroIdle1280 = get(hero, "margin-top", 1280);
const heroIdle900 = get(hero, "margin-top", 900);
// playing state: stage open
document.body.classList.add("stage-open");
const stagePlaying1280 = get(stage, "margin-top", 1280);
const stageInner = document.querySelector(".stage-inner");

// collapsed sidebar geometry (class-driven, so it applies at any width)
const rootEl = document.documentElement;
rootEl.classList.add("side-collapsed");
const bodyEl = document.querySelector(".body");
const navLabel = document.querySelector('.nav-item[data-source="all"] span:not(.src-chip)');

const cases = [
  ["collapsed sidebar is a 68px rail", at(bodyEl, "grid-template-columns", 1280).value.startsWith("68px"), true],
  ["collapsed rail keeps the wide queue column", at(bodyEl, "grid-template-columns", 1280).value.includes("268px"), true],
  ["collapsed sidebar ≤980 keeps two columns", at(bodyEl, "grid-template-columns", 900).value, "68px minmax(0, 1fr)"],
  ["collapsed labels are hidden", at(navLabel, "display", 1280).value, "none"],
  ["tracklist hidden ≥981px (rail lists the queue)", get(table, "display", 1280), "none"],
  ["tracklist kept ≤980px (rail is hidden there)", get(table, "display", 900), "flex"],
  ["rail hidden ≤980px", get(rail, "display", 900), "none"],
  ["rail shown ≥981px", get(rail, "display", 1280) !== "none", true],
  ["idle hero is centred on desktop", heroIdle1280, "auto"],
  ["idle hero is not centred on small screens", heroIdle900 === "auto", false],
  ["playing stage is centred on desktop", stagePlaying1280, "auto"],
  // ---- phone layout: the card stacks, and the row that cannot fit is thinned
  ["phone: stage stacks the well above the body", at(stageInner, "grid-template-columns", 390).value, "minmax(0, 1fr)"],
  ["tablet: stage keeps two columns", (() => {
    const cols = at(stageInner, "grid-template-columns", 1000).value;
    return cols.includes("clamp(") && cols.includes("minmax(");
  })(), true],
  ["phone: volume slider is gone", at(document.getElementById("stageVolume"), "display", 390).value, "none"],
  ["phone: shuffle is gone from the transport", at(document.getElementById("stageShuffle"), "display", 390).value, "none"],
  ["phone: the play button grows, it does not shrink", at(document.getElementById("stagePlay"), "width", 390).value, "56px"],
  ["phone: the well keeps 16:9", at(document.querySelector(".stage-art"), "aspect-ratio", 390).value, "16 / 9"],
];
rootEl.classList.remove("side-collapsed");
console.log("\nresponsive panels");
const layout = [];
for (const [name, got, want] of cases) {
  const ok = got === want;
  if (!ok) layout.push(name);
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const problems = layer.length + layout.length;
console.log(problems ? `\n✗ ${problems} problem(s)` : "\n✓ layers and panels behave as intended");
process.exit(problems ? 1 : 0);
