"""Sonora — paste-a-link music player.

Backend: FastAPI + yt-dlp.
POST-less REST endpoint /api/extract?url=... resolves a TikTok / Instagram /
YouTube / X / SoundCloud / ... link into a direct audio stream URL that the
browser's HTML5 <audio> element can play.

Run locally:
    .venv/bin/uvicorn server:app --host 0.0.0.0 --port 8000
"""
from __future__ import annotations

import os
from urllib.parse import urlparse

import yt_dlp
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="Sonora", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DEMO_DIR = os.path.join(BASE_DIR, "demo")

COOKIE_FILE = os.environ.get("SONORA_COOKIES", os.path.join(BASE_DIR, "cookies.txt"))


# --------------------------------------------------------------------------
# yt-dlp extraction
# --------------------------------------------------------------------------
def _ydl_options() -> dict:
    opts: dict = {
        # single-file formats only: the sandbox/host may not have ffmpeg, and
        # browsers can't play HLS (.m3u8) in a plain <audio> tag
        "format": "bestaudio[protocol!=m3u8_native]/bestaudio/best",
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "socket_timeout": 15,
        "retries": 1,
        "extract_flat": "in_playlist",
    }
    if os.path.exists(COOKIE_FILE):
        opts["cookiefile"] = COOKIE_FILE
    return opts


def _pick_audio_url(info: dict) -> tuple[str, dict]:
    """Choose the most browser-friendly audio URL from an info dict."""
    candidates: list[dict] = []

    if info.get("url"):
        top = dict(info)
        top["_top"] = True
        candidates.append(top)

    for f in info.get("formats") or []:
        if f.get("url") and f.get("acodec") not in (None, "none"):
            candidates.append(dict(f))

    if not candidates:
        raise ValueError("No playable audio stream found for this link.")

    def score(f: dict) -> tuple:
        proto = str(f.get("protocol") or "")
        not_hls = 0 if "m3u8" in proto else 1
        top_bonus = 1 if f.get("_top") else 0
        audio_only = 1 if f.get("vcodec") in (None, "none") else 0
        nice_ext = 1 if f.get("ext") in ("m4a", "mp4", "mp3", "opus", "ogg") else 0
        abr = f.get("abr") or f.get("tbr") or 0
        return (not_hls, top_bonus, audio_only, nice_ext, abr)

    best = max(candidates, key=score)
    return best["url"], best.get("http_headers") or {}


def _is_valid_http_url(url: str) -> bool:
    try:
        p = urlparse(url)
    except Exception:
        return False
    return p.scheme in ("http", "https") and bool(p.netloc) and len(url) <= 2048


@app.get("/api/extract")
def extract(url: str = Query(..., description="TikTok / Instagram / YouTube / ... link")):
    """Resolve a social link to a playable audio stream + metadata."""
    url = url.strip()
    if not _is_valid_http_url(url):
        raise HTTPException(status_code=400, detail="That doesn't look like a valid http(s) link.")

    try:
        with yt_dlp.YoutubeDL(_ydl_options()) as ydl:
            info = ydl.extract_info(url, download=False)
    except yt_dlp.utils.DownloadError as e:
        msg = str(e)
        # yt-dlp error strings are prefixed "ERROR: ..." — surface a clean version
        msg = msg.replace("ERROR:", "").strip()
        raise HTTPException(status_code=422, detail=msg[:500])
    except Exception as e:  # noqa: BLE001 — network/DNS errors of many kinds
        raise HTTPException(status_code=502, detail=f"Could not reach that site: {e}"[:500])

    if not info:
        raise HTTPException(status_code=404, detail="Nothing found for that link.")

    # flat playlist entries (when a playlist URL slipped through)
    entries = info.get("entries")
    if entries:
        entries = [e for e in entries if e]
        if not entries:
            raise HTTPException(status_code=404, detail="Playlist is empty.")
        info = entries[0]

    try:
        audio_url, _headers = _pick_audio_url(info)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))

    duration = info.get("duration")
    try:
        duration = int(duration) if duration else None
    except (TypeError, ValueError):
        duration = None

    return JSONResponse(
        {
            "ok": True,
            "title": info.get("title") or "Unknown track",
            "artist": info.get("uploader")
            or info.get("channel")
            or info.get("creator")
            or info.get("artist")
            or "Unknown artist",
            "duration": duration,
            "thumbnail": info.get("thumbnail"),
            "source": info.get("extractor_key") or info.get("extractor") or "Web",
            "page_url": info.get("webpage_url") or url,
            "audio_url": audio_url,
        }
    )


@app.get("/api/health")
def health():
    return {"ok": True, "service": "sonora", "version": "1.0.0"}


# --------------------------------------------------------------------------
# static frontend + demo audio
# --------------------------------------------------------------------------
app.mount("/demo", StaticFiles(directory=DEMO_DIR), name="demo")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
