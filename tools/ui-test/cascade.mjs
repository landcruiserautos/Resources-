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

// a selector list is scored per selector, not as one blob: counting every
// class in ".a, .b, .c, …" scored a 8-way button group above a 2-way rule
function spec(sel) {
  const ids = (sel.match(/#[\w-]+/g) || []).length;
  const classes = (sel.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length;
  const bare = sel.replace(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|::?[\w-]+(\([^)]*\))?/g, " ");
  const types = (bare.match(/\b[a-zA-Z][\w-]*\b/g) || []).length;
  return ids * 1e6 + classes * 1e3 + types;
}

function specificity(sel) {
  return Math.max(...sel.split(",").map((s) => s.trim()).filter(Boolean).map(spec));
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
const seekWrap = document.getElementById("seek");
const navColumnEl = document.getElementById("sidebar");
const navActive = document.querySelector('.nav-item[aria-pressed="true"]'); // the filter tests above moved .active
const cssText = [...document.styleSheets].map((s) => {
  try { return [...s.cssRules].map((r) => r.cssText).join("\n"); } catch { return ""; }
}).join("\n");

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
  // ---- navigation: desktop column, rail, phone drawer
  ["nav: the bar is absent on a desktop", get(document.querySelector(".nav-bar"), "display", 1280), "none"],
  ["nav: the bar is there on a phone", get(document.querySelector(".nav-bar"), "display", 390), "flex"],
  ["nav: the drawer is off-canvas at rest", at(navColumnEl, "transform", 390).value, "translateX(-102%)"],
  ["nav: the drawer is fixed, not a strip in the flow", at(navColumnEl, "position", 390).value, "fixed"],
  ["nav: opening the drawer brings it back", (() => {
    rootEl.classList.add("nav-open");
    const t = at(navColumnEl, "transform", 390).value;
    rootEl.classList.remove("nav-open");
    return t;
  })(), "none"],
  ["nav: the drawer keeps a readable width", at(navColumnEl, "width", 390).value, "min(86vw, 300px)"],
  ["nav: a closed drawer is out of the tab order", at(navColumnEl, "visibility", 390).value, "hidden"],
  ["nav: opening it makes it visible", (() => {
    rootEl.classList.add("nav-open");
    const v = at(navColumnEl, "visibility", 390).value;
    rootEl.classList.remove("nav-open");
    return v;
  })(), "visible"],
  ["nav: the phone bar sticks to the top", at(document.querySelector(".nav-bar"), "position", 390).value, "sticky"],
  ["nav: the shell no longer clips its sticky children", at(document.querySelector(".shell"), "overflow", 390).value, "visible"],
  ["nav: the close button is phone-only", get(document.getElementById("navClose"), "display", 1280), "none"],
  ["nav: the close button is there on a phone", get(document.getElementById("navClose"), "display", 390), "grid"],
  ["nav: the rail tooltip only shows inside the rail", (() => {
    const tip = document.getElementById("navTip");
    if (!tip) return "missing";
    tip.dataset.show = "1";
    const rail = at(tip, "display", 760).value;
    const wide = at(tip, "display", 1280).value;
    tip.dataset.show = "0";
    return `${rail}/${wide}`;
  })(), "block/none"],
  ["nav: the scrim only shows when the drawer is up", (() => {
    const scrim = document.getElementById("navScrim");
    scrim.hidden = false;
    const shown = at(scrim, "display", 390).value;
    scrim.hidden = true;
    return shown;
  })(), "block"],
  ["nav: the scrim is gone on a desktop", at(document.getElementById("navScrim"), "display", 1280).value, "none"],
  ["nav: the active row is a pill, never a green tint", at(navActive, "background", 1280).value, "var(--nav-active-bg)"],
  ["nav: the active bar is the accent orange", /--nav-active-bg/.test(cssText) && /\.nav-item\.active::before/.test(cssText), true],
  ["nav: source glyphs are monochrome at rest", at(document.querySelector('.src-chip.youtube'), "background", 1280).value, "transparent"],
  ["nav: the X glyph is no longer white on white", at(document.querySelector('.src-chip.x'), "color", 1280).value, "var(--muted)"],
  ["nav: only the active row's glyph takes the accent", at(navActive.querySelector(".src-chip"), "color", 1280).value, "var(--accent)"],
  // ---- beat-driven seek bar
  ["beat: the track is a drawn layer, not the input's own track", at(document.querySelector(".seek-track"), "background", 1280).value, "var(--track)"],
  ["beat: the fill follows the same --p", at(document.querySelector(".seek-played"), "width", 1280).value, "var(--p)"],
  ["beat: the fill grows with the kick envelope, with a 0 fallback",
    /height:\s*calc\(5px \+ var\(--kick, 0\) \* 2\.6px\)/.test(cssText), true],
  ["beat: the spectrum cannot spill past the start of the track",
    at(document.querySelector(".seek-window"), "overflow", 1280).value, "hidden"],
  ["beat: the spectrum is invisible until the analyser runs",
    at(document.querySelector(".seek-spec"), "opacity", 1280).value, "0"],
  ["beat: ...and visible while it runs", (() => {
    document.body.classList.add("analyser-on");
    const v = at(document.querySelector(".seek-spec"), "opacity", 1280).value;
    document.body.classList.remove("analyser-on");
    return v;
  })(), "1"],
  ["beat: the seek row keeps one height whatever the kick does",
    at(seekWrap, "height", 1280).value, "22px"],
  ["beat: the stage's played bars lean with the kick",
    /wave-fill i\s*\{\s*transform:\s*scaleY\(calc\(0\.92 \+ var\(--kick, 0\) \* 0\.22\)\)/.test(cssText.replace(/\s+/g, " ")), true],
  ["beat: a paused page stills everything (reduced motion block)", /prefers-reduced-motion[^}]*\{[^@]*\.seek-played\s*\{\s*height:\s*5px/.test(cssText), true],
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
