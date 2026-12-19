/* Sonora — player logic, queue rendering, link extraction */
"use strict";

// ---------------------------------------------------------------- state
const DEMO_TRACKS = [
  { id: "d1", title: "Midnight Drive", artist: "Sonora Sessions", source: "Demo", duration: 29, cover: "/static/img/cover-1.jpg", audio: "/demo/midnight_drive.wav", page_url: null },
  { id: "d2", title: "Glass Rooms",   artist: "Sonora Sessions", source: "Demo", duration: 23, cover: "/static/img/cover-2.jpg", audio: "/demo/glass_rooms.wav",  page_url: null },
  { id: "d3", title: "Neon Rain",     artist: "Sonora Sessions", source: "Demo", duration: 23, cover: "/static/img/cover-3.jpg", audio: "/demo/neon_rain.wav",    page_url: null },
  { id: "d4", title: "Slow Signal",   artist: "Sonora Sessions", source: "Demo", duration: 24, cover: "/static/img/cover-4.jpg", audio: "/demo/slow_signal.wav",  page_url: null },
];

const SOURCE_CLASS = {
  tiktok: "tiktok", instagram: "instagram", youtube: "youtube",
  x: "x", twitter: "x", soundcloud: "soundcloud", demo: "demo",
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
  stageAmbient: $("#stageAmbient"),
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
    const extracted = state.tracks.filter((t) => !t.id.startsWith("d"));
    localStorage.setItem("sonora.extracted", JSON.stringify(extracted));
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
  if (key === "demo") return s === "demo";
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
        <span class="r-artist">${esc(t.artist || "Unknown artist")}</span>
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

function renderQueue() {
  if (!state.tracks.length) {
    els.queue.innerHTML = `<p style="color:var(--muted-2);font-size:12.5px;padding:8px 6px">Queue is empty.</p>`;
    return;
  }
  els.queue.innerHTML = state.tracks.map((t, i) => {
    const active = i === state.index;
    return `
    <div class="q-item ${active ? "active" : ""}" data-i="${i}" style="--i:${i}">
      ${coverFor(t, "q-cover")}
      <span class="q-meta">
        <span class="q-title">${esc(t.title)}</span>
        <span class="q-sub">${esc(t.artist || "")} · ${esc(t.source || "")}</span>
      </span>
      <span class="q-eq"><i></i><i></i><i></i></span>
    </div>`;
  }).join("");
}

function renderMeta() {
  const t = state.tracks[state.index];
  if (!t) return;
  els.count.textContent = `${state.tracks.length} track${state.tracks.length === 1 ? "" : "s"}`;
  els.nowTitle.textContent = t.title;
  els.nowArtist.textContent = t.artist || "Unknown artist";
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
  els.cardArtist.textContent = t.artist || "Unknown artist";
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
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  playIndex(nextIndex(-1));
}
function nextTrack() {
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
  if (state.liked.has(t.id)) state.liked.delete(t.id);
  else state.liked.add(t.id);
  syncTransportUI();
  renderRows();
}
els.shuffleBtn.addEventListener("click", toggleShuffle);
els.repeatBtn.addEventListener("click", cycleRepeat);
els.likeBtn.addEventListener("click", toggleLike);

// progress / seek
els.progress.addEventListener("pointerdown", () => (state.seeking = true));
els.progress.addEventListener("input", () => {
  const pct = els.progress.value / 10;
  els.progress.style.setProperty("--p", `${pct}%`);
  const dur = audio.duration || 0;
  els.curTime.textContent = fmt((pct / 100) * dur);
});
const commitSeek = () => {
  if (!state.seeking) return;
  state.seeking = false;
  const dur = audio.duration;
  if (dur) audio.currentTime = (els.progress.value / 1000) * dur;
};
els.progress.addEventListener("change", commitSeek);
window.addEventListener("pointerup", commitSeek);

// volume
function applyVolume() {
  audio.volume = els.volume.value / 100;
  audio.muted = audio.volume === 0;
  els.volume.style.setProperty("--p", `${els.volume.value}%`);
  if (els.stageVolume.value !== els.volume.value) els.stageVolume.value = els.volume.value;
  els.stageVolume.style.setProperty("--p", `${audio.muted ? 0 : els.volume.value}%`);
  const icon = audio.muted ? "#i-mute" : "#i-vol";
  els.volIcon.querySelector("use").setAttribute("href", icon);
  els.stageVolIcon.querySelector("use").setAttribute("href", icon);
}
els.volume.addEventListener("input", applyVolume);
els.muteBtn.addEventListener("click", () => {
  audio.muted = !audio.muted;
  els.volIcon.querySelector("use").setAttribute("href", audio.muted ? "#i-mute" : "#i-vol");
  els.volume.style.setProperty("--p", `${audio.muted ? 0 : els.volume.value}%`);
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
      artist: data.artist || "Unknown artist",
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
    playIndex(state.tracks.length - 1);
  } catch (err) {
    setStatus("err", err.message);
    toast(err.message, "err");
  } finally {
    els.extractBtn.disabled = false;
    els.extractBtn.classList.remove("busy");
    els.extractBtn.querySelector(".btn-label").textContent = "Play";
  }
});

// chips → placeholder preview
document.getElementById("chips").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip[data-ph]");
  if (!chip) return;
  els.input.placeholder = chip.dataset.ph;
  els.input.focus();
});

// ---------------------------------------------------------------- stage
function syncStage() {
  const t = state.tracks[state.index];
  if (!t) return;
  els.stageTitle.textContent = t.title;
  els.stageMeta.textContent = [t.artist || "Unknown artist", t.source || "Web"].join(" · ");

  const img = els.stageArt;
  img.classList.remove("loaded");
  if (t.cover) {
    img.onload = () => img.classList.add("loaded");
    img.onerror = () => img.removeAttribute("src");
    img.src = t.cover;
    if (img.complete && img.naturalWidth) img.classList.add("loaded");
  } else img.removeAttribute("src");

  if (t.cover) els.stageAmbient.style.backgroundImage = `url("${t.cover}")`;
  else els.stageAmbient.style.removeProperty("background-image");

  if (t.page_url) {
    els.stageSrcPill.hidden = false;
    els.stageSrcPill.href = t.page_url;
    els.stageSrcText.textContent = t.source ? `Open ${t.source}` : "Open source";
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

function setStage(open) {
  document.body.classList.toggle("stage-open", open);
  els.stage.toggleAttribute("hidden", !open);
  // the bottom bar is invisible while the stage owns the transport — keep it
  // out of the tab order too
  els.player.toggleAttribute("inert", open);
  if (open) syncStage();
}

els.stageClose.addEventListener("click", () => setStage(false));
els.stagePlay.addEventListener("click", () => togglePlay());
els.stageShuffle.addEventListener("click", () => toggleShuffle());
els.stageRepeat.addEventListener("click", () => cycleRepeat());
els.stageLike.addEventListener("click", () => toggleLike());
els.stagePrev.addEventListener("click", () => prevTrack());
els.stageNext.addEventListener("click", () => nextTrack());

// the stage seek mirrors the transport slider, so both stay in sync
els.stageProgress.addEventListener("pointerdown", () => (state.seeking = true));
els.stageProgress.addEventListener("input", () => {
  els.progress.value = els.stageProgress.value;
  els.progress.dispatchEvent(new Event("input"));
  els.stageProgress.style.setProperty("--p", `${els.stageProgress.value / 10}%`);
});
els.stageProgress.addEventListener("change", () => {
  if (!state.seeking) return;
  state.seeking = false;
  const dur = audio.duration;
  if (dur) audio.currentTime = (els.stageProgress.value / 1000) * dur;
});
els.stageVolume.addEventListener("input", () => {
  els.volume.value = els.stageVolume.value;
  applyVolume();
});
els.stageMute.addEventListener("click", () => els.muteBtn.click());

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.body.classList.contains("stage-open")) setStage(false);
});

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
  state.tracks = [...DEMO_TRACKS, ...loadExtracted()];
  applyVolume();
  updatePlayUI(false);
  render();
  updateProgressUI();
  setStatus("", "");
}
init();
