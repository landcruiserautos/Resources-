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
  progress: $("#progress"), seek: $("#seek"), seekSpec: $("#seekSpec"),
  curTime: $("#curTime"), durTime: $("#durTime"),
  volume: $("#volume"), muteBtn: $("#muteBtn"), volIcon: $("#volIcon"),
  nowCoverImg: $("#nowCoverImg"), nowTitle: $("#nowTitle"), nowArtist: $("#nowArtist"),
  likeBtn: $("#likeBtn"), eq: $("#eq"), filterInput: $("#filterInput"),
  clearBtn: $("#clearBtn"),
  player: $(".player"),
  cardCover: $("#cardCover"), cardTitle: $("#cardTitle"),
  cardArtist: $("#cardArtist"), cardBar: $("#cardBar"),
  stage: $("#stage"), stageArt: $("#stageArt"), stageTitle: $("#stageTitle"),
  stageMeta: $("#stageMeta"), stageSrcPill: $("#stageSrcPill"), stageSrcText: $("#stageSrcText"),
  stageWatch: $("#stageWatch"),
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
  // no-referrer: TikTok's image CDN rejects hotlinked requests that carry one
  if (t.cover) return `<img class="${cls}" src="${esc(t.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">`;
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
    <div class="row ${active ? "active" : ""}" data-i="${i}" style="--i:${visIdx}" role="button" tabindex="0"
         ${active ? 'aria-current="true"' : ""}>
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
    <div class="q-item ${active ? "active" : ""}" data-i="${i}" style="--i:${visIdx}" role="button" tabindex="0"
         ${active ? 'aria-current="true"' : ""}>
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
  paintReel();
  paintVideoSurfaces();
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
  if (watchActive()) exitWatch();
  const t = state.tracks[state.index];
  delete audio.dataset.proxyTried;
  audio.src = t.forceProxy && t.audioProxy ? t.audioProxy : t.audio;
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
  // the embed owns the sound; resuming our element would double it
  if (watchActive()) { toast("Watch mode: use the platform's player controls."); return; }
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
  els.seek.style.setProperty("--p", `${pct}%`);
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
  const t = state.tracks[state.index];
  const proxied = /\/api\/stream\?/.test(audio.currentSrc || audio.src || "");
  // a YouTube link refuses the browser on the first try: let the retry below
  // route it through /api/stream before telling the user anything is wrong
  if (t && t.audioProxy && !proxied && audio.dataset.proxyTried !== "1") {
    updatePlayUI(false);
    return;
  }
  toast("Stream expired or blocked — re-paste the link to refresh it.", "err");
  updatePlayUI(false);
});

// ---------------------------------------------------------------- events: rows / queue
// rows and queue items are divs with role="button": they need the key press that
// a real button would give them
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;
  if (target.closest("button, a, input, textarea, select")) return;
  const item = target.closest("[data-i]");
  if (!item) return;
  e.preventDefault();
  e.stopPropagation();          // the window handler would also toggle playback
  playIndex(Number(item.dataset.i));
});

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
// YouTube signs its stream URL against our server's IP, so the browser's first
// request 403s. One retry through /api/stream fixes it; after that we stop.
let audioRetrySeek = 0;
audio.addEventListener("error", () => {
  const t = state.tracks[state.index];
  if (!t || !t.audioProxy || audio.dataset.proxyTried === "1") return;
  if (/\/api\/stream\?/.test(audio.currentSrc || audio.src || "")) return;
  audio.dataset.proxyTried = "1";
  audioRetrySeek = audio.currentTime || 0;
  audio.src = t.audioProxy;
  audio.load();
  audio.play().catch(() => {});
});
audio.addEventListener("loadedmetadata", () => {
  if (!audioRetrySeek) return;
  try { audio.currentTime = audioRetrySeek; } catch { /* ignore */ }
  audioRetrySeek = 0;
});

function syncPrimary() {
  const hasLink = els.input.value.trim().length > 0;
  els.extractBtn.classList.toggle("is-paste", !hasLink);
  const label = els.extractBtn.querySelector(".btn-label");
  if (label && !els.extractBtn.classList.contains("busy")) label.textContent = hasLink ? "Play" : "Paste";
  els.extractBtn.setAttribute("aria-label", hasLink ? "Play the pasted link" : "Paste a link from the clipboard");
  // Watch mode only exists when the link actually has a platform player
  const hint = document.getElementById("watchBtn");
  if (hint) hint.toggleAttribute("hidden", !watchTarget(els.input.value));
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
      cover: data.art || data.thumbnail || null,
      audio: data.audio_url,
      audioProxy: data.proxy_url || "",
      forceProxy: !!data.requires_proxy,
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
    // if the platform has a player, the failure has an answer the user can act on
    const embeddable = watchTarget(url);
    if (embeddable) {
      setStatus("err", `${err.message} Watch mode can still play this one.`);
      toast(`Couldn't extract it — but the ${embeddable.label} player can play it.`, "err");
    } else {
      setStatus("err", err.message);
      toast(err.message, "err");
    }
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
// Artwork can fail for reasons that have nothing to do with the page: TikTok's
// CDN refuses a hotlink, YouTube's URLs are signed, Instagram wants a token.
// One retry through /api/art (which fetches server-side with the right referer)
// covers all three; if that fails too, the well shows the platform's mark, so an
// empty frame reads as "no picture yet" instead of a broken image.
const artTries = new WeakMap();

function sourceMark(t) {
  const s = String(t?.source || "").toLowerCase();
  if (s.includes("tiktok")) return "i-tiktok";
  if (s.includes("instagram")) return "i-compass";
  if (s.includes("soundcloud")) return "i-radio";
  if (s.includes("x") || s.includes("twitter")) return "i-x";
  return "i-play";
}

function paintArt(img, t) {
  const fallback = img.parentElement?.querySelector(".cover-fallback");
  const cover = t && t.cover;
  artTries.delete(img);
  if (fallback) {
    fallback.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#${sourceMark(t)}"/></svg>`;
  }
  if (!cover) { img.removeAttribute("src"); return; }

  img.classList.remove("loaded");
  img.onload = () => img.classList.add("loaded");
  img.onerror = () => {
    img.classList.remove("loaded");
    const tried = artTries.get(img) || 0;
    if (tried === 0 && t.page_url) {
      artTries.set(img, 1);
      img.src = `/api/art?page=${encodeURIComponent(t.page_url)}`;
      return;
    }
    img.removeAttribute("src");
  };
  img.src = cover;
  if (img.complete && img.naturalWidth) img.classList.add("loaded");
}

function syncStage() {
  const t = state.tracks[state.index];
  if (!t) return;
  // the stage body is hidden while an embed plays; nothing to paint
  if (watchActive()) return;
  els.stageTitle.textContent = t.title;
  els.stageMeta.textContent = metaLine(t, "Unknown artist");

  const img = els.stageArt;
  img.classList.remove("loaded");
  paintArt(img, t);

  renderWave(t);

  if (t.cover) els.stageAmbient.style.backgroundImage = `url("${t.cover}")`;
  else els.stageAmbient.style.removeProperty("background-image");

  // the hero collapses when the stage opens, so the paste-time Watch button is
  // unreachable from here — the stage carries its own way in
  if (els.stageWatch) {
    const embeddable = t.page_url ? watchTarget(t.page_url) : null;
    els.stageWatch.hidden = !embeddable;
    els.stageWatch.dataset.url = embeddable ? t.page_url : "";
    if (embeddable) {
      const watchLabel = `Watch in the ${embeddable.label} player`;
      els.stageWatch.setAttribute("aria-label", watchLabel);
      els.stageWatch.title = watchLabel;
    }
  }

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
  // ...and always stops the platform player, which otherwise keeps playing
  if (!open) exitWatch();
  document.body.classList.toggle("stage-open", open);
  paintVideoSurfaces();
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
  if (document.documentElement.classList.contains("nav-open")) {
    closeNav(true);
    return;
  }
  if (watchActive()) { exitWatch(); setStage(false); return; }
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

// ---------------------------------------------------------------- beat
// One frame of an onset detector, kept pure so it can be exercised without an
// AudioContext. The low band's *rise* over its own rolling average is what
// counts, so a sustained bassline never reads as a run of hits; the cooldown
// keeps one kick from firing several times as it decays. `kick` is the
// envelope the CSS reads: 1 on a hit, then down about a fifth per frame.
const BEAT = { avg: 0, last: 0, kick: 0 };
const BEAT_COOLDOWN = 290;   // ms — under the 3 flashes a second guidance

function onsetStep(state, energy, now) {
  const avg = state.avg || 0;
  const rise = energy - avg;
  const fired = avg > 0.02 && rise > Math.max(0.05, avg * 0.55) && now - (state.last || 0) > BEAT_COOLDOWN;
  if (fired) state.last = now;
  // on a hit the baseline jumps to meet the energy: a loud note that just holds
  // would otherwise out-run the average and fire again when the cooldown ends
  state.avg = fired ? Math.max(avg, energy * 0.9) : avg * 0.93 + energy * 0.07;
  state.kick = fired ? 1 : Math.max(0, (state.kick || 0) - 0.2);
  return fired;
}

// ?beat=0 turns the whole layer off — the same escape hatch as ?video=0
function beatDisabled() {
  try { return new URLSearchParams(location.search).get("beat") === "0"; } catch { return false; }
}

const beatOff = beatDisabled();
const SPEC_BARS = 12;
if (els.seekSpec && !beatOff) {
  els.seekSpec.innerHTML = "<i></i>".repeat(SPEC_BARS);
}

function paintSpectrum(freq) {
  if (!els.seekSpec || !els.seekSpec.firstChild) return;
  const bars = els.seekSpec.children;
  const span = freq.length / bars.length;
  for (let b = 0; b < bars.length; b++) {
    let sum = 0;
    const from = Math.floor(b * span);
    const to = Math.max(from + 1, Math.floor((b + 1) * span));
    for (let i = from; i < to; i++) sum += freq[i] / 255;
    const v = sum / (to - from);
    bars[b].style.height = `${(3 + v * 15).toFixed(1)}px`;
  }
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
    document.body.style.setProperty("--mid", mid.toFixed(3));
    document.body.style.setProperty("--high", high.toFixed(3));
    document.body.style.setProperty("--lvl", level.toFixed(3));
    if (!beatOff) {
      onsetStep(BEAT, bass, performance.now());
      document.body.style.setProperty("--kick", BEAT.kick.toFixed(3));
      paintSpectrum(freqData);
    }
    paintEq(bass, mid, high);
    levelRaf = requestAnimationFrame(tick);
  };
  tick();
}

function stopLevels() {
  cancelAnimationFrame(levelRaf);
  levelRaf = 0;
  document.body.classList.remove("analyser-on");
  ["--lvl", "--bass", "--mid", "--high", "--kick"].forEach((v) => document.body.style.setProperty(v, "0"));
  BEAT.avg = 0; BEAT.kick = 0; BEAT.last = 0;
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
  btn.setAttribute("aria-pressed", String(btn.classList.contains("active")));
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item[data-source]").forEach((b) => {
      b.classList.remove("active");
      b.setAttribute("aria-pressed", "false");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-pressed", "true");
    state.sourceFilter = btn.dataset.source;
    renderRows();
    renderQueue();
    closeNav(true);      // a choice on a phone should also dismiss the drawer
  });
});

// ---------------------------------------------------------------- navigation
// The rail (641–860px) shows icons only, so every row needs a name that
// survives the label being hidden; the rail draws its own tooltip because the
// shell's overflow would clip a ::after.
// The phone drawer is a modal sheet: role=dialog while it is up, the page
// behind it inert, Tab wrapped inside it, and its own close button — a scrim
// tap is not an affordance every user finds.
const navToggle = $("#navToggle");
const navScrim = $("#navScrim");
const navColumn = $("#sidebar");
const navClose = $("#navClose");
const phoneMQ = typeof window.matchMedia === "function" ? window.matchMedia("(max-width: 640px)") : null;

function labelFor(el) {
  return (el.querySelector("span:not(.src-chip):not(.side-link-out)")?.textContent || "").trim();
}

document.querySelectorAll(".sidebar .nav-item").forEach((el) => {
  // a one-letter label ("X") is a bad tooltip and a worse accessible name
  const label = el.dataset.navLabel || labelFor(el);
  if (label && !el.getAttribute("aria-label")) el.setAttribute("aria-label", label);
});

function navOpen() {
  return document.documentElement.classList.contains("nav-open");
}

// every sibling of the sheet, not just the main column: the bar's hamburger is
// behind the scrim too, so it must not be tabbable either. The scrim itself
// stays live — that is the tap-out.
const BEHIND = [".nav-bar", "main.main", ".rightbar"];

function setBehind(inert) {
  BEHIND.forEach((sel) => {
    const el = document.querySelector(sel);
    if (!el) return;
    if (inert) el.setAttribute("inert", "");
    else el.removeAttribute("inert");
  });
}

function setDialog(on) {
  if (!navColumn) return;
  if (on) {
    navColumn.setAttribute("role", "dialog");
    navColumn.setAttribute("aria-modal", "true");
    navColumn.setAttribute("aria-label", "Navigation menu");
  } else {
    navColumn.removeAttribute("role");
    navColumn.removeAttribute("aria-modal");
    navColumn.removeAttribute("aria-label");
  }
}

function focusables() {
  if (!navColumn) return [];
  return [...navColumn.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    .filter((el) => {
      const cs = getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden";
    });
}

// a closed drawer on a phone is only translated off-screen, so without this its
// links stay in the tab order — and the same element is a permanent column on
// a desktop, where it must stay reachable
function syncDrawerState() {
  if (!navColumn) return;
  const phone = !!(phoneMQ && phoneMQ.matches);
  if (phone && !navOpen()) navColumn.setAttribute("inert", "");
  else navColumn.removeAttribute("inert");
}

function closeNav(restoreFocus) {
  if (!navOpen()) { syncDrawerState(); return; }
  document.documentElement.classList.remove("nav-open");
  if (navScrim) navScrim.hidden = true;
  setDialog(false);
  setBehind(false);
  syncDrawerState();
  if (navToggle) navToggle.setAttribute("aria-expanded", "false");
  if (restoreFocus && navToggle) navToggle.focus({ preventScroll: true });
}

function openNav() {
  if (!navColumn || navOpen()) return;
  document.documentElement.classList.add("nav-open");
  if (navScrim) navScrim.hidden = false;
  setDialog(true);
  setBehind(true);
  navColumn.removeAttribute("inert");
  if (navToggle) navToggle.setAttribute("aria-expanded", "true");
  // focus lands on the way out, so the first Tab moves into the list
  const first = navClose || navColumn.querySelector(".nav-item");
  if (first) first.focus({ preventScroll: true });
}

navToggle?.addEventListener("click", () => (navOpen() ? closeNav(true) : openNav()));
navScrim?.addEventListener("click", () => closeNav(true));
navClose?.addEventListener("click", () => closeNav(true));

document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || !navOpen()) return;
  const list = focusables();
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  if (!navColumn.contains(document.activeElement)) { e.preventDefault(); first.focus(); return; }
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

if (phoneMQ) {
  const onWidthChange = () => (phoneMQ.matches ? syncDrawerState() : closeNav(false));
  if (phoneMQ.addEventListener) phoneMQ.addEventListener("change", onWidthChange);
  else phoneMQ.addListener(onWidthChange);
}
syncDrawerState();

// ---- the rail's tooltip: one floating pill, positioned from the row
let navTipEl = null;
function navTip() {
  if (navTipEl) return navTipEl;
  navTipEl = document.createElement("div");
  navTipEl.className = "nav-tip";
  navTipEl.id = "navTip";
  navTipEl.setAttribute("role", "tooltip");
  navTipEl.setAttribute("aria-hidden", "true");
  document.body.appendChild(navTipEl);
  return navTipEl;
}

function showTip(el) {
  // whether it is visible is CSS's call: the pill only shows inside the rail
  const label = el.dataset.navLabel || el.getAttribute("aria-label") || labelFor(el);
  if (!label) return;
  const tip = navTip();
  tip.textContent = label;
  tip.dataset.show = "1";
  const r = el.getBoundingClientRect();
  tip.style.left = `${Math.round(r.right + 12)}px`;
  tip.style.top = `${Math.round(r.top + r.height / 2)}px`;
}

function hideTip() {
  if (navTipEl) navTipEl.dataset.show = "0";
}

navTip();   // built once, hidden by CSS until the rail exists

document.querySelectorAll(".sidebar .nav-item").forEach((el) => {
  el.addEventListener("pointerenter", () => showTip(el));
  el.addEventListener("focus", () => showTip(el));
  el.addEventListener("pointerleave", hideTip);
  el.addEventListener("blur", hideTip);
});
// a fixed pill would drift away from its row
window.addEventListener("scroll", hideTip, { passive: true });
window.addEventListener("resize", hideTip);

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

// ---------------------------------------------------------------- capture modes
// Content recording lives behind URL flags so the product UI stays as designed:
//   ?reel=1   phone-native frame for shooting vertical video
//   ?clean=1  landscape with the sidebar, right panel and extras removed
//   ?safe=1   dashed guide for TikTok's UI-safe band
// Keys: R reel, C clean, G guide, P poster, Esc exits a capture mode.
const captureFlags = new URLSearchParams(location.search);
const captureOn = (key) => captureFlags.has(key) && captureFlags.get(key) !== "0";
// resolved lazily: renderMeta() runs from init() before this section evaluates
// var, not let: init() -> renderMeta() -> paintReel() can run before this
// section is evaluated, and a let/const binding would be in its TDZ there
var reelEls = null;
function reelRefs() {
  if (!reelEls) {
    reelEls = {
      cover: $("#reelCover"),
      title: $("#reelTitle"),
      meta: $("#reelMeta"),
      bars: $("#reelBars"),
      hud: $("#reelHud"),
    };
  }
  return reelEls;
}

function buildReelBars() {
  const refs = reelRefs();
  if (!refs.bars || refs.bars.childElementCount) return;
  let h = 2166136261;
  for (let i = 0; i < 24; i++) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    const bar = document.createElement("i");
    bar.style.setProperty("--i", i);
    bar.style.setProperty("--h", (0.25 + ((h >>> 0) % 1000) / 1000 * 0.75).toFixed(3));
    refs.bars.appendChild(bar);
  }
}

function paintReel() {
  const refs = reelRefs();
  if (!refs.title) return;
  const t = state.tracks[state.index];
  if (!t) {
    refs.title.textContent = "Paste a link";
    refs.meta.textContent = "nothing playing yet";
    refs.cover?.removeAttribute("src");
    refs.cover?.classList.remove("loaded");
    return;
  }
  refs.title.textContent = t.title;
  refs.meta.textContent = metaLine(t, "Sonora");
  if (t.cover && refs.cover) {
    refs.cover.onload = () => refs.cover.classList.add("loaded");
    refs.cover.onerror = () => refs.cover.classList.remove("loaded");
    refs.cover.src = t.cover;
  } else if (refs.cover) {
    refs.cover.removeAttribute("src");
    refs.cover.classList.remove("loaded");
  }
}

function setCaptureMode(name, on) {
  document.body.classList.toggle(name, on);
  if (name === "reel-mode" && on) buildReelBars();
  syncGuideButton();
  if (typeof paintVideoSurfaces === "function") paintVideoSurfaces();
}

function syncGuideButton() {
  const btn = $("#reelGuide");
  if (btn) btn.setAttribute("aria-pressed", String(document.body.classList.contains("show-safe")));
}

function applyCaptureFlags() {
  if (captureOn("reel")) setCaptureMode("reel-mode", true);
  if (captureOn("clean")) setCaptureMode("clean-mode", true);
  if (captureOn("safe")) setCaptureMode("show-safe", true);
}

// ---- 9:16 poster (1080x1920 PNG of the current track) ----------------------
function loadImage(src, cors) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundedRect(ctx, x, y, w, h, r) {
  const min = Math.min(w, h) / 2;
  const radius = Math.min(r, min);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth) {
      let cut = last;
      while (cut.length > 4 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
      lines[maxLines - 1] = `${cut.trim()}…`;
    }
  }
  return lines;
}

// the same mark the sidebar uses, in 24x24 canvas units
const TIKTOK_MARK = "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z";

async function savePoster() {
  const t = state.tracks[state.index];
  if (!t) { toast("Play something first — the poster needs a track."); return; }

  const W = 1080, H = 1920;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) { toast("This browser can't build the poster."); return; }

  try { await document.fonts.ready; } catch { /* keep going with fallbacks */ }

  const backdrop = await loadImage("/static/img/background-light.jpg", true);
  if (backdrop) {
    const scale = Math.max(W / backdrop.width, H / backdrop.height);
    const dw = backdrop.width * scale, dh = backdrop.height * scale;
    ctx.drawImage(backdrop, (W - dw) / 2, (H - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = "#f2eee7"; ctx.fillRect(0, 0, W, H);
  }

  const scrim = ctx.createLinearGradient(0, 0, 0, H);
  scrim.addColorStop(0, "rgba(248, 245, 239, 0.55)");
  scrim.addColorStop(0.5, "rgba(250, 248, 244, 0.42)");
  scrim.addColorStop(1, "rgba(246, 243, 237, 0.62)");
  ctx.fillStyle = scrim; ctx.fillRect(0, 0, W, H);

  // glass panel holding the artwork, kept inside the TikTok-safe band
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.22)"; ctx.shadowBlur = 60; ctx.shadowOffsetY = 18;
  ctx.fillStyle = "rgba(255,255,255,0.58)";
  roundedRect(ctx, 60, 190, W - 120, 1180, 56); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 3;
  roundedRect(ctx, 60, 190, W - 120, 1180, 56); ctx.stroke();

  const artSize = 720, artX = (W - artSize) / 2, artY = 260;
  const art = t.cover ? await loadImage(t.cover, true) : null;
  if (art) {
    ctx.save();
    roundedRect(ctx, artX, artY, artSize, artSize, 34); ctx.clip();
    ctx.drawImage(art, artX, artY, artSize, artSize);
    ctx.restore();
  } else {
    // no artwork (or the host blocks CORS): draw the brand meter instead
    const bars = [0.46, 0.68, 0.86, 0.62, 0.4];
    const barW = 52, gap = 22;
    const totalW = bars.length * barW + (bars.length - 1) * gap;
    const grad = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
    grad.addColorStop(0, "#ff8a5c"); grad.addColorStop(1, "#ef5f26");   // the poster carries the accent
    ctx.fillStyle = grad;
    bars.forEach((frac, idx) => {
      const h = artSize * 0.52 * frac;
      const x = artX + (artSize - totalW) / 2 + idx * (barW + gap);
      roundedRect(ctx, x, artY + (artSize - h) / 2, barW, h, barW / 2);
      ctx.fill();
    });
  }

  let cursor = artY + artSize + 86;
  ctx.textAlign = "center";
  ctx.fillStyle = "#14161c";
  ctx.font = '700 62px "Space Grotesk", "Inter", system-ui, sans-serif';
  for (const line of wrapText(ctx, t.title, W - 220, 2)) {
    ctx.fillText(line, W / 2, cursor);
    cursor += 72;
  }
  ctx.fillStyle = "rgba(20,22,28,0.66)";
  ctx.font = '500 34px "Inter", system-ui, sans-serif';
  ctx.fillText(metaLine(t, "Sonora"), W / 2, cursor + 6);

  ctx.fillStyle = "rgba(20,22,28,0.42)";
  ctx.font = '600 24px "Inter", system-ui, sans-serif';
  ctx.fillText("SONORAPLAYS.VERCEL.APP", W / 2, H - 330);

  // the handle rides along on every exported frame: TikTok only allows bio links
  // after 1,000 followers, so the poster is the growth loop, not a caption link
  // mark + handle as one centred lockup, so the frame still reads at thumbnail size
  const handle = "@sonoraplays";
  const handleY = H - 292;
  ctx.fillStyle = "rgba(20,22,28,0.34)";
  ctx.font = '600 22px "Inter", system-ui, sans-serif';
  // the glyph sits in a 24-unit box but only fills 21.4 of it, so the lockup is
  // laid out on the ink, not the box — otherwise the gap looks 2.6 units wide
  const markH = 19;                 // matches the cap height of the 22px handle
  const markW = markH * (21.4 / 24); // the glyph's ink is 21.4 of its 24-unit box
  const markGap = 8;
  const textW = ctx.measureText(handle).width;
  const lockupX = (W - (markW + markGap + textW)) / 2;
  try {
    if (typeof Path2D === "function") {
      ctx.save();
      ctx.translate(lockupX, handleY - markH * 0.9);    // sits just above the baseline
      ctx.scale(markH / 24, markH / 24);
      ctx.fill(new Path2D(TIKTOK_MARK));
      ctx.restore();
    }
  } catch { /* very old browser: the handle alone still reads */ }
  ctx.textAlign = "left";
  ctx.fillText(handle, lockupX + markW + markGap, handleY);
  ctx.textAlign = "center";

  try {
    canvas.toBlob((blob) => {
      if (!blob) { toast("Poster export failed — try another track."); return; }
      const name = `sonora-${String(t.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "poster"}.png`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast("Poster saved — 1080×1920 PNG.");
    }, "image/png");
  } catch {
    toast("The artwork blocked canvas export — poster skipped.");
  }
}

// ---- keyboard + HUD -------------------------------------------------------
window.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || "");
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  const body = document.body;
  const key = e.key.toLowerCase();
  if (key === "r") setCaptureMode("reel-mode", !body.classList.contains("reel-mode"));
  else if (key === "c") setCaptureMode("clean-mode", !body.classList.contains("clean-mode"));
  else if (key === "g") {
    if (body.classList.contains("reel-mode")) setCaptureMode("show-safe", !body.classList.contains("show-safe"));
  } else if (key === "p") savePoster();
  else if (e.key === "Escape" && body.classList.contains("reel-mode")) setCaptureMode("reel-mode", false);
});

let hudTimer = 0;
function pokeHud() {
  const { hud } = reelRefs();
  if (!hud) return;
  hud.classList.remove("hidden");
  clearTimeout(hudTimer);
  hudTimer = setTimeout(() => hud.classList.add("hidden"), 2600);
}

function wireCaptureControls() {
  $("#reelGuide")?.addEventListener("click", () => {
    setCaptureMode("show-safe", !document.body.classList.contains("show-safe"));
    pokeHud();
  });
  $("#reelPoster")?.addEventListener("click", () => { savePoster(); pokeHud(); });
  $("#reelExit")?.addEventListener("click", () => setCaptureMode("reel-mode", false));
  window.addEventListener("pointermove", () => {
    if (document.body.classList.contains("reel-mode")) pokeHud();
  }, { passive: true });
}

applyCaptureFlags();
wireCaptureControls();
buildReelBars();
pokeHud();

// ---------------------------------------------------------------- video surfaces
// The <audio> element stays the transport, so seek, volume, the analyser and the
// sleep timer keep working untouched. A muted <video> mirrors it and is the only
// thing that shows the source video. Streams are looked up lazily per link and
// cached in memory — the URLs are signed and expire, so they are never persisted.
// Declared with var/undefined on purpose: init() reaches this before it runs.
var videoEls;
var videoIndex;
var videoDeadSet;
var videoTick = 0;

// ?video=0 turns the whole surface off — escape hatch if a source misbehaves
function videoDisabled() {
  try { return new URLSearchParams(location.search).get("video") === "0"; } catch { return false; }
}

function videoDead() {
  if (!videoDeadSet) videoDeadSet = new Set();
  return videoDeadSet;
}

function videoRefs() {
  if (!videoEls) videoEls = { stage: $("#stageVideo"), reel: $("#reelVideo") };
  return videoEls;
}

function videoMap() {
  if (!videoIndex) videoIndex = new Map();
  return videoIndex;
}

function videoEntryFor(t) {
  if (!t || !t.page_url) return null;
  const hit = videoMap().get(t.page_url);
  return hit && hit.url ? hit : null;
}

function videoUrlFor(t) {
  const entry = videoEntryFor(t);
  if (!entry) return "";
  const viaProxy = entry.forceProxy || entry.requires;
  return viaProxy && entry.proxy ? entry.proxy : entry.url;
}

async function ensureVideo(t) {
  if (!t || !t.page_url || videoDisabled()) return;
  const map = videoMap();
  if (map.has(t.page_url)) return;   // pending or resolved — ask once per link
  map.set(t.page_url, null);
  try {
    const res = await fetch(`/api/video?url=${encodeURIComponent(t.page_url)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.video_url) {
      map.set(t.page_url, {
        url: data.video_url,
        proxy: data.proxy_url || "",
        requires: !!data.requires_proxy,
        forceProxy: false,
        width: data.width,
        height: data.height,
      });
    }
  } catch {
    /* offline or blocked — the artwork stays */
  }
  paintVideoSurfaces();
}

function syncVideo(el) {
  if (!el || !el.getAttribute("src")) return;
  el.muted = true;                       // sound always comes from <audio>
  if (audio.paused) { el.pause(); return; }
  const drift = Math.abs((el.currentTime || 0) - (audio.currentTime || 0));
  if (drift > 0.4) el.currentTime = audio.currentTime || 0;
  if (el.paused) el.play().catch(() => {});
}

function detachVideo(el) {
  if (!el) return;
  if (el.dataset.attached) {
    el.pause();
    el.removeAttribute("src");
    el.dataset.attached = "";
    el.load?.();
  }
  el.classList.remove("on");
}

function attachVideo(el, t) {
  if (!el) return;
  const url = videoUrlFor(t);
  if (!url || videoDead().has(url)) {
    detachVideo(el);
    return;
  }
  if (el.dataset.attached !== url) {
    el.dataset.attached = url;
    el.src = url;
    el.load?.();
  }
  // HAVE_CURRENT_DATA only: the artwork stays visible until there are frames,
  // otherwise a slow or blocked stream shows as a black rectangle
  if (el.readyState >= 2) el.classList.add("on");
  syncVideo(el);
}

function paintVideoSurfaces() {
  const refs = videoRefs();
  const t = state.tracks[state.index];
  const reel = document.body.classList.contains("reel-mode");
  const stage = !reel && document.body.classList.contains("stage-open");
  attachVideo(refs.stage, stage ? t : null);
  attachVideo(refs.reel, reel ? t : null);
  if (t) ensureVideo(t);
}

["play", "pause", "seeked", "ratechange", "ended"].forEach((evt) =>
  audio.addEventListener(evt, () => {
    const { stage, reel } = videoRefs();
    [stage, reel].forEach((el) => { if (el && el.classList.contains("on")) syncVideo(el); });
  })
);

audio.addEventListener("timeupdate", () => {
  if (++videoTick % 3) return;          // ~3 syncs a second is plenty
  const { stage, reel } = videoRefs();
  [stage, reel].forEach((el) => { if (el && el.classList.contains("on")) syncVideo(el); });
});

// an expired or blocked URL degrades to the artwork instead of a black box
(function watchVideoEvents() {
  const { stage, reel } = videoRefs();
  [stage, reel].forEach((el) => {
    if (!el) return;
    el.addEventListener("loadeddata", () => {
      el.classList.add("on");
      syncVideo(el);
    });
    el.addEventListener("loadedmetadata", () => syncVideo(el));
    el.addEventListener("error", () => {
      const failed = el.dataset.attached;
      const entry = videoEntryFor(state.tracks[state.index]);
      // a CDN that refuses the browser usually accepts our server: retry once
      if (entry && entry.proxy && !entry.forceProxy && failed !== entry.proxy) {
        entry.forceProxy = true;
        console.info("[sonora] retrying the video through the proxy");
        detachVideo(el);
        paintVideoSurfaces();
        return;
      }
      if (failed) {
        videoDead().add(failed);
        console.info("[sonora] video stream unavailable, keeping artwork:", failed.slice(0, 80));
      }
      detachVideo(el);
    });
  });
})();

// ---------------------------------------------------------------- watch mode
// TikTok answers our server with statusCode 10204 inside its own page JSON, and
// YouTube bot-checks it. Their embed players load from the *viewer's* IP, so for
// those links Watch mode hands the picture to the platform and stops pretending
// we control it: an iframe cannot be seeked, muted or measured from here.
function watchTarget(rawUrl) {
  const text = String(rawUrl || "").trim();
  if (!/^https?:\/\//i.test(text)) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  const host = url.hostname.replace(/^www\./i, "").toLowerCase();
  const path = url.pathname;

  // YouTube — watch?v=, youtu.be/, /shorts/, /live/, /embed/
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be") {
    let id = "";
    if (host === "youtu.be") id = path.slice(1).split("/")[0];
    if (!id) id = url.searchParams.get("v") || "";
    if (!id) {
      const m = path.match(/\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{6,})/);
      if (m) id = m[1];
    }
    if (!/^[A-Za-z0-9_-]{6,}$/.test(id)) return null;
    const rawStart = url.searchParams.get("t") || url.searchParams.get("start") || "";
    const secs = parseInt(String(rawStart).replace(/s$/i, ""), 10);
    const q = new URLSearchParams({ rel: "0", modestbranding: "1" });
    if (Number.isFinite(secs) && secs > 0) q.set("start", String(secs));
    // nocookie: same player, no advertising cookie until the viewer interacts
    return { kind: "video", label: "YouTube", icon: "i-play", src: `https://www.youtube-nocookie.com/embed/${id}?${q}` };
  }

  // TikTok — /@user/video/ID
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    const m = path.match(/\/video\/(\d{6,})/);
    if (!m) return null;
    return { kind: "short", label: "TikTok", icon: "i-tiktok", src: `https://www.tiktok.com/embed/v2/${m[1]}` };
  }

  // Instagram — /p/, /reel/, /tv/
  if (host === "instagram.com" || host.endsWith(".instagram.com")) {
    const m = path.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    if (!m) return null;
    const kind = m[1] === "p" ? "video" : "short";
    return { kind, label: "Instagram", icon: "i-compass", src: `https://www.instagram.com/${m[1]}/${m[2]}/embed/` };
  }

  // Vimeo — /ID and /ID/hash
  if (host === "vimeo.com") {
    const parts = path.split("/").filter(Boolean);
    if (!parts.length || !/^\d{6,}$/.test(parts[0])) return null;
    const hash = parts[1] && /^[A-Za-z0-9]+$/.test(parts[1]) ? `?h=${parts[1]}` : "";
    return { kind: "video", label: "Vimeo", icon: "i-play", src: `https://player.vimeo.com/video/${parts[0]}${hash}` };
  }

  // SoundCloud — its player takes the page URL, which is what we already have
  if (host === "soundcloud.com" || host === "m.soundcloud.com") {
    const q = new URLSearchParams({
      url: text, color: "#1ed760", auto_play: "true",
      hide_related: "true", show_comments: "false", show_teaser: "false",
    });
    return { kind: "audio", label: "SoundCloud", icon: "i-radio", src: `https://w.soundcloud.com/player/?${q}` };
  }

  // Facebook — the plugin endpoint takes any public video URL
  if (host === "facebook.com" || host === "m.facebook.com" || host === "fb.watch") {
    const q = new URLSearchParams({
      href: text, show_text: "false", width: "560", height: "315", autoplay: "true",
    });
    return { kind: "video", label: "Facebook", icon: "i-play", src: `https://www.facebook.com/plugins/video.php?${q}` };
  }

  return null;
}

var watchUrl = "";

function watchRefs() {
  return {
    frame: document.getElementById("stageEmbed"),
    hint: document.getElementById("watchBtn"),
    card: document.getElementById("watchCard"),
    mark: document.getElementById("watchMarkUse"),
    open: document.getElementById("watchOpen"),
    exit: document.getElementById("watchExit"),
  };
}

function watchActive() {
  return document.body.classList.contains("watch-mode");
}

function enterWatch(rawUrl) {
  const target = watchTarget(rawUrl);
  const refs = watchRefs();
  if (!target || !refs.frame) {
    if (!target) toast("That link has no platform player to embed.", "err");
    return false;
  }
  watchUrl = String(rawUrl).trim();
  refs.frame.src = target.src;
  refs.frame.title = `${target.label} player`;
  refs.frame.hidden = false;
  document.body.classList.add("watch-mode");
  if (refs.card) refs.card.hidden = false;
  if (refs.mark) refs.mark.setAttribute("href", `#${target.icon || "i-play"}`);
  if (refs.open) {
    // some platforms refuse their own embed without a page referer: always leave the way out
    refs.open.href = watchUrl;
    refs.open.setAttribute("aria-label", `Open on ${target.label}`);
    refs.open.title = `Open on ${target.label}`;
  }
  // the embed owns the sound: our element must never play over it
  try { audio.pause(); } catch { /* nothing playing */ }
  watchDeadVideo();
  setStage(true);
  setStatus("info", `Watching on ${target.label}.`);
  return true;
}

// our own video surface is meaningless under an embed
function watchDeadVideo() {
  ["stageVideo", "reelVideo"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    try { el.pause(); } catch { /* ignore */ }
    el.removeAttribute("src");
    el.classList.remove("on");
  });
}

function exitWatch() {
  const refs = watchRefs();
  if (!watchActive()) return false;
  if (refs.frame) {
    // about:blank is what actually stops the platform's playback
    refs.frame.src = "about:blank";
    refs.frame.hidden = true;
  }
  document.body.classList.remove("watch-mode");
  if (refs.card) refs.card.hidden = true;
  watchUrl = "";
  paintVideoSurfaces();
  return true;
}

document.addEventListener("click", (e) => {
  if (e.target.closest("#stageWatch")) {
    const el = e.target.closest("#stageWatch");
    enterWatch(el.dataset.url || els.input.value);
  }
  else if (e.target.closest("#watchBtn")) enterWatch(els.input.value);
  else if (e.target.closest("#watchExit")) { exitWatch(); setStage(false); }
});
