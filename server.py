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
import tempfile
import time
import unicodedata
from urllib.parse import quote, urlparse, urlunparse

import httpx

import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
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
# media proxy
#
# Two things force this to exist. YouTube signs its stream URLs against the
# requesting IP, so a browser on a different address gets 403 — only the server
# can fetch those. And some CDNs refuse browser hotlinks outright. The proxy is
# range-aware, because a serverless response is capped around 4.5 MB and video
# needs partial content, not one big body.
# --------------------------------------------------------------------------
PROXY_HOSTS = (
    "googlevideo.com",
    "ytimg.com",
    "tiktokcdn.com",
    "tiktokcdn-us.com",
    "tiktokv.com",
    "tiktokv.us",
    "tiktok.com",
    "ibytedtos.com",
    "byteoversea.com",
    "muscdn.com",
    "cdninstagram.com",
    "fbcdn.net",
    "twimg.com",
    "video.twimg.com",
    "sndcdn.com",
    "vimeocdn.com",
    "akamaized.net",
    "bilivideo.com",
    "dmcdn.net",
)

# signed against the caller's IP — direct browser playback cannot work
IP_BOUND_HOSTS = ("googlevideo.com",)

# pages /api/stream may re-resolve a stale stream from
PAGE_HOSTS = (
    "youtube.com",
    "youtu.be",
    "youtube-nocookie.com",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
    "fb.watch",
    "twitter.com",
    "x.com",
    "soundcloud.com",
    "vimeo.com",
    "bilibili.com",
    "twitch.tv",
    "dailymotion.com",
)

CHUNK = 2 * 1024 * 1024   # ask for 2 MB slices: well under the serverless cap
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


# a few CDNs 403 a request whose referer is missing or foreign
REFERERS = {
    "tiktok.com": "https://www.tiktok.com/",
    "tiktokcdn.com": "https://www.tiktok.com/",
    "tiktokv.com": "https://www.tiktok.com/",
    "tiktokv.us": "https://www.tiktok.com/",
    "ibytedtos.com": "https://www.tiktok.com/",
    "byteoversea.com": "https://www.tiktok.com/",
    "muscdn.com": "https://www.tiktok.com/",
    "cdninstagram.com": "https://www.instagram.com/",
    "fbcdn.net": "https://www.instagram.com/",
}


def _host_matches(host: str, suffixes: tuple[str, ...]) -> bool:
    host = (host or "").lower()
    return any(host == s or host.endswith("." + s) for s in suffixes)


def _is_known_page(url: str) -> bool:
    try:
        host = (urlparse(url).netloc or "").split(":")[0]
    except Exception:
        return False
    return _host_matches(host, PAGE_HOSTS)


# --------------------------------------------------------------------------
# artwork
#
# A resolved track often arrives with no picture at all: TikTok only carries a
# thumbnail when the rehydrated page exposes one, YouTube hides it behind a
# signature, Instagram needs a token. Those same platforms publish an oEmbed
# document that *does* carry a thumbnail, so that is the fallback — and it also
# gives us a real title instead of "Untitled audio".
#
# The image is then served from this origin. Several of those CDNs 403 a browser
# hotlink, and a same-origin URL keeps the referer off the request. Only
# allow-listed hosts are fetched, so this cannot become an open relay.
# --------------------------------------------------------------------------
ART_HOSTS = PROXY_HOSTS + ("ggpht.com", "googleusercontent.com", "yt3.ggpht.com")
ART_MAX = 3 * 1024 * 1024

OEMBED = (
    (("youtube.com", "youtu.be"), "https://www.youtube.com/oembed?format=json&url={u}"),
    (("tiktok.com",), "https://www.tiktok.com/oembed?url={u}"),
    (("soundcloud.com",), "https://soundcloud.com/oembed?format=json&url={u}"),
    (("vimeo.com",), "https://vimeo.com/api/oembed.json?url={u}"),
)


def _oembed(page: str) -> dict:
    """Title, author and thumbnail from the platform's own oEmbed document.

    Returns {} on anything unexpected: this is a fallback, never the reason a
    track fails to load.
    """
    try:
        host = (urlparse(page).netloc or "").split(":")[0].lower()
    except Exception:
        return {}
    endpoint = next(
        (tpl.format(u=quote(page, safe="")) for suffixes, tpl in OEMBED if _host_matches(host, suffixes)),
        None,
    )
    if not endpoint:
        return {}
    proxy = _proxy()
    try:
        with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(5.0), **( {"proxy": proxy} if proxy else {})) as client:
            res = client.get(endpoint, headers={"User-Agent": UA, "Accept": "application/json"})
        if res.status_code >= 400:
            return {}
        data = res.json()
    except Exception:  # noqa: BLE001
        return {}
    if not isinstance(data, dict):
        return {}
    return {
        "title": str(data.get("title") or ""),
        "author": str(data.get("author_name") or ""),
        "thumbnail": str(data.get("thumbnail_url") or data.get("thumbnail") or ""),
    }


def _art_url(img: str | None) -> str | None:
    """Same-origin path for an artwork URL we are willing to fetch."""
    if not img or not _is_valid_http_url(img):
        return None
    try:
        host = (urlparse(img).netloc or "").split(":")[0].lower()
    except Exception:
        return None
    if not _host_matches(host, ART_HOSTS):
        return None
    return f"/api/art?img={quote(img, safe='')}"


def _proxy_for(url: str, page: str | None = None, kind: str = "audio") -> dict:
    """Proxy path for a media URL, plus whether the browser must use it.

    `page` and `kind` let /api/stream resolve a *fresh* stream if the signed URL
    it was handed has expired or was bound to another instance's IP.
    """
    try:
        host = (urlparse(url).netloc or "").split(":")[0].lower()
    except Exception:
        host = ""
    allowed = _host_matches(host, PROXY_HOSTS)
    bound = _host_matches(host, IP_BOUND_HOSTS)
    proxy = None
    if allowed:
        q = f"url={quote(url, safe='')}"
        if page and _is_valid_http_url(page) and _is_known_page(page):
            q += f"&page={quote(page, safe='')}&kind={kind if kind == 'video' else 'audio'}"
        proxy = f"/api/stream?{q}"
    return {"proxy_url": proxy, "requires_proxy": bool(bound and allowed)}


# --------------------------------------------------------------------------
# yt-dlp extraction
# --------------------------------------------------------------------------
def _cookies_path() -> str | None:
    """Cookie file for yt-dlp, from disk or from the deployment's env.

    YouTube bot-checks datacenter IPs; the only reliable answer is a signed-in
    cookie jar. Vercel has no writable project directory, so `YT_COOKIES` (raw
    Netscape text or base64 of it) is written to /tmp on first use.
    """
    jars = [os.environ.get(k, "") for k in ("YT_COOKIES", "TIKTOK_COOKIES", "SONORA_COOKIES_DATA")]
    jars = [j for j in jars if j.strip()]
    if len(jars) > 1:
        try:
            header = "# Netscape HTTP Cookie File\n"
            lines = []
            for blob in jars:
                text = blob.strip()
                if "# Netscape" not in text and "# HTTP Cookie File" not in text:
                    import base64
                    text = base64.b64decode(text, validate=False).decode("utf-8", "ignore")
                lines += [ln for ln in text.splitlines()
                          if ln.strip() and not ln.startswith("#")]
            path = os.path.join(tempfile.gettempdir(), "sonora-cookies.txt")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(header + "\n".join(lines) + "\n")
            return path
        except Exception:  # noqa: BLE001 — fall through to the single-jar path
            pass

    raw = jars[0] if jars else None
    if raw:
        try:
            text = raw.strip()
            if "# Netscape" not in text and "# HTTP Cookie File" not in text:
                import base64
                text = base64.b64decode(text, validate=False).decode("utf-8", "ignore")
            if "# Netscape" not in text and "# HTTP Cookie File" not in text:
                return None
            path = os.path.join(tempfile.gettempdir(), "sonora-cookies.txt")
            if not os.path.exists(path) or os.path.getsize(path) != len(text.encode()):
                with open(path, "w", encoding="utf-8") as fh:
                    fh.write(text)
            return path
        except Exception:  # noqa: BLE001 — a bad cookie blob must not break the app
            return None
    if os.path.exists(COOKIE_FILE):
        return COOKIE_FILE
    return None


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
        # yt-dlp's own retries: a challenge page is often followed by a real one
        "extractor_retries": 3,
        "extract_flat": "in_playlist",
    }
    cookies = _cookies_path()
    if cookies:
        opts["cookiefile"] = cookies
    proxy = _proxy()
    if proxy:
        opts["proxy"] = proxy
    opts["cachedir"] = False   # the function filesystem is read-only
    return opts


# YouTube decides per client whether to run its bot check, so the same IP can be
# blocked on `web` and allowed on `tv`. These are tried in order, cheapest first.
YT_CLIENTS: tuple[tuple[str, ...] | None, ...] = (
    None,                    # yt-dlp's own default (web + whatever it prefers)
    ("tv",),                 # different endpoint, usually no bot check
    ("tv_simply", "web_safari"),
    ("android_vr",),
)
_yt_client_hit = 0          # index that last worked, tried first next time

BLOCK_HINTS = (
    "sign in to confirm",
    "not a bot",
    "confirm you\u2019re not a bot",
    "confirm you're not a bot",
    "too many requests",
    "rate-limit",
    "rate limit",
    "http error 429",
)


TIKTOK_BLOCK_HINTS = (
    "ip address is blocked",
    "unable to extract universal data",
    "unexpected response from webpage request",
)


def _tiktok_flaky(message: str) -> bool:
    low = (message or "").lower()
    return any(hint in low for hint in TIKTOK_BLOCK_HINTS)


def _looks_blocked(message: str) -> bool:
    low = (message or "").lower()
    return any(hint in low for hint in BLOCK_HINTS)


def _proxy() -> str | None:
    """Optional egress proxy (SONORA_PROXY).

    TikTok and YouTube judge the IP, and datacenter ranges are refused outright:
    TikTok answers statusCode 10204 inside its own page data. A proxy with a
    residential IP is the only fix that does not move the app off Vercel.
    """
    value = (os.environ.get("SONORA_PROXY") or "").strip()
    return value or None


def _impersonation_available() -> bool:
    """Can yt-dlp pretend to be a real browser?

    TikTok's extractor asks for impersonation when it fetches a video page. Without
    curl_cffi, TikTok answers with a challenge page that has no rehydration data,
    and extraction fails with "Unable to extract universal data for rehydration".
    """
    try:
        import curl_cffi  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def _is_youtube(url: str) -> bool:
    host = (urlparse(url).netloc or "").split(":")[0]
    return _host_matches(host, ("youtube.com", "youtu.be", "youtube-nocookie.com"))


class _CollectingLogger:
    """Keeps yt-dlp's warnings instead of printing them."""

    def __init__(self):
        self.messages: list[str] = []

    def debug(self, msg):
        pass

    def info(self, msg):
        pass

    def warning(self, msg):
        self.messages.append(str(msg)[:240])

    def error(self, msg):
        self.messages.append(str(msg)[:240])


def _probe_page(url: str) -> dict:
    """What does the site actually return to this server's IP?

    A bare HTTP fetch cannot impersonate a browser, but the status code and the
    markers in the body separate "refused at the door" from "served a challenge".
    """
    headers = {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Cache-Control": "no-cache",
    }
    try:
        proxy = _proxy()
        with httpx.Client(
            follow_redirects=True,
            timeout=httpx.Timeout(12.0),
            **({"proxy": proxy} if proxy else {}),
        ) as client:
            r = client.get(url, headers=headers)
            body = r.text or ""
        low = body.lower()
        detail = {}
        marker = '__UNIVERSAL_DATA_FOR_REHYDRATION__'
        if marker in body:
            # what the page itself thinks of us: statusCode 0 means playable
            try:
                import json as _json
                raw = body.split(marker, 1)[1]
                raw = raw[raw.index(">") + 1:raw.index("</script>")]
                scope = _json.loads(raw).get("__DEFAULT_SCOPE__", {})
                node = scope.get("webapp.video-detail", {})
                detail["statusCode"] = node.get("statusCode")
                item = (node.get("itemInfo") or {}).get("itemStruct") or {}
                detail["has_item"] = bool(item)
                detail["play_addr"] = bool((item.get("video") or {}).get("playAddr"))
                detail["music_url"] = bool((item.get("music") or {}).get("playUrl"))
            except Exception as e:  # noqa: BLE001
                detail["parse_error"] = str(e)[:80]
        return {
            **detail,
            "status": r.status_code,
            "final_url": str(r.url)[:120],
            "bytes": len(body),
            "rehydration": "__UNIVERSAL_DATA_FOR_REHYDRATION__" in body,
            "challenge": 'id="cs"' in body or "please wait..." in low,
            "captcha": "captcha" in low,
            "verify": "verify" in low and "verification" in low,
        }
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)[:160]}


def _extract_info(url: str, fmt: str | None = None, logger=None):
    """yt-dlp extract, with YouTube client fallbacks when the IP gets bot-checked.

    YouTube decides per player client whether to run its bot check, so the same
    server can be refused on `web` and served on `tv`. The winning variant is
    remembered and tried first next time (one extraction per link in the happy
    path). Non-YouTube links never retry: for them an error is an answer.
    """
    global _yt_client_hit
    youtube = _is_youtube(url)
    tries = list(range(len(YT_CLIENTS)))
    if youtube and _yt_client_hit in tries:
        tries.remove(_yt_client_hit)
        tries.insert(0, _yt_client_hit)

    # TikTok refuses datacenter IPs intermittently: the same URL can return a
    # 1 KB challenge page and then the real one. Two extra attempts are cheap.
    tiktok = _host_matches((urlparse(url).netloc or "").split(":")[0], ("tiktok.com", "tiktokv.com"))
    attempts = 2 if tiktok else 0

    primary_error: Exception | None = None
    last: Exception | None = None
    for index in tries:
        opts = _ydl_options()
        if fmt:
            opts["format"] = fmt
        if logger is not None:
            opts["logger"] = logger
            opts["no_warnings"] = False
        client = YT_CLIENTS[index]
        if client and youtube:
            opts["extractor_args"] = {"youtube": {"player_client": list(client)}}
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False)
            if youtube:
                _yt_client_hit = index
            return info
        except Exception as e:  # noqa: BLE001
            last = e
            if tiktok and _tiktok_flaky(str(e)) and attempts > 0:
                attempts -= 1
                time.sleep(0.8)
                continue
            if not youtube:
                raise
            if index == 0:
                primary_error = e
                # only the bot check is worth another round trip
                if not _looks_blocked(str(e)):
                    raise
            # otherwise: this variant failed on its own terms — try the next
    if primary_error is not None and not _looks_blocked(str(primary_error)):
        raise primary_error
    raise last if last else RuntimeError("extraction failed")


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
        info = _extract_info(url)
    except yt_dlp.utils.DownloadError as e:
        msg = str(e)
        # yt-dlp error strings are prefixed "ERROR: ..." — surface a clean version
        msg = msg.replace("ERROR:", "").strip()
        if _looks_blocked(msg):
            # the honest version: it is the server's IP being questioned, not the link
            raise HTTPException(
                status_code=422,
                # short enough for the status line, specific enough to act on
                detail=(
                    "YouTube is bot-checking this server and refused every client. "
                    "Add YouTube cookies (YT_COOKIES) to the deployment."
                ),
            )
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

    # a thin resolve (TikTok especially) has no picture and no real title; the
    # platform's oEmbed document usually has both
    thumbnail = info.get("thumbnail")
    if not thumbnail or title == "Untitled audio":
        meta = _oembed(info.get("webpage_url") or url)
        if title == "Untitled audio" and meta.get("title"):
            title = _clean_title(meta["title"], source)
        if not artist and meta.get("author"):
            artist = _clean_artist(meta["author"], title)
        thumbnail = thumbnail or (meta.get("thumbnail") or None)

    return JSONResponse(
        {
            "ok": True,
            "title": title,
            "artist": artist,
            "duration": duration,
            "thumbnail": thumbnail,
            "art": _art_url(thumbnail),
            "source": source,
            "domain": domain,
            "page_url": info.get("webpage_url") or url,
            "audio_url": audio_url,
            **_proxy_for(audio_url, page=info.get("webpage_url") or url, kind="audio"),
        }
    )


@app.get("/api/video")
def video(url: str = Query(..., description="TikTok / Instagram / YouTube / ... link")):
    """Attach a progressive video stream when the source offers one.

    Kept separate from /api/extract so the audio path stays as fast as it is:
    the player starts audio immediately and calls this afterwards. Muxed files
    are preferred; when only a video-only track exists we use it anyway, because
    the video surface is muted and the sound comes from the separate audio
    stream (there is no ffmpeg here to merge tracks). A miss is not an error —
    the UI just keeps the artwork.
    """
    url = url.strip()
    if not _is_valid_http_url(url):
        raise HTTPException(status_code=400, detail="That doesn't look like a valid http(s) link.")

    try:
        info = _extract_info(url, VIDEO_FORMAT)
    except Exception:
        return _no_video("no progressive video stream")

    if not info:
        return _no_video("nothing found for that link")

    entries = info.get("entries")
    if entries:
        entries = [e for e in entries if e]
        if not entries:
            return _no_video("playlist is empty")
        info = entries[0]

    stream = info.get("url")
    if not stream:
        return _no_video("stream is not a single file")

    return JSONResponse(
        {
            "ok": True,
            "video_url": stream,
            "muxed": info.get("acodec") not in (None, "none"),
            "width": info.get("width"),
            "height": info.get("height"),
            "duration": info.get("duration"),
            "ext": info.get("ext"),
            "page_url": info.get("webpage_url") or url,
            **_proxy_for(stream, page=info.get("webpage_url") or url, kind="video"),
        }
    )


VIDEO_FORMAT = (
    # muxed first (one file, works even without the audio element), then a
    # video-only track — fine here because the video surface is muted and the
    # sound comes from the separate audio stream. That is what makes 1080p
    # YouTube possible without ffmpeg.
    "best[protocol!=m3u8_native][vcodec!=none][acodec!=none][height<=1080]"
    "/bestvideo[protocol!=m3u8_native][vcodec!=none][height<=1080]"
    "/best[protocol!=m3u8_native][vcodec!=none]"
)


def _extract_media(page: str, kind: str = "audio") -> str | None:
    """Resolve a page to a fresh direct stream URL (used to heal stale ones)."""
    try:
        info = _extract_info(page, VIDEO_FORMAT if kind == "video" else None)
        if not info:
            return None
        entries = [e for e in (info.get("entries") or []) if e]
        if entries:
            info = entries[0]
        if kind == "video":
            return info.get("url") or None
        return _pick_audio_url(info)[0]
    except Exception:  # noqa: BLE001 — any failure just means "no fresh URL"
        return None


# a refreshed URL is reused for a minute so one broken stream does not run
# yt-dlp on every single 2 MB slice
_HEAL_CACHE: dict[tuple[str, str], tuple[float, str]] = {}
HEAL_TTL = 60.0


def _healed_url(page: str, kind: str) -> str | None:
    key = (page, "video" if kind == "video" else "audio")
    now = time.time()
    hit = _HEAL_CACHE.get(key)
    if hit and now - hit[0] < HEAL_TTL:
        return hit[1]
    fresh = _extract_media(page, key[1])
    if fresh:
        if len(_HEAL_CACHE) > 64:
            _HEAL_CACHE.clear()
        _HEAL_CACHE[key] = (now, fresh)
    return fresh


def _no_video(reason: str) -> JSONResponse:
    """Uniform answer for "this link has no single-file video"."""
    return JSONResponse(
        {
            "ok": True,
            "video_url": None,
            "reason": reason,
            "proxy_url": None,
            "requires_proxy": False,
        }
    )


def _slice_range(value: str | None) -> str:
    """Clamp a Range header into a single bounded slice.

    Serverless responses cap out around 4.5 MB, so an open-ended "bytes=N-" (what
    a <video> sends first) is rewritten to a fixed slice; the browser then asks
    for the next one.
    """
    if not value or "=" not in value:
        return f"bytes=0-{CHUNK - 1}"
    spec = value.split("=", 1)[1].split(",")[0].strip()
    if "-" not in spec:
        return f"bytes=0-{CHUNK - 1}"
    start_s, end_s = spec.split("-", 1)
    try:
        start = int(start_s) if start_s else 0
    except ValueError:
        return f"bytes=0-{CHUNK - 1}"
    if not end_s:
        return f"bytes={start}-{start + CHUNK - 1}"
    try:
        end = int(end_s)
    except ValueError:
        return f"bytes={start}-{start + CHUNK - 1}"
    if end < start:
        return f"bytes={start}-{start + CHUNK - 1}"
    return f"bytes={start}-{min(end, start + CHUNK - 1)}"


@app.get("/api/diagnose")
def diagnose(url: str = Query(..., description="Any link Sonora can resolve")):
    """Why did this link work or fail? Always 200, so it can be read from a log.

    Exists because "video_url: null" is ambiguous: the link may have been
    blocked, or simply have no single-file stream. This says which client
    answered, whether a cookie jar is loaded, and how long it took.
    """
    url = url.strip()
    if not _is_valid_http_url(url):
        return JSONResponse({"ok": False, "reason": "not an http(s) link"})

    youtube = _is_youtube(url)
    started = time.time()
    logger = _CollectingLogger()
    try:
        info = _extract_info(url, logger=logger)
    except Exception as e:  # noqa: BLE001
        msg = str(e).replace("ERROR:", "").strip()
        return JSONResponse(
            {
                "ok": False,
                "blocked": _looks_blocked(msg),
                "ytdlp": yt_dlp.version.__version__,
                "impersonate": _impersonation_available(),
                "youtube": youtube,
                # no client answered, so do not name one; list what was tried
                "client": None,
                "clients_tried": [list(c or ("default",)) for c in YT_CLIENTS] if youtube else None,
                "cookies": bool(_cookies_path()),
                "proxy": bool(_proxy()),
                "detail": msg[:300],
                "warnings": logger.messages[-6:],
                "probe": _probe_page(url) if not youtube else None,
                "ms": int((time.time() - started) * 1000),
            }
        )

    entries = [e for e in ((info or {}).get("entries") or []) if e]
    if entries:
        info = entries[0]
    try:
        audio_url = _pick_audio_url(info)[0]
        has_audio = bool(audio_url)
    except Exception:  # noqa: BLE001
        has_audio = False

    return JSONResponse(
        {
            "ok": True,
            "blocked": False,
            "ytdlp": yt_dlp.version.__version__,
            "impersonate": _impersonation_available(),
            "youtube": youtube,
            "client": list(YT_CLIENTS[_yt_client_hit] or ("default",)) if youtube else None,
            "cookies": bool(_cookies_path()),
            "proxy": bool(_proxy()),
            "has_audio": has_audio,
            "title": info.get("title"),
            "warnings": logger.messages[-6:],
            "ms": int((time.time() - started) * 1000),
        }
    )


def _slice_bounds(value: str) -> tuple[int, int]:
    """Inclusive start/end of a bytes range header (already clamped)."""
    spec = value.split("=", 1)[1] if "=" in value else "0-"
    start_s, _, end_s = spec.partition("-")
    try:
        start = int(start_s) if start_s else 0
    except ValueError:
        start = 0
    try:
        end = int(end_s) if end_s else start + CHUNK - 1
    except ValueError:
        end = start + CHUNK - 1
    return start, end


def _with_slice(url: str, start: int, end: int) -> str:
    """Align a URL that carries its own `&range=` with the slice we ask for.

    DASH manifests hand out URLs locked to one byte window; googlevideo rejects
    a Range header that disagrees with that param. The param is not part of the
    signature, so rewriting it is safe — unless a signature happens to list it.
    """
    parts = urlparse(url)
    query = parts.query or ""
    # rewrite only the window itself, byte for byte otherwise: re-encoding the
    # whole query would mangle the comma-separated `sparams` list
    match = re.search(r"(^|&)range=([^&]*)", query)
    if not match:
        return url
    signed = re.search(r"(?:^|&)sparams=([^&]*)", query)
    if signed and "range" in signed.group(1):
        return url
    new_query = query[: match.start(2)] + f"{start}-{end}" + query[match.end(2) :]
    return urlunparse(parts._replace(query=new_query))


def _upstream_headers(url: str, wanted: str) -> dict:
    host = (urlparse(url).netloc or "").split(":")[0].lower()
    headers = {"User-Agent": UA, "Accept": "*/*", "Range": wanted}
    for suffix, referer in REFERERS.items():
        if _host_matches(host, (suffix,)):
            headers["Referer"] = referer
            break
    return headers


async def _open_upstream(client: httpx.AsyncClient, url: str, wanted: str):
    return await client.send(
        client.build_request("GET", url, headers=_upstream_headers(url, wanted)), stream=True
    )


@app.api_route("/api/stream", methods=["GET", "HEAD"])
async def stream(
    request: Request,
    url: str = Query(..., description="Media stream URL"),
    page: str | None = Query(None, description="Page the stream came from"),
    kind: str = Query("audio", description="audio | video"),
):
    """Range-aware proxy for media hosts a browser cannot fetch itself.

    Only allow-listed CDNs are proxied, so this cannot be used as an open relay.
    Signed URLs are bound to the IP that requested them, and a serverless host
    does not guarantee the same egress IP twice — so a refused URL is re-resolved
    from its page once and retried, all inside this single request.
    """
    if not _is_valid_http_url(url):
        raise HTTPException(status_code=400, detail="That doesn't look like a valid http(s) link.")
    host = (urlparse(url).netloc or "").split(":")[0].lower()
    if not _host_matches(host, PROXY_HOSTS):
        raise HTTPException(status_code=403, detail=f"{host or 'that host'} is not proxied by Sonora.")

    wanted = _slice_range(request.headers.get("range"))
    start, end = _slice_bounds(wanted)
    proxy = _proxy()
    client = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(20.0, read=30.0),
        **({"proxy": proxy} if proxy else {}),
    )
    try:
        upstream = await _open_upstream(client, _with_slice(url, start, end), wanted)
    except Exception as e:  # noqa: BLE001
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"Could not reach the media host: {e}"[:300])

    if upstream.status_code >= 400:
        await upstream.aclose()
        fresh = None
        if page and _is_valid_http_url(page) and _is_known_page(page):
            fresh = _healed_url(page, kind)
        if fresh and fresh != url and _host_matches(
            (urlparse(fresh).netloc or "").split(":")[0], PROXY_HOSTS
        ):
            try:
                upstream = await _open_upstream(client, _with_slice(fresh, start, end), wanted)
            except Exception as e:  # noqa: BLE001
                await client.aclose()
                raise HTTPException(status_code=502, detail=f"Could not reach the media host: {e}"[:300])
        if upstream.status_code >= 400:
            status_from_host = upstream.status_code
            await upstream.aclose()
            await client.aclose()
            raise HTTPException(
                status_code=502,
                detail=f"The media host refused the request ({status_from_host})."[:300],
            )

    passing = {}
    for key in ("content-type", "content-range", "accept-ranges", "etag", "last-modified"):
        if key in upstream.headers:
            passing[key.title()] = upstream.headers[key]
    passing.setdefault("Accept-Ranges", "bytes")
    passing["Cache-Control"] = "private, max-age=0, no-store"

    # Some CDNs ignore Range and answer 200 with the whole file. Keep the contract
    # honest: synthesise a 206 and skip into the stream instead of returning a body
    # far larger than a serverless response allows.
    synthetic = upstream.status_code == 200
    status = 206 if synthetic else upstream.status_code
    if synthetic:
        total = upstream.headers.get("content-length")
        end_actual = min(end, start + CHUNK - 1)
        passing["Content-Range"] = (
            f"bytes {start}-{end_actual}/{total}" if total else f"bytes {start}-{end_actual}/*"
        )
        passing.pop("Content-Length", None)

    if request.method == "HEAD":
        await upstream.aclose()
        await client.aclose()
        return Response(status_code=status, headers=passing)

    async def body():
        sent = 0
        skip = start if synthetic else 0
        try:
            async for chunk in upstream.aiter_bytes(64 * 1024):
                if skip:
                    if len(chunk) <= skip:
                        skip -= len(chunk)
                        continue
                    chunk = chunk[skip:]
                    skip = 0
                if sent + len(chunk) > CHUNK:
                    chunk = chunk[: CHUNK - sent]
                if chunk:
                    yield chunk
                    sent += len(chunk)
                if sent >= CHUNK:
                    break
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(body(), status_code=status, headers=passing)


@app.api_route("/api/art", methods=["GET", "HEAD"])
async def art(
    img: str | None = Query(None, description="Artwork URL"),
    page: str | None = Query(None, description="Page to look artwork up from"),
    probe: bool = Query(False, description="Report what happened instead of the image"),
):
    """Serve a cover image from this origin.

    Two jobs. Find the picture when the caller only has a page (the platform's
    oEmbed document names it), and hand the image over in a way the browser can
    actually use — some of these CDNs refuse a hotlink, and YouTube's are signed.

    The fetch is best-effort by design. If our own request fails for any reason
    the browser is redirected to the CDN instead, so an artwork problem can
    never turn into a broken player: an image is decoration, not content.

    `?probe=1` answers with what happened (host, upstream status, bytes) rather
    than the picture, because this path fails differently in a serverless
    runtime than it does locally and a 500 says nothing useful.
    """
    report: dict = {"ok": True, "resolved": img or None, "host": None, "upstream": None,
                    "bytes": 0, "action": None, "error": None}

    def answer(fallback_status: int, detail: str):
        if probe:
            report.update(ok=False, action="error", error=detail)
            return JSONResponse(report, status_code=200)
        raise HTTPException(status_code=fallback_status, detail=detail)

    try:
        if not report["resolved"] and page:
            if not _is_valid_http_url(page):
                return answer(400, "That doesn't look like a valid http(s) link.")
            report["resolved"] = _oembed(page).get("thumbnail") or None
    except Exception as e:  # noqa: BLE001
        return answer(502, f"oEmbed lookup failed: {e}"[:300])

    resolved = report["resolved"]
    if not resolved:
        return answer(404, "No artwork for that link.")
    if not _is_valid_http_url(resolved):
        return answer(400, "That doesn't look like a valid image URL.")

    host = (urlparse(resolved).netloc or "").split(":")[0].lower()
    report["host"] = host
    if not _host_matches(host, ART_HOSTS):
        return answer(403, f"{host or 'that host'} is not fetched by Sonora.")

    headers = {"User-Agent": UA, "Accept": "image/*,*/*;q=0.8"}
    for suffix, referer in REFERERS.items():
        if _host_matches(host, (suffix,)):
            headers["Referer"] = referer
            break

    proxy = _proxy()
    try:
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=httpx.Timeout(6.0, connect=4.0),
            **({"proxy": proxy} if proxy else {}),
        ) as client:
            res = await client.get(resolved, headers=headers)
        report["upstream"] = res.status_code
        body = res.content[:ART_MAX] if res.status_code < 400 else b""
        report["bytes"] = len(body)
        if body:
            media = (res.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
            if not media.startswith("image/"):
                media = "image/jpeg"
            if probe:
                report.update(action="served", media=media)
                return JSONResponse(report)
            return Response(
                content=body,
                media_type=media,
                headers={"Cache-Control": "public, max-age=86400, s-maxage=604800"},
            )
    except Exception as e:  # noqa: BLE001
        report["error"] = f"{type(e).__name__}: {e}"[:300]

    # the CDN is reachable from the viewer, or the fetch was slow — let the
    # browser try it directly rather than showing no picture at all
    if probe:
        report.update(action="redirect")
        return JSONResponse(report)
    return RedirectResponse(
        resolved,
        status_code=302,
        headers={"Cache-Control": "public, max-age=300"},
    )


@app.get("/api/health")
def health():
    # the yt-dlp version and impersonation flag belong here: they are the first
    # things to look at when a platform suddenly refuses extraction
    return {
        "ok": True,
        "service": "sonora",
        "version": "1.0.0",
        "ytdlp": yt_dlp.version.__version__,
        "impersonate": _impersonation_available(),
        "proxy": bool(_proxy()),
    }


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
