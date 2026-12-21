"""Sonora — paste-a-link music player.

Backend: FastAPI + yt-dlp.
POST-less REST endpoint /api/extract?url=... resolves a TikTok / Instagram /
YouTube / X / SoundCloud / ... link into a direct audio stream URL that the
browser's HTML5 <audio> element can play.

Run locally:
    .venv/bin/uvicorn server:app --host 0.0.0.0 --port 8000
"""
from __future__ import annotations

import html
import os
import re
import unicodedata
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

COOKIE_FILE = os.environ.get("SONORA_COOKIES", os.path.join(BASE_DIR, "cookies.txt"))


# --------------------------------------------------------------------------
# metadata normalisation
#
# yt-dlp hands back raw platform data: TikTok captions arrive full of hashtags
# and emoji, the "artist" is usually just an uploader handle, and the source is
# an internal extractor key ("Tiktok", "Generic"). Shown verbatim on the card
# that reads like garbage, so everything is cleaned here, once, on the server.
# --------------------------------------------------------------------------
_PLATFORM_LABELS = {
    "tiktok": "TikTok",
    "youtube": "YouTube",
    "youtube:tab": "YouTube",
    "instagram": "Instagram",
    "twitter": "X",
    "soundcloud": "SoundCloud",
    "facebook": "Facebook",
    "vimeo": "Vimeo",
    "reddit": "Reddit",
    "twitch": "Twitch",
    "dailymotion": "Dailymotion",
    "bandcamp": "Bandcamp",
    "bilibili": "Bilibili",
}

_HOST_LABELS = {
    "tiktok.com": "TikTok",
    "youtube.com": "YouTube",
    "youtu.be": "YouTube",
    "m.youtube.com": "YouTube",
    "music.youtube.com": "YouTube Music",
    "instagram.com": "Instagram",
    "x.com": "X",
    "twitter.com": "X",
    "soundcloud.com": "SoundCloud",
    "facebook.com": "Facebook",
    "fb.watch": "Facebook",
    "vimeo.com": "Vimeo",
    "reddit.com": "Reddit",
    "twitch.tv": "Twitch",
    "bandcamp.com": "Bandcamp",
}

_HASHTAG = re.compile(r"#\S+")
_DROP_TAIL = re.compile(r"[\s\-–—|•·:,]+$")
_DUP_WS = re.compile(r"\s+")
_EDGE = " -–—|•·:,"
_TITLE_MAX = 90
_ARTIST_MAX = 60


def _strip_noise(raw: str) -> str:
    """Unescape entities, drop hashtags and pictographs, collapse whitespace."""
    text = html.unescape(raw or "")
    text = _HASHTAG.sub(" ", text)
    text = "".join(
        ch for ch in text
        if unicodedata.category(ch) not in ("So", "Cs", "Co", "Cn", "Sk")
    )
    return _trim_edges(_DUP_WS.sub(" ", text))


def _trim_edges(text: str) -> str:
    return text.strip().strip(_EDGE).strip()


def _truncate(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0] or text[:limit]
    return cut.rstrip(_EDGE) + "…"


def _clean_title(raw, platform=None) -> str:
    title = _strip_noise(raw)
    for suffix in filter(None, (platform, "TikTok", "YouTube", "Instagram")):
        title = re.sub(rf"\s*[|·\-–—]\s*{re.escape(suffix)}\s*$", "", title, flags=re.I)
    title = _trim_edges(_DUP_WS.sub(" ", title))
    return _truncate(title, _TITLE_MAX) or "Untitled audio"


def _clean_artist(raw, title=None) -> str | None:
    """Return a presentable artist, or None when there is nothing worth showing."""
    artist = _strip_noise(raw).lstrip("@").strip()
    if not artist:
        return None
    lowered = artist.casefold()
    if lowered in {"unknown", "unknown artist", "none", "null", "na", "n/a"}:
        return None
    if lowered in {label.casefold() for label in _PLATFORM_LABELS.values()}:
        return None
    if title and lowered == title.casefold():
        return None
    return _truncate(artist, _ARTIST_MAX)


def _source_for(info: dict, url: str) -> tuple[str, str | None]:
    """Human label ("TikTok") plus the bare domain ("tiktok.com") as a fallback."""
    key = (info.get("extractor_key") or info.get("extractor") or "").split(":")[0].lower()
    host = ""
    for candidate in (info.get("webpage_url"), url):
        try:
            host = (urlparse(candidate or "").netloc or "").lower().split(":")[0]
        except Exception:
            host = ""
        if host:
            break
    if host.startswith("www."):
        host = host[4:]
    label = _HOST_LABELS.get(host) or _PLATFORM_LABELS.get(key)
    if not label and host:
        parts = host.split(".")
        label = ".".join(parts[-2:]) if len(parts) >= 2 else host
    return label or "Web", host or None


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

    source, domain = _source_for(info, url)
    title = _clean_title(info.get("title") or info.get("track"), source)
    artist = _clean_artist(
        info.get("artist")
        or info.get("creator")
        or info.get("uploader")
        or info.get("channel"),
        title,
    )

    return JSONResponse(
        {
            "ok": True,
            "title": title,
            "artist": artist,
            "duration": duration,
            "thumbnail": info.get("thumbnail"),
            "source": source,
            "domain": domain,
            "page_url": info.get("webpage_url") or url,
            "audio_url": audio_url,
        }
    )


@app.get("/api/video")
def video(url: str = Query(..., description="TikTok / Instagram / YouTube / ... link")):
    """Attach a progressive video stream when the source offers one.

    Kept separate from /api/extract so the audio path stays as fast as it is:
    the player starts audio immediately and calls this afterwards. Only muxed
    (video+audio) MP4s qualify, because a browser <video> cannot combine a
    separate video track with an audio track, and there is no ffmpeg here to
    merge them. A miss is not an error — the UI just keeps the artwork.
    """
    url = url.strip()
    if not _is_valid_http_url(url):
        raise HTTPException(status_code=400, detail="That doesn't look like a valid http(s) link.")

    opts = _ydl_options()
    opts["format"] = (
        "best[protocol!=m3u8_native][vcodec!=none][acodec!=none][height<=1080]"
        "/best[protocol!=m3u8_native][vcodec!=none][acodec!=none]"
    )

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception:
        return JSONResponse({"ok": True, "video_url": None, "reason": "no progressive video stream"})

    if not info:
        return JSONResponse({"ok": True, "video_url": None, "reason": "nothing found for that link"})

    entries = info.get("entries")
    if entries:
        entries = [e for e in entries if e]
        if not entries:
            return JSONResponse({"ok": True, "video_url": None, "reason": "playlist is empty"})
        info = entries[0]

    stream = info.get("url")
    if not stream:
        return JSONResponse({"ok": True, "video_url": None, "reason": "stream is not a single file"})

    return JSONResponse(
        {
            "ok": True,
            "video_url": stream,
            "width": info.get("width"),
            "height": info.get("height"),
            "duration": info.get("duration"),
            "ext": info.get("ext"),
            "page_url": info.get("webpage_url") or url,
        }
    )


@app.get("/api/health")
def health():
    return {"ok": True, "service": "sonora", "version": "1.0.0"}


# --------------------------------------------------------------------------
# static frontend
# --------------------------------------------------------------------------
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"), media_type="text/html")


@app.get("/about", include_in_schema=False)
@app.get("/about/", include_in_schema=False)
def about():
    return FileResponse(os.path.join(STATIC_DIR, "about.html"), media_type="text/html")


def _root_file(name: str, media_type: str) -> FileResponse:
    path = os.path.join(STATIC_DIR, name)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path, media_type=media_type)


@app.get("/robots.txt", include_in_schema=False)
def robots_txt():
    return _root_file("robots.txt", "text/plain; charset=utf-8")


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap_xml():
    return _root_file("sitemap.xml", "application/xml; charset=utf-8")


@app.get("/llms.txt", include_in_schema=False)
def llms_txt():
    return _root_file("llms.txt", "text/plain; charset=utf-8")


@app.get("/manifest.webmanifest", include_in_schema=False)
def manifest():
    return _root_file("manifest.webmanifest", "application/manifest+json")


# --------------------------------------------------------------------------
# headers
# --------------------------------------------------------------------------
@app.middleware("http")
async def _response_headers(request, call_next):
    response = await call_next(request)
    headers = {
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "geolocation=(), microphone=(), camera=(), payment=()",
        "X-Frame-Options": "SAMEORIGIN",
    }
    for key, value in headers.items():
        if key.lower() not in {k.lower() for k in response.headers}:
            response.headers[key] = value

    path = request.url.path
    if path.startswith("/static/"):
        # fingerprinted filenames + ?v= query on css/js
        response.headers.setdefault("Cache-Control", "public, max-age=604800")
    elif path in ("/", "/about", "/about/") or path.endswith(".html"):
        response.headers.setdefault("Cache-Control", "no-cache")
    else:
        response.headers.setdefault("Cache-Control", "public, max-age=3600")
    return response
