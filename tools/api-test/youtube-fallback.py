#!/usr/bin/env python3
"""Offline checks for the YouTube bot-check fallback.

The DOM suite in tools/ui-test talks to a live server and never touches the
network, so it cannot exercise this. Everything here runs against fakes:
no YouTube, no internet, no yt-dlp downloads.

    .venv/bin/python tools/api-test/youtube-fallback.py
"""

import asyncio
import base64
import os
import pathlib
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))

import httpx  # noqa: E402
import yt_dlp  # noqa: E402

import server as S  # noqa: E402

FAILED = []


def check(name, ok, detail=""):
    print(("  \u2713 " if ok else "  \u2717 ") + name + ("" if ok else f"  -> {detail}"))
    if not ok:
        FAILED.append(name)


BLOCKED = "ERROR: [youtube] nn5PgeXMq8w: Sign in to confirm you\u2019re not a bot."


def fake_ydl(behaviour):
    """A YoutubeDL stand-in; `behaviour(client)` returns info or raises."""
    calls = []

    class Fake:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def extract_info(self, url, download=False):
            client = self.opts.get("extractor_args", {}).get("youtube", {}).get("player_client", ["default"])
            calls.append(client)
            return behaviour(client)

    return Fake, calls


def blocked_info(client):
    raise yt_dlp.utils.DownloadError(BLOCKED)


def ok_on_tv(client):
    if client == ["tv"]:
        return {
            "formats": [{"url": "https://rr1---sn.a.googlevideo.com/x", "acodec": "mp4a",
                         "ext": "m4a", "protocol": "https"}],
            "webpage_url": "https://www.youtube.com/watch?v=abc",
            "title": "Test",
        }
    raise yt_dlp.utils.DownloadError(BLOCKED)


async def run():
    transport = httpx.ASGITransport(app=S.app)

    # ---- message classification --------------------------------------------
    check("bot check is recognised", S._looks_blocked(BLOCKED))
    check("a private video is not a bot check",
          not S._looks_blocked("ERROR: Private video. Sign in if you've been granted access"))
    # ---- TikTok needs browser impersonation, not just a version bump -------
    import yt_dlp as _yt
    check("yt-dlp is recent enough for the TikTok extractor",
          tuple(int(x) for x in _yt.version.__version__.split(".")[:2]) >= (2026, 12),
          _yt.version.__version__)
    check("curl_cffi is installed, so impersonate=True can actually impersonate",
          S._impersonation_available())

    # ---- an egress proxy is optional but must reach every outbound path ------
    check("no proxy by default", S._ydl_options().get("proxy") is None)
    os.environ["SONORA_PROXY"] = "http://127.0.0.1:8888"
    check("SONORA_PROXY reaches yt-dlp",
          S._ydl_options().get("proxy") == "http://127.0.0.1:8888", S._ydl_options().get("proxy"))
    check("health reports the proxy switch", S.health()["proxy"] is True)
    os.environ.pop("SONORA_PROXY", None)
    check("yt-dlp never tries to write a cache on a read-only filesystem",
          S._ydl_options().get("cachedir") is False)

    check("YouTube hosts are recognised",
          S._is_youtube("https://www.youtube.com/watch?v=a")
          and S._is_youtube("https://youtu.be/a")
          and not S._is_youtube("https://www.tiktok.com/@a/video/1"))

    # ---- the cookie jar comes from the environment --------------------------
    jar = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tx\n"
    for label, blob in (("raw", jar), ("base64", base64.b64encode(jar.encode()).decode())):
        os.environ["YT_COOKIES"] = blob
        path = S._cookies_path()
        check(f"YT_COOKIES ({label}) becomes a cookie file",
              bool(path) and "SID" in pathlib.Path(path).read_text(), path)
    os.environ["YT_COOKIES"] = "not a cookie jar"
    check("a junk YT_COOKIES value is ignored instead of crashing", S._cookies_path() is None)
    del os.environ["YT_COOKIES"]

    # two jars merge: YouTube and TikTok gate independently
    os.environ["YT_COOKIES"] = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tyt\n"
    os.environ["TIKTOK_COOKIES"] = "# Netscape HTTP Cookie File\n.tiktok.com\tTRUE\t/\tTRUE\t0\tsid_tt\ttt\n"
    merged = pathlib.Path(S._cookies_path()).read_text()
    check("YT_COOKIES and TIKTOK_COOKIES merge into one jar",
          "SID" in merged and "sid_tt" in merged, merged[:80])
    os.environ.pop("YT_COOKIES", None)
    os.environ.pop("TIKTOK_COOKIES", None)

    async with httpx.AsyncClient(transport=transport, base_url="http://local") as client:
        # ---- every client blocked ------------------------------------------
        Fake, calls = fake_ydl(blocked_info)
        S.yt_dlp.YoutubeDL = Fake
        S._yt_client_hit = 0
        r = await client.get("/api/extract", params={"url": "https://www.youtube.com/watch?v=nn5PgeXMq8w"})
        check("every YouTube client is tried before giving up",
              len(calls) == len(S.YT_CLIENTS), calls)
        check("the status is 422, not a crash", r.status_code == 422, r.status_code)
        check("the message names the real cause and the fix",
              "bot" in r.json()["detail"] and "YT_COOKIES" in r.json()["detail"], r.json()["detail"][:80])

        # ---- the fallback wins, and is remembered ---------------------------
        Fake, calls = fake_ydl(ok_on_tv)
        S.yt_dlp.YoutubeDL = Fake
        S._yt_client_hit = 0
        ok = await client.get("/api/extract", params={"url": "https://www.youtube.com/watch?v=abc"})
        check("a client that answers rescues the link", ok.status_code == 200, ok.status_code)
        check("the winning client is remembered", S._yt_client_hit == 1, S._yt_client_hit)
        calls.clear()
        again = await client.get("/api/extract", params={"url": "https://www.youtube.com/watch?v=abc"})
        check("the next request goes straight to it, one extraction",
              len(calls) == 1 and calls[0] == ["tv"], calls)
        check("resolved audio is routed through the IP-safe proxy",
              again.json()["requires_proxy"] is True and "/api/stream?" in again.json()["proxy_url"])

        # ---- TikTok refusals are retried, since they are intermittent ------
        Fake, calls = fake_ydl(blocked_info)
        S.yt_dlp.YoutubeDL = Fake
        calls.clear()

        def tiktok_blocked(client):
            calls.append(client)
            raise yt_dlp.utils.DownloadError(
                "[TikTok] 1: Your IP address is blocked from accessing this post")
        Fake, calls = fake_ydl(tiktok_blocked)
        S.yt_dlp.YoutubeDL = Fake
        blocked_tt = await client.get("/api/extract", params={"url": "https://www.tiktok.com/@a/video/1"})
        check("a TikTok IP refusal is retried before it fails",
              1 < len(calls) <= 2 + len(S.YT_CLIENTS), len(calls))
        check("the TikTok refusal still ends as a clean 422", blocked_tt.status_code == 422, blocked_tt.status_code)

        # ---- other platforms never retry -----------------------------------
        Fake, calls = fake_ydl(blocked_info)
        S.yt_dlp.YoutubeDL = Fake
        again = await client.get("/api/extract", params={"url": "https://www.tiktok.com/@a/video/1"})
        check("a non-YouTube failure is an answer, not a retry", len(calls) == 1, calls)

        # ---- the diagnostic endpoint ---------------------------------------
        Fake, calls = fake_ydl(blocked_info)
        S.yt_dlp.YoutubeDL = Fake
        S._yt_client_hit = 0
        diag = await client.get("/api/diagnose",
                                params={"url": "https://www.youtube.com/watch?v=nn5PgeXMq8w"})
        body = diag.json()
        check("diagnose answers 200 even when the link is blocked",
              diag.status_code == 200 and body["ok"] is False and body["blocked"] is True, body)
        check("diagnose reports the yt-dlp version and impersonation support",
              body.get("ytdlp") and "impersonate" in body, body)

        Fake, calls = fake_ydl(ok_on_tv)
        S.yt_dlp.YoutubeDL = Fake
        S._yt_client_hit = 0
        diag = await client.get("/api/diagnose", params={"url": "https://www.youtube.com/watch?v=abc"})
        body = diag.json()
        check("diagnose names the client that answered",
              body["ok"] is True and body["client"] == ["tv"] and body["has_audio"] is True, body)


try:
    asyncio.run(run())
finally:
    for name in ("sonora-cookies.txt",):
        p = os.path.join(tempfile.gettempdir(), name)
        if os.path.exists(p):
            os.remove(p)

print()
if FAILED:
    print(f"{len(FAILED)} check(s) FAILED")
    sys.exit(1)
print("All fallback checks passed \u2705")
