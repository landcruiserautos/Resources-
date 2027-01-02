/**
 * Regression test: the transport play button must actually toggle state.
 *
 * Reproduces the bug where `.hidden = x` was assigned to <svg> elements —
 * `hidden` is an HTMLElement-only IDL property, so the attributes never
 * changed and the button looked dead even while audio was playing.
 *
 * Run:  cd tools/ui-test && npm install && npm test
 * (requires the Sonora server on http://localhost:8000)
 */
import { JSDOM, VirtualConsole } from "jsdom";

const BASE = process.env.SONORA_URL || "http://localhost:8000";

let failures = 0;
function check(name, cond, extra = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else { failures++; console.error(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`); }
}

// ---- fetch the page, strip Google Fonts (offline sandbox) -------------------
const html = (await (await fetch(`${BASE}/`)).text())
  .replace(/<link[^>]*fonts\.(googleapis|gstatic)[^>]*>/g, "");

const pageErrors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => pageErrors.push(e.message));
vc.on("error", (...a) => pageErrors.push(a.join(" ")));

const dom = new JSDOM(html, {
  url: `${BASE}/`,
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
  virtualConsole: vc,
  // jsdom has no matchMedia: behave like a 390px phone so the drawer's
  // width-dependent branch is the one under test
  beforeParse(window) {
    window.matchMedia = (query) => ({
      media: query,
      matches: /max-width: 640px/.test(query),
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent() { return false; },
    });
  },
});

await new Promise((resolve) => {
  if (dom.window.document.readyState === "complete") resolve();
  else dom.window.addEventListener("load", resolve);
});

const { document, Event } = dom.window;
const audio = document.getElementById("audio");
const playBtn = document.getElementById("playBtn");
const playIcon = document.getElementById("playIcon");
const pauseIcon = document.getElementById("pauseIcon");

// jsdom has no real media engine: patch play/pause/load so our handlers run
// exactly as a browser would drive them (events fire, promises resolve).
dom.window.HTMLMediaElement.prototype.load = function () {};
// track paused state ourselves so togglePlay() behaves like a real browser
Object.defineProperty(dom.window.HTMLMediaElement.prototype, "paused", {
  configurable: true,
  get() { return this.__paused !== false; },
});
dom.window.HTMLMediaElement.prototype.play = function () {
  this.__paused = false;
  this.dispatchEvent(new Event("play"));
  return Promise.resolve();
};
dom.window.HTMLMediaElement.prototype.pause = function () {
  this.__paused = true;
  this.dispatchEvent(new Event("pause"));
};

// ---- first load with a genuinely empty queue --------------------------------
console.log("first load is empty");
check("player shows a neutral title", document.getElementById("nowTitle").textContent === "Nothing playing",
  document.getElementById("nowTitle").textContent);
check("rail says the queue is empty", /queue is empty/i.test(document.getElementById("queue").textContent),
  document.getElementById("queue").textContent.trim().slice(0, 40));
check("no built-in demo source in the sidebar", !document.querySelector('.nav-item[data-source="demo"]'));
check("no demo tracks in the DOM", document.querySelectorAll(".row").length === 0, `${document.querySelectorAll(".row").length} rows`);
playBtn.click();
check("play on an empty queue is a no-op",
  !document.body.classList.contains("playing") && !document.body.classList.contains("stage-open"));

console.log("paste button");
const extractBtn = document.getElementById("extractBtn");
const urlInput = document.getElementById("urlInput");
check("no prefilled example text",
  !urlInput.getAttribute("placeholder") && !document.getElementById("filterInput").getAttribute("placeholder"),
  `url="${urlInput.getAttribute("placeholder")}"`);
check("button offers Paste while the field is empty",
  extractBtn.classList.contains("is-paste") && extractBtn.querySelector(".btn-label").textContent === "Paste",
  extractBtn.querySelector(".btn-label").textContent);
Object.defineProperty(dom.window.navigator, "clipboard", {
  configurable: true,
  value: { readText: async () => "https://example.com/pasted-link" },
});
extractBtn.click();
await new Promise((r) => setTimeout(r, 20));
check("paste fills the field", urlInput.value === "https://example.com/pasted-link", urlInput.value);
check("it flips to Play once a link is in the field",
  !extractBtn.classList.contains("is-paste") && extractBtn.querySelector(".btn-label").textContent === "Play");
check("pasting does not submit on its own", document.querySelectorAll(".row").length === 0);
urlInput.value = "";
urlInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("clearing the field brings Paste back",
  extractBtn.classList.contains("is-paste") && extractBtn.querySelector(".btn-label").textContent === "Paste");
Object.defineProperty(dom.window.navigator, "clipboard", {
  configurable: true,
  value: { readText: async () => { throw new Error("permission denied"); } },
});
extractBtn.click();
await new Promise((r) => setTimeout(r, 20));
check("a denied clipboard falls back to a keyboard hint",
  /ctrl|⌘/i.test(document.getElementById("status").textContent),
  document.getElementById("status").textContent);

// ---- seed the queue through the real extraction path (network stubbed) ------
// The app ships no built-in tracks, so the tests add four through the same
// /api/extract flow a pasted link uses — only the network call is stubbed.
const SEED = [
  { title: "Midnight Drive", source: "YouTube",    slug: "midnight-drive" },
  { title: "Glass Rooms",    source: "TikTok",     slug: "glass-rooms" },
  { title: "Neon Rain",      source: "SoundCloud", slug: "neon-rain" },
  { title: "Slow Signal",    source: "YouTube",    slug: "slow-signal" },
];
let seedCursor = 0;
dom.window.fetch = async (url) => {
  const target = String(url);
  if (!target.includes("/api/extract")) {
    return { ok: false, status: 404, json: async () => ({ ok: false }), arrayBuffer: async () => new ArrayBuffer(0) };
  }
  const t = SEED[Math.min(seedCursor++, SEED.length - 1)];
  const pasted = new URL("https://stub.invalid" + target).searchParams.get("url") || target;
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      title: t.title,
      artist: "Sonora Sessions",
      duration: 24,
      thumbnail: "/static/img/background.jpg",
      source: t.source,
      page_url: pasted,
      audio_url: `/audio/${t.slug}.mp3`,
    }),
  };
};
const urlForm = document.getElementById("urlForm");
for (let i = 0; i < SEED.length; i++) {
  urlInput.value = `https://example.com/video/${i + 1}`;
  urlForm.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 20));
}
audio.pause(); // extraction auto-plays the newest track; start the checks paused

console.log("queue filled by the extraction flow");
check("four extracted tracks land in the queue", document.querySelectorAll(".row").length === 4, `${document.querySelectorAll(".row").length} rows`);

console.log("initial state");
check("page loaded without errors", pageErrors.length === 0, pageErrors.join(" | "));
check("play icon visible", !playIcon.hasAttribute("hidden"));
check("pause icon hidden", pauseIcon.hasAttribute("hidden"));

console.log("click ▶");
playBtn.click();
check("audio source set to the current track", (audio.getAttribute("src") || "").includes("slow-signal.mp3"), audio.getAttribute("src"));
check("pause icon becomes visible", !pauseIcon.hasAttribute("hidden"));
check("play icon becomes hidden", playIcon.hasAttribute("hidden"));
check("aria-label switches to Pause", playBtn.getAttribute("aria-label") === "Pause");
check("body loses .paused class", !document.body.classList.contains("paused"));

console.log("pause event");
audio.dispatchEvent(new Event("pause"));
check("play icon returns", !playIcon.hasAttribute("hidden"));
check("pause icon hides again", pauseIcon.hasAttribute("hidden"));
check("aria-label back to Play", playBtn.getAttribute("aria-label") === "Play");

console.log("play event again");
audio.dispatchEvent(new Event("play"));
check("toggles back to pause icon", !pauseIcon.hasAttribute("hidden"));

console.log("row click plays the clicked track");
const rows = document.querySelectorAll(".row");
check("track list rendered", rows.length >= 4, `found ${rows.length}`);
rows[2].click();
check("row 3 becomes active", rows[2].classList.contains("active") || document.querySelectorAll(".row")[2].classList.contains("active"));

console.log("now-playing artwork card");
check("card shows the selected track", document.getElementById("cardTitle").textContent.includes("Neon Rain"), document.getElementById("cardTitle").textContent);
check("card artwork loads that track's cover", (document.getElementById("cardCover").getAttribute("src") || "").includes("background.jpg"), document.getElementById("cardCover").getAttribute("src"));
check("card artist is filled", document.getElementById("cardArtist").textContent.length > 0);

console.log("playing state");
check("body gets .playing class", document.body.classList.contains("playing"));

console.log("stage rises when a track plays");
const stageEl = document.getElementById("stage");
check("stage opened with the track", document.body.classList.contains("stage-open"));
check("stage element is no longer hidden", !stageEl.hasAttribute("hidden"));
check("stage title is the playing track", document.getElementById("stageTitle").textContent.includes("Neon Rain"), document.getElementById("stageTitle").textContent);
check("stage pause glyph is showing", !document.getElementById("stagePauseIcon").hasAttribute("hidden"));
check("stage shows remaining time as negative", document.getElementById("stageRem").textContent.startsWith("-"), document.getElementById("stageRem").textContent);
const stagePlay = document.getElementById("stagePlay");
stagePlay.click();
check("stage play button pauses", stagePlay.getAttribute("aria-label") === "Play", stagePlay.getAttribute("aria-label"));
stagePlay.click();
check("stage play button resumes", stagePlay.getAttribute("aria-label") === "Pause");
document.getElementById("stageNext").click();
check("stage next button changes the track", document.getElementById("stageTitle").textContent.includes("Slow Signal"), document.getElementById("stageTitle").textContent);
document.getElementById("stageClose").click();
check("closing the stage brings the paste form back", !document.body.classList.contains("stage-open") && stageEl.hasAttribute("hidden"));
document.querySelectorAll(".row")[0].click();
check("the stage rises again on the next track", document.body.classList.contains("stage-open"));
check("ambient backdrop uses the track cover", (document.getElementById("stageAmbient").style.backgroundImage || "").includes("background.jpg"), document.getElementById("stageAmbient").style.backgroundImage);

console.log("card tools are one icon row");
const toolControls = [...document.querySelectorAll(".stage-tools > button, .stage-tools > a")];
check("the header row carries its controls as icon buttons",
  toolControls.length >= 4 && toolControls.every((el) => el.classList.contains("icon-btn")),
  toolControls.map((el) => el.id).join(","));
check("the Watch entry point is the one conditional control",
  toolControls.filter((el) => el.id === "stageWatch").length === 1,
  toolControls.map((el) => el.id).join(","));
check("none of them print visible text",
  toolControls.every((el) => [...el.querySelectorAll("span")].every((sp) => sp.classList.contains("sr-only"))),
  toolControls.map((el) => el.textContent.trim()).join("|"));
check("the sleep control explains itself in a tooltip",
  document.getElementById("sleepBtn").title === "Sleep timer: off",
  document.getElementById("sleepBtn").title);
check("the open-link control names the source",
  /open on/i.test(document.getElementById("stageSrcPill").getAttribute("aria-label") || ""),
  document.getElementById("stageSrcPill").getAttribute("aria-label"));

console.log("waveform + audio reactivity");
const waveBars = document.querySelectorAll("#stageWaveBars i");
check("waveform rendered with 56 bars", waveBars.length === 56, `${waveBars.length} bars`);
check("waveform fill layer mirrors it", document.querySelectorAll("#stageWaveFill i").length === waveBars.length);
check("seek input sits on the waveform", !!document.querySelector("#stageWave #stageProgress"));
check("bar heights are set", (waveBars[0].getAttribute("style") || "").includes("height"), waveBars[0].getAttribute("style"));
check("analyser is skipped cleanly without Web Audio", !document.body.classList.contains("analyser-on"));

console.log("sliders");
Object.defineProperty(audio, "duration", { configurable: true, value: 120 });
const progress = document.getElementById("progress");
const stageProgress = document.getElementById("stageProgress");
const volume = document.getElementById("volume");
const stageVolume = document.getElementById("stageVolume");

// a keyboard arrow press fires input+change but NO pointerdown — this used to be
// swallowed because the commit required the pointer flag
progress.value = 250;
progress.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
progress.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
check("keyboard seek moves the audio", Math.abs(audio.currentTime - 30) < 0.01, String(audio.currentTime));
check("the time label follows the slider", document.getElementById("curTime").textContent === "0:30",
  document.getElementById("curTime").textContent);

stageProgress.value = 500;
stageProgress.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
stageProgress.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
check("the waveform seek moves the audio", Math.abs(audio.currentTime - 60) < 0.01, String(audio.currentTime));
check("waveform and transport sliders agree", progress.value === "500", progress.value);

// a drag that ends off-window used to leave the progress bar frozen forever
stageProgress.dispatchEvent(new dom.window.Event("pointerdown", { bubbles: true }));
dom.window.dispatchEvent(new dom.window.Event("pointercancel"));
audio.currentTime = 42;
audio.dispatchEvent(new dom.window.Event("timeupdate"));
check("progress repaints after a cancelled drag", progress.value === "350", progress.value);

volume.value = 30;
volume.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("volume drives the audio element", Math.abs(audio.volume - 0.3) < 0.001, String(audio.volume));
check("the stage volume slider follows", stageVolume.value === "30", stageVolume.value);
stageVolume.value = 80;
stageVolume.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("dragging the stage volume drives the audio", Math.abs(audio.volume - 0.8) < 0.001, String(audio.volume));
check("the transport volume slider follows", volume.value === "80", volume.value);
volume.value = 0;
volume.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("volume 0 mutes", audio.muted === true);
document.getElementById("muteBtn").click();
check("unmuting from zero restores an audible level",
  !audio.muted && audio.volume > 0, `muted=${audio.muted} vol=${audio.volume}`);
check("both sliders show the restored level",
  volume.style.getPropertyValue("--p") !== "0%" && stageVolume.style.getPropertyValue("--p") !== "0%",
  `${volume.style.getPropertyValue("--p")} / ${stageVolume.style.getPropertyValue("--p")}`);

console.log("swipe gestures + sleep timer");
function swipe(el, from, to) {
  const mk = (type, x, y) => {
    const Ev = dom.window.PointerEvent || dom.window.MouseEvent;
    el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1 }));
  };
  mk("pointerdown", from[0], from[1]);
  mk("pointerup", to[0], to[1]);
}
const beforeSwipe = document.getElementById("stageTitle").textContent;
swipe(stageEl, [300, 200], [180, 205]);
const afterSwipe = document.getElementById("stageTitle").textContent;
check("swipe left skips to another track", afterSwipe !== beforeSwipe, `${beforeSwipe} -> ${afterSwipe}`);
check("swipe left keeps the stage open", document.body.classList.contains("stage-open"));
swipe(stageEl, [200, 260], [205, 140]);
check("swipe up puts the stage away", !document.body.classList.contains("stage-open"));
swipe(document.querySelector(".player"), [200, 300], [205, 180]);
check("swipe up on the bar brings the stage back", document.body.classList.contains("stage-open"));

const sleepBtn = document.getElementById("sleepBtn");
const sleepLabel = document.getElementById("sleepLabel");
check("sleep timer starts off", sleepLabel.textContent === "Sleep", sleepLabel.textContent);
sleepBtn.click();
check("first tap arms 15 minutes", sleepLabel.textContent === "15m" && sleepBtn.classList.contains("on"), sleepLabel.textContent);
check("the armed timer explains itself in its tooltip", /15 min left/.test(sleepBtn.title), sleepBtn.title);
check("armed state is a glow, not a label", sleepBtn.classList.contains("icon-btn") && sleepLabel.classList.contains("sr-only"));
sleepBtn.click();
check("second tap arms 30 minutes", sleepLabel.textContent === "30m", sleepLabel.textContent);
sleepBtn.click();
sleepBtn.click();
check("cycling past 60 turns the timer off", sleepLabel.textContent === "Sleep" && !sleepBtn.classList.contains("on"), sleepLabel.textContent);

console.log("focus mode (only the player)");
const focusBtn = document.getElementById("focusBtn");
const stageExpand = document.getElementById("stageExpand");
focusBtn.click();
check("sidebar toggle enters focus", document.body.classList.contains("focus-mode"));
check("focus mode opens the card", document.body.classList.contains("stage-open"));
check("toggle reports pressed state", focusBtn.getAttribute("aria-pressed") === "true");
check("toggle label flips", document.getElementById("focusLabel").textContent === "Exit focus", document.getElementById("focusLabel").textContent);
check("expand icon hides while focused", stageExpand.hasAttribute("hidden"));
// the bug that shipped: the card stayed inside .shell, whose stacking context put
// it *under* the blur veil — a blurred screen with no player. These lock the fix.
const focusCard = document.getElementById("stage");
const stageCS = dom.window.getComputedStyle(focusCard);
check("card is lifted out of the app shell", focusCard.parentElement === document.body,
  focusCard.parentElement && focusCard.parentElement.className);
const veilZ = Number(dom.window.getComputedStyle(document.getElementById("focusVeil")).zIndex || 75);
check("card paints above the veil", Number(stageCS.zIndex) > veilZ, `stage ${stageCS.zIndex} vs veil ${veilZ}`);
check("card is not hidden by the shell", stageCS.visibility === "visible" && stageCS.display !== "none",
  `${stageCS.visibility}/${stageCS.display}`);
check("card is fixed and centred", stageCS.position === "fixed" && stageCS.transform.includes("translate"),
  `${stageCS.position} ${stageCS.transform}`);
document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
check("card returns into the app shell on exit", document.getElementById("stage").parentElement !== document.body);
check("Esc leaves focus mode", !document.body.classList.contains("focus-mode"));
check("the card stays open after leaving focus", document.body.classList.contains("stage-open"));
check("toggle label returns", document.getElementById("focusLabel").textContent === "Focus mode");
stageExpand.click();
check("the card's expand icon re-enters focus", document.body.classList.contains("focus-mode"));
document.getElementById("stageClose").click();
check("the card's close button exits focus first", !document.body.classList.contains("focus-mode") && document.body.classList.contains("stage-open"));
document.getElementById("stageClose").click();
check("a second close puts the card away", !document.body.classList.contains("stage-open"));

console.log("stage transport mirrors the bottom bar");
const stageShuffle = document.getElementById("stageShuffle");
const barShuffle = document.getElementById("shuffleBtn");
stageShuffle.click();
check("stage shuffle flips both shuffle buttons", stageShuffle.classList.contains("on") && barShuffle.classList.contains("on"));
stageShuffle.click();
check("stage shuffle turns off again", !stageShuffle.classList.contains("on") && !barShuffle.classList.contains("on"));
const stageRepeat = document.getElementById("stageRepeat");
stageRepeat.click();
check("stage repeat mirrors the bar repeat button", stageRepeat.classList.contains("on") && document.getElementById("repeatBtn").classList.contains("on"));
stageRepeat.click();
stageRepeat.click();
const stageLike = document.getElementById("stageLike");
stageLike.click();
check("stage like mirrors the heart in the bar", stageLike.classList.contains("liked") && document.getElementById("likeBtn").classList.contains("liked"));

console.log("theme switch");
const themeBtn = document.getElementById("themeBtn");
check("light theme is the default", document.documentElement.dataset.theme === "light", document.documentElement.dataset.theme);
check("theme button offers the dark theme", document.getElementById("themeLabel").textContent === "Dark mode", document.getElementById("themeLabel").textContent);
check("moon glyph shown in light theme", !document.getElementById("themeIconMoon").hasAttribute("hidden") && document.getElementById("themeIconSun").hasAttribute("hidden"));
themeBtn.click();
check("switches to dark", document.documentElement.dataset.theme === "dark");
check("sun glyph shown in dark theme", !document.getElementById("themeIconSun").hasAttribute("hidden") && document.getElementById("themeIconMoon").hasAttribute("hidden"));
check("label flips to Light mode", document.getElementById("themeLabel").textContent === "Light mode");
check("aria-label describes the action", themeBtn.getAttribute("aria-label") === "Switch to light theme", themeBtn.getAttribute("aria-label"));
themeBtn.click();
check("toggles back to light", document.documentElement.dataset.theme === "light");

console.log("sidebar collapse");
const sideToggle = document.getElementById("sideToggle");
const rootEl = document.documentElement;
check("sidebar starts expanded",
  !rootEl.classList.contains("side-collapsed") && sideToggle.getAttribute("aria-pressed") === "false");
check("toggle explains what it does",
  sideToggle.getAttribute("aria-label") === "Collapse sidebar", sideToggle.getAttribute("aria-label"));
sideToggle.click();
check("toggle collapses the sidebar", rootEl.classList.contains("side-collapsed"));
check("toggle reports the state and offers the way back",
  sideToggle.getAttribute("aria-pressed") === "true" && sideToggle.getAttribute("aria-label") === "Expand sidebar",
  sideToggle.getAttribute("aria-label"));
check("the choice is remembered", dom.window.localStorage.getItem("sonora-side") === "collapsed",
  String(dom.window.localStorage.getItem("sonora-side")));
check("source buttons stay reachable while collapsed",
  document.querySelectorAll(".nav-item[data-source]").length === 6,
  `${document.querySelectorAll(".nav-item[data-source]").length}`);
check("focus and theme stay reachable while collapsed",
  !!document.getElementById("focusBtn") && !!document.getElementById("themeBtn"));
sideToggle.click();
check("toggle expands it again",
  !rootEl.classList.contains("side-collapsed") && dom.window.localStorage.getItem("sonora-side") === "open");

console.log("navigation");
const navItems = [...document.querySelectorAll(".sidebar .nav-item")];
check("every row keeps a name when the label is hidden",
  navItems.length >= 8 && navItems.every((el) => (el.getAttribute("aria-label") || "").length > 2),
  `${navItems.filter((el) => !((el.getAttribute("aria-label") || "").length > 2)).length} without a name`);
check("the rail name is the label, not the letter X",
  document.querySelector('.nav-item[data-source="youtube"]').getAttribute("aria-label") === "YouTube"
  && document.querySelector('.nav-item[data-source="x"]').getAttribute("aria-label") === "X (formerly Twitter)",
  document.querySelector('.nav-item[data-source="x"]').getAttribute("aria-label"));

const sourceBtns = [...document.querySelectorAll(".nav-item[data-source]")];
check("the source row starts pressed only once",
  sourceBtns.filter((b) => b.getAttribute("aria-pressed") === "true").length === 1,
  sourceBtns.map((b) => `${b.dataset.source}:${b.getAttribute("aria-pressed")}`).join(" "));

const navToggle = document.getElementById("navToggle");
const navScrim = document.getElementById("navScrim");
const navColumn = document.getElementById("sidebar");
const navClose = document.getElementById("navClose");
const mainEl = document.querySelector("main.main");
const barEl = document.querySelector(".nav-bar");

check("the bar button names what it controls",
  navToggle.getAttribute("aria-controls") === "sidebar" && navToggle.getAttribute("aria-expanded") === "false");
check("the bar button keeps one name — aria-expanded carries the state",
  navToggle.getAttribute("aria-label") === "Navigation", navToggle.getAttribute("aria-label"));
check("the drawer has its own way out", !!navClose && navClose.getAttribute("aria-label") === "Close navigation");
check("the drawer starts closed, hidden and out of the tab order",
  !rootEl.classList.contains("nav-open") && navScrim.hasAttribute("hidden") && navColumn.hasAttribute("inert"));

navToggle.click();
check("the button opens the drawer",
  rootEl.classList.contains("nav-open") && navToggle.getAttribute("aria-expanded") === "true",
  navToggle.getAttribute("aria-expanded"));
check("the scrim comes up with it", !navScrim.hasAttribute("hidden"));
check("the open drawer is a dialog", navColumn.getAttribute("role") === "dialog"
  && navColumn.getAttribute("aria-modal") === "true" && navColumn.getAttribute("aria-label") === "Navigation menu",
  `${navColumn.getAttribute("role")}/${navColumn.getAttribute("aria-modal")}`);
check("the page behind it cannot be tabbed into",
  mainEl.hasAttribute("inert") && barEl.hasAttribute("inert"),
  `${mainEl.hasAttribute("inert")}/${barEl.hasAttribute("inert")}`);
check("the open drawer itself is reachable", !navColumn.hasAttribute("inert"));
check("focus lands on the close button", document.activeElement === navClose,
  document.activeElement?.id || document.activeElement?.className || "(none)");

// Tab is wrapped: from the last stop it returns to the first
const stops = [...navColumn.querySelectorAll('a[href], button:not([disabled]), input:not([disabled])')]
  .filter((el) => dom.window.getComputedStyle(el).display !== "none");
const lastStop = stops[stops.length - 1];
lastStop.focus();
document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
check("Tab wraps from the last stop to the first", document.activeElement === stops[0],
  document.activeElement?.id || document.activeElement?.className || "(none)");

document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
check("Escape closes the drawer",
  !rootEl.classList.contains("nav-open") && navScrim.hasAttribute("hidden") && !mainEl.hasAttribute("inert"));
check("closing clears the dialog role", !navColumn.hasAttribute("role") && !navColumn.hasAttribute("aria-modal"));
check("closing puts the drawer back out of the tab order", navColumn.hasAttribute("inert"));
check("Escape returns focus to the button", document.activeElement === navToggle,
  document.activeElement?.id || "(none)");

navToggle.click();
navScrim.click();
check("a tap on the scrim closes it too", !rootEl.classList.contains("nav-open") && !mainEl.hasAttribute("inert"));

navToggle.click();
navClose.click();
check("the drawer's close button closes it",
  !rootEl.classList.contains("nav-open") && document.activeElement === navToggle);

navToggle.click();
sourceBtns[2].click();
check("choosing a source dismisses the drawer", !rootEl.classList.contains("nav-open"));
check("the chosen source is the only pressed one",
  sourceBtns[2].getAttribute("aria-pressed") === "true"
  && sourceBtns.filter((b) => b.getAttribute("aria-pressed") === "true").length === 1,
  sourceBtns.filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.source).join(","));

// the rail's tooltip is built by app.js and positioned from the row
const ytRow = document.querySelector('.nav-item[data-source="youtube"]');
ytRow.dispatchEvent(new dom.window.Event("pointerenter"));
const tip = document.getElementById("navTip");
check("hovering a rail row shows its name",
  !!tip && tip.dataset.show === "1" && tip.textContent === "YouTube",
  tip ? `${tip.textContent}/${tip.dataset.show}` : "(no tip)");
check("the tooltip is decoration, not content", tip.getAttribute("aria-hidden") === "true");
ytRow.dispatchEvent(new dom.window.Event("pointerleave"));
check("leaving hides it again", tip.dataset.show === "0");

console.log("source filter");
const ytBtn = document.querySelector('.nav-item[data-source="youtube"]');
const scBtn = document.querySelector('.nav-item[data-source="soundcloud"]');
const allBtn = document.querySelector('.nav-item[data-source="all"]');
check("source nav rendered", !!ytBtn && !!scBtn && !!allBtn);
check("no Demo filter in the sidebar", !document.querySelector('.nav-item[data-source="demo"]'));
ytBtn.click();
check("YouTube filter keeps only YouTube tracks", document.querySelectorAll(".row").length === 2, `${document.querySelectorAll(".row").length} rows`);
check("clicked source becomes active", ytBtn.classList.contains("active") && !allBtn.classList.contains("active"));
scBtn.click();
check("SoundCloud filter narrows to one track", document.querySelectorAll(".row").length === 1, `${document.querySelectorAll(".row").length} rows`);
allBtn.click();
check("All clears the filter", document.querySelectorAll(".row").length === 4 && allBtn.classList.contains("active"));
check("dead placeholder navs removed", document.querySelectorAll("[data-stub]").length === 0);
check("document is branded Sonora", /Sonora$/.test(document.title), document.title);

console.log("rail queue is the list on desktop (table hidden)");
const qItems = () => [...document.querySelectorAll("#queue .q-item")];
const fullQueue = qItems().length;
const navFor = (src) => [...document.querySelectorAll(".nav-item[data-source]")].find((b) => b.dataset.source === src);
navFor("youtube").click();
check("source filter prunes the rail queue too", qItems().length < fullQueue, `${qItems().length} of ${fullQueue}`);
check("filtered rail only shows that source",
  qItems().length === 2 && qItems().every((el) => el.textContent.toLowerCase().includes("youtube")), `${qItems().length} items`);
navFor("all").click();

console.log("lists from the keyboard");
const firstRow = document.querySelector(".row");
check("a row is a real button to a keyboard", firstRow.getAttribute("role") === "button"
  && firstRow.getAttribute("tabindex") === "0");
const queueRows = qItems();
check("a queue item is a real button too",
  queueRows.length > 1 && queueRows.every((el) => el.getAttribute("role") === "button" && el.getAttribute("tabindex") === "0"),
  `${queueRows.filter((el) => el.getAttribute("role") !== "button").length} without a role`);
check("the playing row says so", document.querySelector(".row.active")?.getAttribute("aria-current") === "true");
check("the playing queue item says so", document.querySelector("#queue .q-item.active")?.getAttribute("aria-current") === "true");
check("the meter is hidden without moving the title",
  dom.window.getComputedStyle(document.querySelector("#queue .q-item:not(.active) .q-eq")).visibility === "hidden");

const targetRow = [...document.querySelectorAll(".row")][2];
const beforeIndex = document.querySelector(".row.active")?.dataset.i;
targetRow.focus();
targetRow.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
check("Enter plays the focused row", document.querySelector(".row.active")?.dataset.i === targetRow.dataset.i,
  `${beforeIndex} -> ${document.querySelector(".row.active")?.dataset.i}`);
const queueTarget = [...document.querySelectorAll("#queue .q-item")][1];
queueTarget.focus();
queueTarget.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
check("Space plays the focused queue item, it does not toggle the transport",
  document.querySelector("#queue .q-item.active")?.dataset.i === queueTarget.dataset.i,
  document.querySelector("#queue .q-item.active")?.dataset.i);
allBtn.click();

// no rule may still paint the palette we replaced
const cssText = [...document.styleSheets].map((s) => {
  try { return [...s.cssRules].map((r) => r.cssText).join("\n"); } catch { return ""; }
}).join("\n");
check("the old green accent is gone from the stylesheet", !/30,\s*215,\s*96/.test(cssText)
  && !/#1ed760|#12b981|#0ea5e9/i.test(cssText),
  (cssText.match(/30,\s*215,\s*96|#1ed760|#12b981|#0ea5e9/gi) || []).slice(0, 3).join(" "));
check("every focus ring is the accent", /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\)/.test(cssText));

console.log("beat");
const seekEl = document.getElementById("seek");
const specEl = document.getElementById("seekSpec");
check("the seek bar is drawn in layers, not by the input",
  !!seekEl && !!document.querySelector("#seek .seek-track") && !!document.querySelector("#seek .seek-played")
  && !!document.querySelector("#seek .seek-window"));
check("the spectrum has bars to move", specEl && specEl.children.length === 12,
  specEl ? String(specEl.children.length) : "(none)");
check("the spectrum is decoration, not content",
  document.querySelector("#seek .seek-window").getAttribute("aria-hidden") === "true");
check("the input is still the control, and still named",
  document.getElementById("progress").getAttribute("aria-label") === "Seek");

// the fill follows --p on the wrapper, so the layers can read it
elsProgressSet();
function elsProgressSet() {
  const input = document.getElementById("progress");
  input.value = 420;
  input.dispatchEvent(new dom.window.Event("input"));
}
check("the fill and the drag share one --p", seekEl.style.getPropertyValue("--p") === "42%",
  seekEl.style.getPropertyValue("--p"));
check("the input itself no longer paints a track",
  /\.seek \.slider::-webkit-slider-runnable-track\s*\{\s*background:\s*transparent/.test(cssText));

// the onset detector: a hit is a rise above the rolling average, once, with a cooldown
const st = { avg: 0, last: 0, kick: 0 };
let firedSteady = 0;
for (let i = 0; i < 40; i++) if (dom.window.onsetStep(st, 0.2, i * 16)) firedSteady++;
check("a steady level never counts as a beat", firedSteady === 0, `${firedSteady} fires`);
check("a jump above the average does", dom.window.onsetStep(st, 0.6, 700) === true);
check("the envelope starts at full", st.kick === 1, String(st.kick));
check("the same kick cannot fire twice inside the cooldown", dom.window.onsetStep(st, 0.6, 760) === false);
check("the envelope decays while nothing fires", st.kick > 0 && st.kick < 1, String(st.kick));
let firedSustain = 0;
for (let i = 0; i < 40; i++) if (dom.window.onsetStep(st, 0.6, 900 + i * 16)) firedSustain++;
check("a sustained bassline is not a run of hits", firedSustain === 0, `${firedSustain} fires`);
check("a new hit after the cooldown fires again", dom.window.onsetStep(st, 1.0, 1800) === true);
check("clearing the filter restores the rail", qItems().length === fullQueue, `${qItems().length} vs ${fullQueue}`);
document.getElementById("filterInput").value = "zzzz-no-match";
document.getElementById("filterInput").dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("rail explains an empty filter", /no tracks match/i.test(document.getElementById("queue").textContent),
  document.getElementById("queue").textContent.trim().slice(0, 40));
document.getElementById("filterInput").value = "";
document.getElementById("filterInput").dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("rail comes back when the filter clears", qItems().length === fullQueue);
const target = qItems()[qItems().length - 1];
const wanted = target.dataset.i;
target.click();
check("a rail item still plays on click", document.body.classList.contains("stage-open") && wanted !== undefined);

// ---- metadata line: the "odd card text" regression ------------------------
const { metaLine } = dom.window;
check("metaLine drops an empty artist instead of leaving a bare separator",
  metaLine({ artist: "", source: "TikTok" }) === "TikTok", metaLine({ artist: "", source: "TikTok" }));
check("metaLine keeps a real artist and source",
  metaLine({ artist: "Daft Punk", source: "YouTube" }) === "Daft Punk · YouTube",
  metaLine({ artist: "Daft Punk", source: "YouTube" }));
check("metaLine never repeats source as artist",
  metaLine({ artist: "TikTok", source: "TikTok" }) === "TikTok", metaLine({ artist: "TikTok", source: "TikTok" }));
check("metaLine falls back cleanly when both are missing",
  metaLine({}, "Unknown artist") === "Unknown artist", metaLine({}, "Unknown artist"));

// ---- SEO / AEO invariants -------------------------------------------------
const head = document.head;
const canonical = head.querySelector('link[rel="canonical"]');
check("canonical link is absolute", !!canonical && canonical.href.startsWith("https://sonoraplays.vercel.app"));
check("exactly one h1", document.querySelectorAll("h1").length === 1, `${document.querySelectorAll("h1").length}`);
// read the served markup, not document.title — the player rewrites the tab
// title to "<track> · Sonora" once something plays
const servedTitle = (html.match(/<title>(.*?)<\/title>/) || [, ""])[1].replace(/&amp;/g, "&");
check("served title fits in a SERP and carries the intent",
  servedTitle.length <= 60 && /link/i.test(servedTitle), `${servedTitle.length} chars: ${servedTitle}`);
const descMeta = head.querySelector('meta[name="description"]');
const descLen = descMeta ? descMeta.content.length : 0;
check("description is 80-160 chars", descLen >= 80 && descLen <= 160, `${descLen} chars`);
check("robots meta allows indexing", /index/.test(head.querySelector('meta[name="robots"]')?.content || ""));
// removing this tag silently un-verifies the Search Console property
const gsc = head.querySelector('meta[name="google-site-verification"]');
check("Google site-verification tag is present and non-empty",
  !!gsc && /^[A-Za-z0-9_-]{20,}$/.test(gsc.content), gsc ? gsc.content.slice(0, 8) + "…" : "missing");

const ldNode = document.querySelector('script[type="application/ld+json"]');
let lds = null;
try { lds = JSON.parse(ldNode.textContent); } catch (e) { lds = null; }
check("JSON-LD parses", !!lds);
const graph = lds ? (lds["@graph"] || [lds]) : [];
check("JSON-LD declares the WebApplication", graph.some((n) => n["@type"] === "WebApplication"));
const faqNode = graph.find((n) => n["@type"] === "FAQPage");
check("JSON-LD declares a FAQPage", !!faqNode && faqNode.mainEntity.length >= 4,
  `${faqNode ? faqNode.mainEntity.length : 0} questions`);

// schema text must equal the visible FAQ text, or the markup is a liability
const norm = (t) => String(t).replace(/\s+/g, " ").trim();
const visibleQa = new Map([...document.querySelectorAll("#faq details")].map((d) => [
  norm(d.querySelector("summary").textContent), norm(d.querySelector("p").textContent),
]));
const mismatched = (faqNode?.mainEntity || []).filter((q) =>
  visibleQa.get(norm(q.name)) !== norm(q.acceptedAnswer.text));
check("every FAQPage answer matches the visible copy", mismatched.length === 0,
  mismatched.map((q) => q.name).join(", "));

// crawlable files
for (const [path, needle] of [
  ["/robots.txt", "Sitemap: https://sonoraplays.vercel.app/sitemap.xml"],
  ["/sitemap.xml", "<loc>https://sonoraplays.vercel.app/about</loc>"],
  ["/llms.txt", "# Sonora"],
]) {
  const res = await fetch(`${BASE}${path}`);
  const body = await res.text();
  check(`${path} is served and mentions its reference`, res.ok && body.includes(needle), `${res.status}`);
}
const aboutRes = await fetch(`${BASE}/about`);
const aboutHtml = await aboutRes.text();
check("/about is served", aboutRes.ok, `${aboutRes.status}`);
check("/about has its own canonical and one h1",
  /rel="canonical" href="https:\/\/sonoraplays\.vercel\.app\/about"/.test(aboutHtml)
  && (aboutHtml.match(/<h1/g) || []).length === 1);
// ---- watch mode: platform embeds for links the server cannot fetch ---------
const wt = dom.window.watchTarget;
check("a youtube watch link becomes a nocookie embed",
  wt("https://www.youtube.com/watch?v=dQw4w9WgXcQ").src.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"),
  wt("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
check("youtu.be, shorts and start offsets are understood",
  wt("https://youtu.be/dQw4w9WgXcQ").src.includes("/embed/dQw4w9WgXcQ")
  && wt("https://www.youtube.com/shorts/abc123def45").src.includes("/embed/abc123def45")
  && wt("https://youtu.be/dQw4w9WgXcQ?t=42").src.includes("start=42"));
check("a tiktok video becomes its v2 embed",
  wt("https://www.tiktok.com/@sonoraplays/video/7717657060804021526").src === "https://www.tiktok.com/embed/v2/7717657060804021526",
  wt("https://www.tiktok.com/@sonoraplays/video/7717657060804021526"));
check("instagram reels, vimeo and soundcloud map too",
  wt("https://www.instagram.com/reel/Cx1abc/").src.includes("instagram.com/reel/Cx1abc/embed/")
  && wt("https://vimeo.com/123456789").src === "https://player.vimeo.com/video/123456789"
  && wt("https://soundcloud.com/a/b").src.startsWith("https://w.soundcloud.com/player/"));
check("a link with no platform player maps to nothing",
  wt("https://example.com/watch?v=abc") === null && wt("not a url") === null && wt("") === null);

const watchBtn = document.getElementById("watchBtn");
const stageEmbed = document.getElementById("stageEmbed");
check("the watch affordance is hidden until the link qualifies",
  watchBtn.hasAttribute("hidden"));
const input = document.getElementById("urlInput");
input.value = "https://www.tiktok.com/@sonoraplays/video/7717657060804021526";
input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
check("pasting an embeddable link reveals it", !watchBtn.hasAttribute("hidden"));
check("the embed frame is sandboxed and allows fullscreen",
  /allow-scripts/.test(stageEmbed.getAttribute("sandbox") || "")
  && stageEmbed.hasAttribute("allowfullscreen")
  && /fullscreen/.test(stageEmbed.getAttribute("allow") || ""));
// jsdom would try to fetch a real iframe; swap in a stub so the interaction can
// be checked without the network (the attributes above were read from the real one)
const embedStub = document.createElement("div");
embedStub.id = "stageEmbed";
stageEmbed.replaceWith(embedStub);
watchBtn.click();
check("watch mode loads the platform embed",
  embedStub.src === "https://www.tiktok.com/embed/v2/7717657060804021526"
  && !embedStub.hidden, embedStub.src);
check("the embed lives inside the card, not the artwork slot",
  !document.querySelector(".stage-art #stageEmbed"));
check("watch mode marks the page and pauses our audio",
  document.body.classList.contains("watch-mode") && document.getElementById("audio").paused);
check("the card wears the platform mark, not a raw url",
  document.getElementById("watchMarkUse").getAttribute("href") === "#i-tiktok"
  && document.getElementById("watchCard").hidden === false);
check("no url or caption text is printed in watch mode",
  !/tiktok\.com/.test(document.getElementById("watchCard").textContent)
  && /^Watch$/.test(document.getElementById("watchCard").querySelector(".watch-label").textContent),
  document.getElementById("watchCard").textContent.trim().slice(0, 60));
check("the stage body is hidden while the embed plays",
  document.body.classList.contains("watch-mode"));
document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
check("Escape stops the embed instead of leaving it running",
  !document.body.classList.contains("watch-mode") && embedStub.hidden
  && embedStub.src === "about:blank", embedStub.src);
check("the card offers the way out to the platform itself",
  document.getElementById("watchOpen").getAttribute("href")
  === "https://www.tiktok.com/@sonoraplays/video/7717657060804021526"
  && /TikTok/.test(document.getElementById("watchOpen").getAttribute("aria-label")));
check("leaving hides the card again", (() => {
  document.getElementById("watchExit").click();
  return document.getElementById("watchCard").hidden === true
    && !document.body.classList.contains("watch-mode");
})());

// ---- Watch mode must survive the hero collapsing ---------------------------
// On a phone the hero (and the paste-time Watch button inside it) is gone once
// a track plays. The stage has to carry its own way into the platform player.
console.log("watch mode from the stage");
const stageWatch = document.getElementById("stageWatch");
check("the stage carries its own Watch control", !!stageWatch);
check("it stays hidden when the track has no platform player",
  stageWatch.hasAttribute("hidden"), stageWatch.getAttribute("data-url") || "(none)");

// a track that really did come from a platform link, so this exercises the same
// path a phone takes: submit → stage opens → Watch is there and names TikTok
urlInput.value = "https://www.tiktok.com/@sonoraplays/video/7717657060804021526";
urlForm.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
await new Promise((r) => setTimeout(r, 30));
check("an embeddable track reveals the stage Watch control",
  !stageWatch.hasAttribute("hidden"), stageWatch.getAttribute("data-url") || "(none)");
check("the control names the platform it will open",
  /TikTok/.test(stageWatch.getAttribute("aria-label") || ""), stageWatch.getAttribute("aria-label"));

stageWatch.click();
check("the stage Watch button opens the platform player", document.body.classList.contains("watch-mode"));
check("the embed is the TikTok one",
  String(embedStub.src || "").includes("tiktok.com/embed/v2/"), String(embedStub.src));
document.getElementById("watchExit").click();
check("leaving watch mode from the stage restores the player",
  !document.body.classList.contains("watch-mode"));

// the paste-time button was the only route on a phone, so it also needs a real
// touch target — asserted from the stylesheet, since jsdom has no pointer media
const css = (await import("node:fs")).readFileSync(new URL("../../static/styles.css", import.meta.url), "utf8");
check("the watch affordances get a 44px touch target on a coarse pointer",
  /@media \(pointer: coarse\)[\s\S]{0,400}?min-height: 44px/.test(css));

// ---- the health endpoint must expose what breaks first ---------------------
const healthJson = await (await fetch(`${BASE}/api/health`)).json();
check("/api/health reports the yt-dlp version and impersonation support",
  typeof healthJson.ytdlp === "string" && typeof healthJson.impersonate === "boolean",
  JSON.stringify(healthJson));

// ---- the account behind the app (@sonoraplays) ----------------------------
const followLinks = [...document.querySelectorAll('a[href="https://www.tiktok.com/@sonoraplays"]')];
check("the account is linked from the app", followLinks.length >= 1, `${followLinks.length}`);
const sideFollow = document.querySelector(".side-foot a[href*='tiktok.com/@sonoraplays']");
check("the follow link sits with the theme switch, not the source filters",
  !!sideFollow && !sideFollow.closest("nav"));
check("outbound links open safely and claim identity",
  followLinks.every((a) => a.target === "_blank"
    && (a.getAttribute("rel") || "").includes("noopener")
    && (a.getAttribute("rel") || "").includes("me")));
const ldJson = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
const org = ldJson["@graph"].find((n) => n["@type"] === "Organization");
check("structured data names the account as the same entity",
  !!org && (org.sameAs || []).includes("https://www.tiktok.com/@sonoraplays"));
check("the site footer carries the account, inside the page column",
  !!document.querySelector(".page-docs .page-foot a[href*='tiktok.com/@sonoraplays']"));
check("the TikTok mark exists as a sprite symbol",
  !!document.querySelector("#i-tiktok path, symbol#i-tiktok path"));
check("the follow row uses the real mark, on its own badge",
  document.querySelector(".side-foot .side-link .src-chip.social-tiktok use")?.getAttribute("href") === "#i-tiktok");
check("the footer credit carries the mark too",
  document.querySelector(".page-foot a[href*='tiktok.com/@sonoraplays'] use")?.getAttribute("href") === "#i-tiktok");
check("the badge is not styled like a source filter",
  !document.querySelector(".side-foot .src-chip.social-tiktok").classList.contains("tiktok"));
check("/about credits the account",
  /tiktok\.com\/@sonoraplays/.test(aboutHtml));

const iconRes = await fetch(`${BASE}/static/img/icon-192.png`);
check("manifest icon is reachable", iconRes.ok, `${iconRes.status}`);
const manifestRes = await fetch(`${BASE}/manifest.webmanifest`);
check("web manifest is served as JSON", manifestRes.ok && /icons/.test(await manifestRes.text()), `${manifestRes.status}`);

// ---- capture modes (?reel / ?clean / ?safe) -------------------------------
const reelErrors = [];
const vc2 = new VirtualConsole();
vc2.on("jsdomError", (e) => reelErrors.push(e.message));
const reelDom = new JSDOM(html, {
  url: `${BASE}/?reel=1`,
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
  virtualConsole: vc2,
});
await new Promise((res) => {
  if (reelDom.window.document.readyState === "complete") res();
  else reelDom.window.addEventListener("load", res);
});
const rw = reelDom.window, rd = rw.document;
check("?reel=1 puts the page in reel mode", rd.body.classList.contains("reel-mode"));
check("reel surface exists and starts empty", rd.getElementById("reelTitle")?.textContent === "Paste a link",
  rd.getElementById("reelTitle")?.textContent);
check("reel bars are generated", rd.getElementById("reelBars")?.childElementCount === 24,
  `${rd.getElementById("reelBars")?.childElementCount} bars`);
check("reel tag carries the domain", /sonoraplays\.vercel\.app/.test(rd.querySelector(".reel-tag")?.textContent || ""));
check("poster export is exposed", typeof rw.savePoster === "function");
check("guide starts hidden", !rd.body.classList.contains("show-safe"));
rw.dispatchEvent(new rw.KeyboardEvent("keydown", { key: "g" }));
check("G shows the safe-zone guide", rd.body.classList.contains("show-safe"));
rw.dispatchEvent(new rw.KeyboardEvent("keydown", { key: "c" }));
check("C adds clean capture", rd.body.classList.contains("clean-mode"));
rw.dispatchEvent(new rw.KeyboardEvent("keydown", { key: "Escape" }));
check("Escape leaves reel mode", !rd.body.classList.contains("reel-mode"));
check("no errors in the capture-mode page", reelErrors.length === 0, reelErrors.join(" | "));
reelDom.window.close();

const cleanHtml = await (await fetch(`${BASE}/?clean=1&safe=1`)).text();
const cleanDom = new JSDOM(cleanHtml.replace(/<link[^>]*fonts\.(googleapis|gstatic)[^>]*>/g, ""), {
  url: `${BASE}/?clean=1&safe=1`,
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
});
await new Promise((res) => {
  if (cleanDom.window.document.readyState === "complete") res();
  else cleanDom.window.addEventListener("load", res);
});
check("?clean=1 and ?safe=1 apply both flags",
  cleanDom.window.document.body.classList.contains("clean-mode")
  && cleanDom.window.document.body.classList.contains("show-safe"));
cleanDom.window.close();

// ---- video surfaces -------------------------------------------------------
const stageVideo = document.getElementById("stageVideo");
const reelVideo = document.getElementById("reelVideo");
// jsdom has no HTMLMediaElement.muted IDL property, but the attribute parses
check("stage has a muted inline video surface",
  !!stageVideo && stageVideo.hasAttribute("muted") && stageVideo.hasAttribute("playsinline"),
  stageVideo ? stageVideo.outerHTML.slice(0, 60) : "missing");
check("reel has its own video surface", !!reelVideo && reelVideo.hasAttribute("muted"));
check("video lookup is wired", typeof dom.window.ensureVideo === "function");
check("no video is attached without a resolved stream",
  !stageVideo.classList.contains("on") && !stageVideo.getAttribute("src"));
check("covers opt out of the referer that hotlink-protected CDNs reject",
  stageVideo.closest(".stage-art").querySelector("img")?.getAttribute("referrerpolicy") === "no-referrer"
  && document.getElementById("reelCover")?.getAttribute("referrerpolicy") === "no-referrer");
check("queue covers carry the same policy",
  /referrerpolicy="no-referrer"/.test(dom.window.coverFor({ cover: "https://cdn.example/x.jpg" }, "r-cover") || ""));
check("video can be switched off entirely", typeof dom.window.videoDisabled === "function");
// a stream that fails must stay failed — no retry loop, no black box
const vEl = document.createElement("video");
vEl.dataset.attached = "https://cdn.example/dead.mp4";
check("dead streams are remembered", (() => {
  dom.window.videoDead().add("https://cdn.example/dead.mp4");
  return dom.window.videoDead().has("https://cdn.example/dead.mp4");
})());
const badRes = await fetch(`${BASE}/api/video?url=not-a-link`);
check("/api/video rejects a non-http url", badRes.status === 400, `${badRes.status}`);
const videoJson = await (await fetch(`${BASE}/api/video?url=https%3A%2F%2Fexample.com%2Fnope`)).json();
check("/api/video answers with a null stream instead of failing the player",
  videoJson && videoJson.ok === true && videoJson.video_url === null, JSON.stringify(videoJson).slice(0, 60));
check("/api/video reports proxy fields", "proxy_url" in videoJson && "requires_proxy" in videoJson);

// the proxy must not be usable as an open relay
const blocked = await fetch(`${BASE}/api/stream?url=${encodeURIComponent("https://example.com/video.mp4")}`);
check("/api/stream refuses hosts outside the CDN allowlist", blocked.status === 403, `${blocked.status}`);
const malformed = await fetch(`${BASE}/api/stream?url=not-a-url`);
check("/api/stream rejects a malformed url", malformed.status === 400, `${malformed.status}`);
check("video entries carry a proxy slot", typeof dom.window.videoEntryFor === "function");

// ---------------------------------------------------------------------------
// artwork: the well must show the picture, and must survive a CDN that refuses
// the browser (TikTok) by retrying through our own proxy
// ---------------------------------------------------------------------------
console.log("artwork");
document.body.classList.add("stage-open");
const stageArt = document.getElementById("stageArt");
document.querySelectorAll(".row")[0].click();
await new Promise((r) => setTimeout(r, 20));

check("the well gets a picture once a track is painted", !!stageArt.getAttribute("src"), stageArt.getAttribute("src") || "(none)");
check("the empty state carries the platform mark, not a note glyph",
  !!document.querySelector(".stage-art .cover-fallback svg"), document.querySelector(".stage-art .cover-fallback")?.innerHTML?.slice(0, 40) || "(empty)");

// the first failure must go through /api/art rather than giving up
stageArt.dispatchEvent(new dom.window.Event("error"));
const retried = stageArt.getAttribute("src") || "";
check("a blocked image retries through /api/art", retried.startsWith("/api/art?page="), retried || "(none)");

// and a second failure settles into the empty state instead of looping
stageArt.dispatchEvent(new dom.window.Event("error"));
check("the retry happens once, then the well settles", !stageArt.getAttribute("src"), stageArt.getAttribute("src") || "(none)");

// the API half: an open relay is refused, an unsigned request is not guessed at
const artBlocked = await fetch(`${BASE}/api/art?img=${encodeURIComponent("https://169.254.169.254/latest/meta-data")}`);
check("/api/art refuses hosts outside the artwork allowlist", artBlocked.status === 403, `${artBlocked.status}`);
const artNothing = await fetch(`${BASE}/api/art`);
check("/api/art 4xx when there is nothing to fetch", artNothing.status >= 400 && artNothing.status < 500, `${artNothing.status}`);
const artBad = await fetch(`${BASE}/api/art?img=not-a-url`);
check("/api/art rejects a malformed image url", artBad.status === 400, `${artBad.status}`);
// an artwork problem must never become a broken player: either the bytes come
// back, or the browser is sent to the CDN itself
const artFallback = await fetch(`${BASE}/api/art?img=${encodeURIComponent("https://i1.sndcdn.com/artworks-test.jpg")}`, { redirect: "manual" });
check("/api/art answers with bytes or a redirect, never an error",
  artFallback.status === 200 || artFallback.status === 302, `${artFallback.status}`);

check("no page errors after interaction", pageErrors.length === 0, pageErrors.join(" | "));

if (failures) {
  console.error(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("\nAll checks passed ✅");
dom.window.close();
