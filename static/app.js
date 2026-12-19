/* Sonora — player logic, queue rendering, link extraction */
"use strict";

// ---------------------------------------------------------------- state
const SOURCE_CLASS = {
  tiktok: "tiktok", instagram: "instagram", youtube: "youtube",
  x: "x", twitter: "x", soundcloud: "soundcloud",
};

const state = {
  tracks: [],
  index: 0,
  shuffle: false,
  repeat: 0, // 0 off, 1 all, 2 one
  liked: new Set(),
  seeking: false,
  filter: "",
  sourceFilter: "all",
  sleepMinutes: 0,
};

// ---------------------------------------------------------------- helpers
const $ = (sel) => document.querySelector(sel);
const audio = $("#audio");

const els = {
  rows: $("#rows"), queue: $("#queue"), count: $("#countLabel"),
  form: $("#urlForm"), input: $("#urlInput"), extractBtn: $("#extractBtn"),
  status: $("#status"), toast: $("#toast"),
  playBtn: $("#playBtn"), playIcon: $("#playIcon"), pauseIcon: $("#pauseIcon"),
  prevBtn: $("#prevBtn"), nextBtn: $("#nextBtn"),
  shuffleBtn: $("#shuffleBtn"), repeatBtn: $("#repeatBtn"),
  progress: $("#progress"), curTime: $("#curTime"), durTime: $("#durTime"),
  volume: $("#volume"), muteBtn: $("#muteBtn"), volIcon: $("#volIcon"),
  nowCoverImg: $("#nowCoverImg"), nowTitle: $("#nowTitle"), nowArtist: $("#nowArtist"),
  likeBtn: $("#likeBtn"), eq: $("#eq"), filterInput: $("#filterInput"),
  clearBtn: $("#clearBtn"),
  player: $(".player"),
  cardCover: $("#cardCover"), cardTitle: $("#cardTitle"),
  cardArtist: $("#cardArtist"), cardBar: $("#cardBar"),
  stage: $("#stage"), stageArt: $("#stageArt"), stageTitle: $("#stageTitle"),
  stageMeta: $("#stageMeta"), stageSrcPill: $("#stageSrcPill"), stageSrcText: $("#stageSrcText"),
  stageClose: $("#stageClose"), stageProgress: $("#stageProgress"),
  stageCur: $("#stageCur"), stageRem: $("#stageRem"),
  stagePlay: $("#stagePlay"), stagePlayIcon: $("#stagePlayIcon"), stagePauseIcon: $("#stagePauseIcon"),
  stagePrev: $("#stagePrev"), stageNext: $("#stageNext"),
  stageVolume: $("#stageVolume"), stageMute: $("#stageMute"), stageVolIcon: $("#stageVolIcon"),
  stageShuffle: $("#stageShuffle"), stageRepeat: $("#stageRepeat"), stageLike: $("#stageLike"),
  stageAmbient: $("#stageAmbient"), stageWave: $("#stageWave"),
  sleepBtn: $("#sleepBtn"), sleepLabel: $("#sleepLabel"),
  focusBtn: $("#focusBtn"), focusLabel: $("#focusLabel"), stageExpand: $("#stageExpand"),
  sideToggle: $("#sideToggle"),
  stageWaveBars: $("#stageWaveBars"), stageWaveFill: $("#stageWaveFill"),
  themeBtn: $("#themeBtn"), themeLabel: $("#themeLabel"),
  themeIconSun: $("#themeIconSun"), themeIconMoon: $("#themeIconMoon"),
};

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function srcClass(source) {
  const key = String(source || "").toLowerCase();
  for (const k of Object.keys(SOURCE_CLASS)) if (key.includes(k)) return SOURCE_CLASS[k];
  return "";
}

function metaLine(t, fallback = "") {
  /* "artist · source" with the duplicates and empties removed — a cleaned
     TikTok link has no artist at all, and must not render " · TikTok". */
  const artist = String(t.artist || "").trim();
  const source = String(t.source || "").trim();
  const parts = [];
  if (artist) parts.push(artist);
  if (source && source.toLowerCase() !== artist.toLowerCase()) parts.push(source);
  return parts.join(" · ") || fallback;
}

function badgeClass(source) {
  const c = srcClass(source);
  return c ? `badge ${c}` : "badge";
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function coverFor(t, cls) {
  if (t.cover) return `<img class="${cls}" src="${esc(t.cover)}" alt="" loading="lazy">`;
  return `<span class="${cls}" style="display:grid;place-items:center;background:linear-gradient(135deg,#243044,#141a26);color:rgba(244,244,246,.5)">♪</span>`;
}

let toastTimer = null;
function toast(msg, kind = "") {
  els.toast.textContent = msg;
  els.toast.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 4200);
}

function setStatus(kind, msg) {
  els.status.className = `status ${kind}`;
  els.status.textContent = msg;
}

// ---------------------------------------------------------------- storage
function saveExtracted() {
  try {
    localStorage.setItem("sonora.extracted", JSON.stringify(state.tracks));
  } catch { /* storage unavailable (private mode / iframe) — fine */ }
}

function loadExtracted() {
  try {
    const raw = localStorage.getItem("sonora.extracted");
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((t) => t && t.audio && t.title) : [];
  } catch { return []; }
}

// ---------------------------------------------------------------- rendering
function sourceMatches(source, key) {
  if (key === "all") return true;
  const s = String(source || "").toLowerCase();
  if (key === "x") return s === "x" || s.startsWith("twitter");
  return s.includes(key);
}

function visibleTracks() {
  const f = state.filter.trim().toLowerCase();
  return state.tracks
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => sourceMatches(t.source, state.sourceFilter))
    .filter(({ t }) =>
      !f ||
      t.title.toLowerCase().includes(f) ||
      (t.artist || "").toLowerCase().includes(f) ||
      (t.source || "").toLowerCase().includes(f));
}

function renderRows() {
  const list = visibleTracks();
  if (!list.length) {
    els.rows.innerHTML = `<p style="padding:26px 16px;color:var(--muted-2);font-size:13.5px">
      ${state.filter ? "No tracks match your search." : "Nothing here yet — paste a link above to get started."}</p>`;
    return;
  }
  els.rows.innerHTML = list.map(({ t, i }, visIdx) => {
    const active = i === state.index;
    return `
    <div class="row ${active ? "active" : ""}" data-i="${i}" style="--i:${visIdx}" role="button" tabindex="0">
      <span class="r-idx">
        <span class="num">${i + 1}</span>
        <svg class="ic hover-play" style="width:14px;height:14px"><use href="#i-play"/></svg>
        <span class="eq-mini"><i></i><i></i><i></i></span>
      </span>
      ${coverFor(t, "r-thumb")}
      <span class="r-text">
        <span class="r-title">${esc(t.title)}</span>
        <span class="r-artist">${esc(t.artist || "")}</span>
      </span>
      <span class="r-src"><span class="${badgeClass(t.source)}">${esc(t.source || "Web")}</span></span>
      <span class="r-dur">${t.duration ? fmt(t.duration) : "–:––"}</span>
      <span class="r-acts">
        <button class="icon-btn like ${state.liked.has(t.id) ? "on" : ""}" data-like="${t.id}" aria-label="Like">
          <svg class="ic"><use href="#i-heart"/></svg>
        </button>
        ${t.id.startsWith("d") ? "" : `
        <button class="icon-btn remove" data-remove="${t.id}" aria-label="Remove" title="Remove">
          <svg class="ic"><use href="#i-x"/></svg>
        </button>`}
      </span>
    </div>`;
  }).join("");
}

function paintCount() {
  const n = state.tracks.length;
  els.count.textContent = `${n} track${n === 1 ? "" : "s"}`;
}

function renderQueue() {
  paintCount();
  const list = visibleTracks();
  if (!list.length) {
    const filtered = state.sourceFilter !== "all" || state.filter.trim();
    els.queue.innerHTML = `<p style="color:var(--muted-2);font-size:12.5px;padding:8px 6px">${
      filtered ? "No tracks match this filter." : "Queue is empty."}</p>`;
    return;
  }
  els.queue.innerHTML = list.map(({ t, i }, visIdx) => {
    const active = i === state.index;
    return `
    <div class="q-item ${active ? "active" : ""}" data-i="${i}" style="--i:${visIdx}">
      ${coverFor(t, "q-cover")}
      <span class="q-meta">
        <span class="q-title">${esc(t.title)}</span>
        <span class="q-sub">${esc(metaLine(t))}</span>
      </span>
      <span class="q-eq"><i></i><i></i><i></i></span>
    </div>`;
  }).join("");
}

function renderMeta() {
  const t = state.tracks[state.index];
  if (!t) return;
  paintCount();
  els.nowTitle.textContent = t.title;
  els.nowArtist.textContent = metaLine(t, "Unknown artist");
  // cover
  const img = els.nowCoverImg;
  img.classList.remove("loaded");
  if (t.cover) {
    img.onload = () => img.classList.add("loaded");
    img.onerror = () => { img.removeAttribute("src"); };
    img.src = t.cover;
    if (img.complete && img.naturalWidth) img.classList.add("loaded");
  } else img.removeAttribute("src");

  // large artwork card in the right panel
  els.cardTitle.textContent = t.title;
  els.cardArtist.textContent = metaLine(t, "Unknown artist");
  const card = els.cardCover;
  card.classList.remove("loaded");
  if (t.cover) {
    card.onload = () => card.classList.add("loaded");
    card.onerror = () => card.removeAttribute("src");
    card.src = t.cover;
    if (card.complete && card.naturalWidth) card.classList.add("loaded");
  } else card.removeAttribute("src");

  els.likeBtn.classList.toggle("liked", state.liked.has(t.id));
  document.title = `${t.title} · Sonora`;
}

function render() {
  renderRows();
  renderQueue();
  renderMeta();
  syncTransportUI();
}

// ---------------------------------------------------------------- playback
function playIndex(i, { autoplay = true } = {}) {
  if (!state.tracks.length) return;
  state.index = ((i % state.tracks.length) + state.tracks.length) % state.tracks.length;
  const t = state.tracks[state.index];
  audio.src = t.audio;
  audio.load();
  ensureAnalyser();
  if (autoplay) {
    audio.play().catch((e) => {
      // surface WHY playback failed instead of failing silently
      updatePlayUI(false);
      const reason = e ? (e.message || e.name || "unknown error") : "unknown error";
      toast(`Playback didn't start: ${reason}`, "err");
    });
  }
  render();
  setStage(true);
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist || "",
        album: "Sonora", artwork: t.cover ? [{ src: t.cover, sizes: "512x512" }] : [],
      });
    } catch { /* unsupported */ }
  }
}

function togglePlay() {
  buzz(10);
  if (!audio.src) { playIndex(state.index); return; }
  if (audio.paused) {
    setStage(true);
    audio.play().catch((e) => toast(`Can't play this stream: ${e.message}`, "err"));
  } else audio.pause();
}

function nextIndex(dir = 1) {
  if (state.shuffle && state.tracks.length > 1) {
    let n = state.index;
    while (n === state.index) n = Math.floor(Math.random() * state.tracks.length);
    return n;
  }
  return (state.index + dir + state.tracks.length) % state.tracks.length;
}

function updatePlayUI(playing) {
  // NOTE: `hidden` is an HTMLElement IDL property — assigning it to an <svg>
  // creates a dead JS expando and never changes the attribute (that bug made
  // the play button look dead). toggleAttribute works on any Element.
  els.playIcon.toggleAttribute("hidden", playing);
  els.pauseIcon.toggleAttribute("hidden", !playing);
  els.playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
  els.stagePlayIcon.toggleAttribute("hidden", playing);
  els.stagePauseIcon.toggleAttribute("hidden", !playing);
  els.stagePlay.setAttribute("aria-label", playing ? "Pause" : "Play");
  document.body.classList.toggle("paused", !playing);
  document.body.classList.toggle("playing", playing);
  if (playing) { ensureAnalyser(); if (analyser) startLevels(); }
  else stopLevels();
}

function updateProgressUI() {
  const dur = audio.duration || state.tracks[state.index]?.duration || 0;
  const cur = audio.currentTime || 0;
  const pct = dur ? (cur / dur) * 100 : 0;
  if (!state.seeking) {
    els.progress.value = Math.round(pct * 10);
    els.progress.style.setProperty("--p", `${pct}%`);
    els.stageProgress.value = Math.round(pct * 10);
    els.stageProgress.style.setProperty("--p", `${pct}%`);
    if (els.stageWave) els.stageWave.style.setProperty("--p", `${pct}%`);
  }
  els.curTime.textContent = fmt(cur);
  els.durTime.textContent = fmt(dur);
  els.stageCur.textContent = fmt(cur);
  els.stageRem.textContent = `-${fmt(Math.max(0, dur - cur))}`;
  if (els.cardBar) els.cardBar.style.width = `${dur ? (cur / dur) * 100 : 0}%`;
}

// ---------------------------------------------------------------- events: transport
els.playBtn.addEventListener("click", togglePlay);
function prevTrack() {
  buzz(6);
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  playIndex(nextIndex(-1));
}
function nextTrack() {
  buzz(6);
  if (state.repeat === 2) { audio.currentTime = 0; return; }
  playIndex(nextIndex(1));
}
els.prevBtn.addEventListener("click", prevTrack);
els.nextBtn.addEventListener("click", nextTrack);

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  syncTransportUI();
  toast(state.shuffle ? "Shuffle on" : "Shuffle off");
}
function cycleRepeat() {
  state.repeat = (state.repeat + 1) % 3;
  syncTransportUI();
  toast(["Repeat off", "Repeat all", "Repeat one"][state.repeat]);
}
function toggleLike() {
  const t = state.tracks[state.index];
  if (!t) return;
  buzz(12);
  if (state.liked.has(t.id)) state.liked.delete(t.id);
  else state.liked.add(t.id);
  syncTransportUI();
  renderRows();
}
els.shuffleBtn.addEventListener("click", toggleShuffle);
els.repeatBtn.addEventListener("click", cycleRepeat);
els.likeBtn.addEventListener("click", toggleLike);

// progress / seek
// `change` is what a finished drag AND a keyboard arrow press both fire, so the
// commit must not depend on a pointerdown flag — that flag is only there to stop
// timeupdate from yanking the thumb back while a finger is down.
const seekTo = (input) => {
  state.seeking = false;
  const dur = Number(audio.duration) || 0;
  if (dur > 0) audio.currentTime = (Number(input.value) / 1000) * dur;
};
els.progress.addEventListener("pointerdown", () => (state.seeking = true));
els.progress.addEventListener("input", () => {
  state.seeking = true;
  const pct = els.progress.value / 10;
  els.progress.style.setProperty("--p", `${pct}%`);
  const dur = Number(audio.duration) || 0;
  if (dur > 0) els.curTime.textContent = fmt((pct / 100) * dur);
});
els.progress.addEventListener("change", () => seekTo(els.progress));
// a cancelled or off-window drag must not freeze the progress bar forever
window.addEventListener("pointerup", () => { state.seeking = false; });
window.addEventListener("pointercancel", () => { state.seeking = false; });
window.addEventListener("blur", () => { state.seeking = false; });

// volume
function paintVolume() {
  const pct = audio.muted ? 0 : Math.round((audio.volume || 0) * 100);
  els.volume.style.setProperty("--p", `${pct}%`);
  els.stageVolume.style.setProperty("--p", `${pct}%`);
  const icon = audio.muted || audio.volume === 0 ? "#i-mute" : "#i-vol";
  els.volIcon.querySelector("use").setAttribute("href", icon);
  els.stageVolIcon.querySelector("use").setAttribute("href", icon);
}
function applyVolume() {
  const v = Number(els.volume.value) / 100;
  audio.volume = v;
  audio.muted = v === 0;
  if (els.stageVolume.value !== els.volume.value) els.stageVolume.value = els.volume.value;
  paintVolume();
}
els.volume.addEventListener("input", applyVolume);
els.muteBtn.addEventListener("click", () => {
  audio.muted = !audio.muted;
  // unmuting while the slider sits at 0 would stay silent — restore an audible level
  if (!audio.muted && audio.volume === 0) {
    audio.volume = 0.6;
    els.volume.value = 60;
    els.stageVolume.value = 60;
  }
  paintVolume();
});

// audio element events
audio.addEventListener("timeupdate", updateProgressUI);
audio.addEventListener("loadedmetadata", updateProgressUI);
audio.addEventListener("play", () => updatePlayUI(true));
audio.addEventListener("pause", () => updatePlayUI(false));
audio.addEventListener("ended", () => {
  if (state.repeat === 2) { audio.currentTime = 0; audio.play(); return; }
  const last = state.index === state.tracks.length - 1;
  if (last && state.repeat === 0 && !state.shuffle) { updatePlayUI(false); return; }
  playIndex(nextIndex(1));
});
audio.addEventListener("error", () => {
  if (!audio.src) return;
  toast("Stream expired or blocked — re-paste the link to refresh it.", "err");
  updatePlayUI(false);
});

// ---------------------------------------------------------------- events: rows / queue
function bindListClick(container) {
  container.addEventListener("click", (e) => {
    const likeBtn = e.target.closest("[data-like]");
    if (likeBtn) {
      e.stopPropagation();
      const id = likeBtn.dataset.like;
      if (state.liked.has(id)) state.liked.delete(id); else state.liked.add(id);
      renderRows();
      renderMeta();
      return;
    }
    const rmBtn = e.target.closest("[data-remove]");
    if (rmBtn) {
      e.stopPropagation();
      removeTrack(rmBtn.dataset.remove);
      return;
    }
    const row = e.target.closest("[data-i]");
    if (row) playIndex(Number(row.dataset.i));
  });
}
bindListClick(els.rows);
bindListClick(els.queue);

function removeTrack(id) {
  const idx = state.tracks.findIndex((t) => t.id === id);
  if (idx < 0) return;
  const removingCurrent = idx === state.index;
  const wasPlaying = !audio.paused;
  state.tracks.splice(idx, 1);
  if (!state.tracks.length) {
    audio.pause(); audio.removeAttribute("src");
    state.index = 0;
  } else if (removingCurrent) {
    state.index = Math.min(idx, state.tracks.length - 1);
    playIndex(state.index, { autoplay: wasPlaying });
  } else if (idx < state.index) {
    state.index -= 1;
  }
  saveExtracted();
  render();
}

els.clearBtn.addEventListener("click", () => {
  const before = state.tracks.length;
  state.tracks = state.tracks.filter((t) => t.id.startsWith("d"));
  if (state.index >= state.tracks.length) state.index = 0;
  saveExtracted();
  render();
  toast(before > state.tracks.length ? "Removed extracted tracks" : "Nothing to clear");
});

// filter
els.filterInput.addEventListener("input", () => {
  state.filter = els.filterInput.value;
  renderRows();
  renderQueue();
});

// the one button on the right of the field: "Paste" while it is empty, "Play" once
// a link is in it — so a copied link is one tap away without a second control
function syncPrimary() {
  const hasLink = els.input.value.trim().length > 0;
  els.extractBtn.classList.toggle("is-paste", !hasLink);
  const label = els.extractBtn.querySelector(".btn-label");
  if (label && !els.extractBtn.classList.contains("busy")) label.textContent = hasLink ? "Play" : "Paste";
  els.extractBtn.setAttribute("aria-label", hasLink ? "Play the pasted link" : "Paste a link from the clipboard");
}
els.input.addEventListener("input", syncPrimary);

async function pasteFromClipboard() {
  try {
    if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error("clipboard unavailable");
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) {
      setStatus("info", "The clipboard is empty — copy a link first");
      els.input.focus();
      return;
    }
    els.input.value = text;
    syncPrimary();
    els.input.focus();
    setStatus("ok", "Link pasted — hit Play");
  } catch {
    // http, iframe policies, or a denied permission: hand it back to the keyboard
    els.input.focus();
    setStatus("info", "Press Ctrl/⌘ + V to paste your link");
    toast("Press Ctrl/⌘ + V to paste");
  }
}

els.extractBtn.addEventListener("click", (e) => {
  if (els.input.value.trim()) return; // there is a link — let the form submit
  e.preventDefault();
  pasteFromClipboard();
});

// ---------------------------------------------------------------- events: extraction
els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = els.input.value.trim();
  if (!url) {
    els.input.focus();
    setStatus("info", "Paste a TikTok / Instagram / YouTube link first");
    return;
  }
  if (!/^https?:\/\//i.test(url)) { setStatus("err", "Links must start with http(s)://"); return; }

  els.extractBtn.disabled = true;
  els.extractBtn.classList.add("busy");
  els.extractBtn.querySelector(".btn-label").textContent = "Extracting…";
  setStatus("info", "Fetching audio from the link…");

  try {
    const res = await fetch(`/api/extract?url=${encodeURIComponent(url)}`);
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok || !data?.ok) {
      const detail = data?.detail || `Request failed (HTTP ${res.status})`;
      throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    }
    const track = {
      id: `x-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      title: data.title || "Untitled",
      artist: data.artist || "",
      source: data.source || "Web",
      duration: data.duration || 0,
      cover: data.thumbnail || null,
      audio: data.audio_url,
      page_url: data.page_url || url,
    };
    state.tracks.push(track);
    saveExtracted();
    setStatus("ok", `Added “${track.title}” — playing now`);
    toast(`Added “${track.title}”`, "ok");
    els.input.value = "";
    syncPrimary();
    playIndex(state.tracks.length - 1);
  } catch (err) {
    setStatus("err", err.message);
    toast(err.message, "err");
  } finally {
    els.extractBtn.disabled = false;
    els.extractBtn.classList.remove("busy");
    syncPrimary();
  }
});

// chips → placeholder preview
document.getElementById("chips").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  els.input.placeholder = `Paste a ${chip.textContent.trim()} link`;
  els.input.focus();
  syncPrimary();
});

// ---------------------------------------------------------------- stage
function syncStage() {
  const t = state.tracks[state.index];
  if (!t) return;
  els.stageTitle.textContent = t.title;
  els.stageMeta.textContent = metaLine(t, "Unknown artist");

  const img = els.stageArt;
  img.classList.remove("loaded");
  if (t.cover) {
    img.onload = () => img.classList.add("loaded");
    img.onerror = () => img.removeAttribute("src");
    img.src = t.cover;
    if (img.complete && img.naturalWidth) img.classList.add("loaded");
  } else img.removeAttribute("src");

  renderWave(t);

  if (t.cover) els.stageAmbient.style.backgroundImage = `url("${t.cover}")`;
  else els.stageAmbient.style.removeProperty("background-image");

  if (t.page_url) {
    els.stageSrcPill.hidden = false;
    els.stageSrcPill.href = t.page_url;
    const openLabel = t.source ? `Open on ${t.source}` : "Open the original link";
    els.stageSrcText.textContent = openLabel;
    els.stageSrcPill.setAttribute("aria-label", openLabel);
    els.stageSrcPill.title = openLabel;
  } else {
    els.stageSrcPill.hidden = true;
    els.stageSrcPill.removeAttribute("href");
  }
}

function syncTransportUI() {
  const t = state.tracks[state.index];
  const liked = t ? state.liked.has(t.id) : false;
  els.shuffleBtn.classList.toggle("on", state.shuffle);
  els.stageShuffle.classList.toggle("on", state.shuffle);
  els.repeatBtn.classList.toggle("on", state.repeat > 0);
  els.stageRepeat.classList.toggle("on", state.repeat > 0);
  const repeatHref = state.repeat === 2 ? "#i-repeat-one" : "#i-repeat";
  els.repeatBtn.querySelector("use").setAttribute("href", repeatHref);
  els.stageRepeat.querySelector("use").setAttribute("href", repeatHref);
  els.likeBtn.classList.toggle("liked", liked);
  els.stageLike.classList.toggle("liked", liked);
}

let stageHome = null; // where the card lives inside the app shell

// ---------------------------------------------------------------- sidebar width
const SIDE_KEY = "sonora-side";

function applySidebar(collapsed) {
  document.documentElement.classList.toggle("side-collapsed", collapsed);
  els.sideToggle.setAttribute("aria-pressed", collapsed ? "true" : "false");
  const label = collapsed ? "Expand sidebar" : "Collapse sidebar";
  els.sideToggle.setAttribute("aria-label", label);
  els.sideToggle.title = label;
  try { localStorage.setItem(SIDE_KEY, collapsed ? "collapsed" : "open"); } catch { /* private mode */ }
}

els.sideToggle.addEventListener("click", () => {
  buzz(8);
  applySidebar(!document.documentElement.classList.contains("side-collapsed"));
});

function setFocus(on) {
  if (on) setStage(true);
  // lift the card out of the app shell so no ancestor can clip, stack or hide it
  if (on && !stageHome && els.stage.parentElement !== document.body) {
    stageHome = { parent: els.stage.parentElement, next: els.stage.nextSibling };
    document.body.appendChild(els.stage);
  } else if (!on && stageHome) {
    if (stageHome.next && stageHome.next.parentNode === stageHome.parent) {
      stageHome.parent.insertBefore(els.stage, stageHome.next);
    } else {
      stageHome.parent.appendChild(els.stage);
    }
    stageHome = null;
  }
  document.body.classList.toggle("focus-mode", on);
  els.focusBtn.setAttribute("aria-pressed", on ? "true" : "false");
  els.focusLabel.textContent = on ? "Exit focus" : "Focus mode";
  els.stageExpand.toggleAttribute("hidden", on);
  els.stageClose.setAttribute("aria-label", on ? "Exit focus mode" : "Back to the paste form");
  els.stageClose.title = on ? "Exit focus" : "Back to paste";
}

function setStage(open) {
  // leaving the stage always leaves focus mode with it
  if (!open && document.body.classList.contains("focus-mode")) setFocus(false);
  document.body.classList.toggle("stage-open", open);
  els.stage.toggleAttribute("hidden", !open);
  // the bottom bar is invisible while the stage owns the transport — keep it
  // out of the tab order too
  els.player.toggleAttribute("inert", open);
  if (open) syncStage();
}

els.stageClose.addEventListener("click", () => {
  if (document.body.classList.contains("focus-mode")) setFocus(false);
  else setStage(false);
});
els.stageExpand.addEventListener("click", () => { buzz(8); setFocus(true); });
els.focusBtn.addEventListener("click", () => {
  buzz(8);
  setFocus(!document.body.classList.contains("focus-mode"));
});
els.stagePlay.addEventListener("click", () => togglePlay());
els.stageShuffle.addEventListener("click", () => toggleShuffle());
els.stageRepeat.addEventListener("click", () => cycleRepeat());
els.stageLike.addEventListener("click", () => toggleLike());
els.stagePrev.addEventListener("click", () => prevTrack());
els.stageNext.addEventListener("click", () => nextTrack());

// the stage seek mirrors the transport slider, so both stay in sync
els.stageProgress.addEventListener("pointerdown", () => (state.seeking = true));
els.stageProgress.addEventListener("input", () => {
  state.seeking = true;
  els.progress.value = els.stageProgress.value;
  els.progress.dispatchEvent(new Event("input"));
  els.stageProgress.style.setProperty("--p", `${els.stageProgress.value / 10}%`);
});
els.stageProgress.addEventListener("change", () => {
  els.progress.value = els.stageProgress.value;
  seekTo(els.stageProgress);
});
els.stageVolume.addEventListener("input", () => {
  els.volume.value = els.stageVolume.value;
  applyVolume();
});
els.stageMute.addEventListener("click", () => els.muteBtn.click());

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (document.body.classList.contains("focus-mode")) setFocus(false);
  else if (document.body.classList.contains("stage-open")) setStage(false);
});

// ---------------------------------------------------------------- audio-reactive stage
const WAVE_BARS = 56;
const waveCache = new Map();
let audioCtx = null, mediaSource = null, analyser = null, freqData = null, levelRaf = 0;

const prefersReducedMotion = () => {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
};
const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* unsupported */ } };
const sameOrigin = (src) => {
  try { return !!src && new URL(src, location.href).origin === location.origin; } catch { return false; }
};

// deterministic pseudo-waveform so the scrubber looks right before decoding
function seededHeights(seedText) {
  let h = 2166136261;
  for (const ch of String(seedText)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const out = [];
  for (let i = 0; i < WAVE_BARS; i++) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    const r = ((h >>> 0) % 1000) / 1000;
    const envelope = 0.55 + 0.45 * Math.sin((i / (WAVE_BARS - 1)) * Math.PI);
    out.push(0.16 + Math.pow(r, 0.85) * 0.84 * envelope);
  }
  return out;
}

function barsMarkup(heights) {
  return heights.map((h) => `<i style="height:${(h * 100).toFixed(1)}%"></i>`).join("");
}

async function decodePeaks(track) {
  if (!audioCtx || !sameOrigin(track.audio)) return null;
  try {
    const res = await fetch(track.audio);
    const buf = await res.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(buf);
    const channel = decoded.getChannelData(0);
    const block = Math.max(1, Math.floor(channel.length / WAVE_BARS));
    const step = Math.max(1, Math.floor(block / 24));
    const peaks = [];
    for (let i = 0; i < WAVE_BARS; i++) {
      let sum = 0, count = 0;
      for (let j = i * block; j < (i + 1) * block; j += step) { sum += Math.abs(channel[j] || 0); count++; }
      peaks.push(count ? sum / count : 0);
    }
    const max = Math.max(...peaks, 0.0001);
    return peaks.map((p) => Math.max(0.14, Math.min(1, p / max)));
  } catch { return null; }
}

function renderWave(track) {
  if (!track || !els.stageWaveBars) return;
  const heights = waveCache.get(track.id) || seededHeights(track.id || track.title || "sonora");
  waveCache.set(track.id, heights);
  els.stageWaveBars.innerHTML = barsMarkup(heights);
  els.stageWaveFill.innerHTML = barsMarkup(heights);

  // upgrade decoration to the real peaks when we can decode the file
  if (sameOrigin(track.audio)) {
    decodePeaks(track).then((peaks) => {
      if (!peaks) return;
      const current = state.tracks[state.index];
      if (!current || current.id !== track.id) return;
      waveCache.set(track.id, peaks);
      els.stageWaveBars.innerHTML = barsMarkup(peaks);
      els.stageWaveFill.innerHTML = barsMarkup(peaks);
    });
  }
}

function ensureAnalyser() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || prefersReducedMotion() || !audio.src || !sameOrigin(audio.src)) return false;
  if (!audioCtx) { try { audioCtx = new Ctx(); } catch { return false; } }
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  // Only route the element through Web Audio once the context is actually running:
  // a suspended context with a MediaElementSource attached would play silence.
  if (!mediaSource && audioCtx.state === "running") {
    try { mediaSource = audioCtx.createMediaElementSource(audio); } catch { return false; }
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;
    mediaSource.connect(analyser);
    analyser.connect(audioCtx.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
  }
  return !!analyser;
}

function paintEq(bass, mid, high) {
  const shape = [bass, (bass + mid) / 2, mid, (mid + high) / 1.7];
  document.querySelectorAll("[data-eq]").forEach((group) => {
    for (let i = 0; i < group.children.length; i++) {
      const v = Math.max(0.12, Math.min(1, shape[i % shape.length]));
      group.children[i].style.height = `${Math.round(v * 100)}%`;
    }
  });
}

function startLevels() {
  if (!analyser || prefersReducedMotion() || document.hidden) return;
  cancelAnimationFrame(levelRaf);
  document.body.classList.add("analyser-on");
  const tick = () => {
    analyser.getByteFrequencyData(freqData);
    let bass = 0, mid = 0, high = 0;
    for (let i = 0; i < freqData.length; i++) {
      const v = freqData[i] / 255;
      if (i < 8) bass += v;
      else if (i < 26) mid += v;
      else high += v;
    }
    bass /= 8; mid /= 18; high /= Math.max(1, freqData.length - 26);
    const level = Math.min(1, (bass * 0.55 + mid * 0.3 + high * 0.15) * 1.4);
    document.body.style.setProperty("--bass", bass.toFixed(3));
    document.body.style.setProperty("--lvl", level.toFixed(3));
    paintEq(bass, mid, high);
    levelRaf = requestAnimationFrame(tick);
  };
  tick();
}

function stopLevels() {
  cancelAnimationFrame(levelRaf);
  levelRaf = 0;
  document.body.classList.remove("analyser-on");
  document.body.style.setProperty("--lvl", "0");
  document.body.style.setProperty("--bass", "0");
  document.querySelectorAll("[data-eq] i").forEach((bar) => bar.style.removeProperty("height"));
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopLevels();
  else if (!audio.paused) startLevels();
});

// lock-screen / headphone buttons
if ("mediaSession" in navigator) {
  const handlers = {
    play: () => audio.play().catch(() => {}),
    pause: () => audio.pause(),
    nexttrack: () => nextTrack(),
    previoustrack: () => prevTrack(),
    seekbackward: () => { audio.currentTime = Math.max(0, audio.currentTime - 10); },
    seekforward: () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10); },
  };
  for (const [action, fn] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* unsupported action */ }
  }
}

// ---------------------------------------------------------------- gestures
// Swipe left/right on the stage to skip, swipe up to put it away, swipe up on
// the bottom bar to bring it back. Tap targets (sliders, links) are ignored so
// seeking never gets mistaken for a skip.
let swipeStart = null;

function attachSwipe(el, handlers) {
  if (!el) return;
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("input, .slider, .stage-wave, a")) return;
    swipeStart = { x: e.clientX, y: e.clientY, at: Date.now() };
  });
  el.addEventListener("pointerup", (e) => {
    if (!swipeStart) return;
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    const dt = Date.now() - swipeStart.at;
    swipeStart = null;
    if (dt > 900) return;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (ax > 60 && ax > ay * 1.4) handlers.horizontal?.(dx < 0 ? 1 : -1);
    else if (ay > 70 && ay > ax * 1.4) handlers.vertical?.(dy < 0 ? -1 : 1);
  });
  el.addEventListener("pointercancel", () => { swipeStart = null; });
}

attachSwipe(els.stage, {
  horizontal: (dir) => { buzz(6); if (dir > 0) nextTrack(); else prevTrack(); },
  vertical: (dir) => { if (dir < 0) { buzz(6); setStage(false); } },
});
attachSwipe(els.player, {
  vertical: (dir) => { if (dir < 0) { buzz(6); setStage(true); } },
});

// ---------------------------------------------------------------- sleep timer
const SLEEP_STEPS = [0, 15, 30, 60];
let sleepTimeout = null, sleepTicker = null, sleepEndsAt = 0;

function paintSleep() {
  const mins = state.sleepMinutes;
  els.sleepBtn.classList.toggle("on", mins > 0);
  if (!mins) {
    els.sleepLabel.textContent = "Sleep";
    els.sleepBtn.setAttribute("aria-label", "Sleep timer: off");
    els.sleepBtn.title = "Sleep timer: off";
    return;
  }
  const left = Math.max(1, Math.ceil((sleepEndsAt - Date.now()) / 60000));
  els.sleepLabel.textContent = `${left}m`;
  const label = `Sleep timer: ${left} min left`;
  els.sleepBtn.setAttribute("aria-label", label);
  els.sleepBtn.title = label;
}

function setSleep(minutes) {
  clearTimeout(sleepTimeout);
  clearInterval(sleepTicker);
  sleepTimeout = sleepTicker = null;
  state.sleepMinutes = minutes;
  if (minutes > 0) {
    sleepEndsAt = Date.now() + minutes * 60000;
    sleepTicker = setInterval(paintSleep, 20000);
    sleepTimeout = setTimeout(() => {
      audio.pause();
      setSleep(0);
      toast("Sleep timer ended — playback paused");
    }, minutes * 60000);
  }
  paintSleep();
}

els.sleepBtn.addEventListener("click", () => {
  buzz(8);
  const next = SLEEP_STEPS[(SLEEP_STEPS.indexOf(state.sleepMinutes) + 1) % SLEEP_STEPS.length];
  setSleep(next);
  if (next) toast(`Sleep timer: ${next} min`);
});

setSleep(0);

// ---------------------------------------------------------------- theme
const THEME_KEY = "sonora-theme";

function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  // the button advertises the theme you'd switch *to*
  els.themeIconSun.toggleAttribute("hidden", !dark);
  els.themeIconMoon.toggleAttribute("hidden", dark);
  els.themeLabel.textContent = dark ? "Light mode" : "Dark mode";
  els.themeBtn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
}

function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}

els.themeBtn.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch {}
});

applyTheme(storedTheme() === "dark" ? "dark" : "light");

// source filter (sidebar)
document.querySelectorAll(".nav-item[data-source]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item[data-source]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.sourceFilter = btn.dataset.source;
    renderRows();
    renderQueue();
  });
});

// hero spotlight — the glass catches the cursor light
const heroEl = document.querySelector(".hero");
heroEl.addEventListener("pointermove", (e) => {
  const r = heroEl.getBoundingClientRect();
  heroEl.style.setProperty("--mx", `${e.clientX - r.left}px`);
  heroEl.style.setProperty("--my", `${e.clientY - r.top}px`);
});

// keyboard shortcuts
window.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || "");
  if (typing) return;
  if (e.code === "Space") { e.preventDefault(); togglePlay(); }
  else if (e.code === "ArrowRight") { audio.currentTime = Math.min((audio.currentTime || 0) + 5, audio.duration || 0); }
  else if (e.code === "ArrowLeft") { audio.currentTime = Math.max((audio.currentTime || 0) - 5, 0); }
});

// ---------------------------------------------------------------- init
function init() {
  state.tracks = loadExtracted();
  applySidebar(document.documentElement.classList.contains("side-collapsed"));
  syncPrimary();
  applyVolume();
  updatePlayUI(false);
  render();
  updateProgressUI();
  setStatus("", "");
}
init();
