# Sonora

**Live:** <https://sonoraplays.vercel.app>

Paste a link from TikTok, Instagram, YouTube, X or SoundCloud and the audio plays in the
browser — queue, transport controls, volume, shuffle and repeat included. The queue
starts empty and is kept in the browser, so what you paste is still there next visit.

UI: light (default) and dark glass themes — switch in the sidebar, the choice is
remembered — source filtering, keyboard transport, and motion that respects
`prefers-reduced-motion`.

![background](static/img/background.jpg)

## How it works

```
┌─────────────┐   paste URL    ┌──────────────────────┐   direct audio URL   ┌─────────────┐
│   Browser   │ ─────────────▶ │  FastAPI  /api/extract│ ──────────────────▶ │   Browser   │
│  (UI + <audio>)             │  + yt-dlp (server-side)│                     │  <audio>    │
└─────────────┘ ◀───────────── └──────────────────────┘   metadata (title,   └─────────────┘
                  JSON response   resolves the link       thumb, duration)
```

1. You paste a link into the UI.
2. The backend asks **yt-dlp** (the same engine behind `yt-dlp`/youtube-dl) to resolve
   the link to a **direct audio stream URL** + metadata (title, thumbnail, duration,
   source). yt-dlp runs server-side because browsers can't scrape those sites directly
   (CORS).
3. The frontend drops that URL into an HTML5 `<audio>` element and renders it in the
   queue — custom transport bar takes over.

Where the source also serves a progressive MP4, the stage and the video-capture
surface show it, muted and mirrored to the audio transport. Streams that are
signed against the server's IP (YouTube) or that refuse the browser are relayed
through `/api/stream`, a 2 MB-sliced range proxy restricted to known CDN hosts.

Why server-side? TikTok/Instagram/YouTube block cross-origin scraping, so a small
backend is required. Everything else (UI, queue, player) is static HTML/CSS/JS.

## Run locally

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn server:app --host 0.0.0.0 --port 8000
# open http://localhost:8000
```

The app starts with an empty queue — paste a link and it appears in the rail on the
right (desktop) or in the track table (phones and tablets), then plays.

## Deploy (Vercel)

The repo is already shaped for Vercel's Python runtime — it auto-detects the FastAPI
app in `server.py`:

- `requirements.txt` → dependencies installed at build time (includes `yt-dlp`)
- `server.py` → the function entrypoint (`app`)
- `vercel.json` → 60 s function duration + excludes `.venv` from the bundle

```bash
# via the Vercel CLI, or connect the repo in the dashboard
npx vercel --prod
```

Extraction needs a host that can actually reach TikTok/Instagram/YouTube — a local
machine with internet or a deployed function both work; a network-restricted sandbox
will not.

## Cookies (private / Instagram content)

Some Instagram posts and age-restricted videos need your session cookies:

1. Export your browser cookies for the site as `cookies.txt` (Netscape format —
   extensions like *Get cookies.txt LOCALLY*).
2. Drop it next to `server.py`. yt-dlp picks it up automatically
   (`SONORA_COOKIES` env var overrides the path).

`cookies.txt` is git-ignored — never commit it.

## When YouTube says "Sign in to confirm you're not a bot"

That message is about the **server's IP**, not your link. YouTube refuses most
datacenter ranges, and Vercel is one. Two things happen automatically before you
see it:

1. The backend retries the link through alternative YouTube player clients
   (`tv`, then `tv_simply`/`web_safari`, then `android_vr`). YouTube decides per
   client whether to run the bot check, so one of them often still answers. The
   client that worked is remembered and used first for the next link.
2. If every client is refused, the app says so plainly instead of showing
   yt-dlp's raw error, and the artwork stays on screen.

If YouTube still refuses, the deployment needs a signed-in cookie jar:

```bash
# 1. export cookies for youtube.com with a browser extension
#    (Get cookies.txt LOCALLY), as Netscape format
# 2. base64 it so it survives an env var
base64 -w0 cookies-youtube.txt > yt-cookies.b64
```

To see which client is answering (or that none is), call the diagnostic route —
it always returns 200, so it reads cleanly in logs:

```bash
curl "https://sonoraplays.vercel.app/api/diagnose?url=https://www.youtube.com/watch?v=ID"
# {"ok":true,"client":["tv"],"cookies":false,"has_audio":true,...}
# {"ok":false,"blocked":true,"detail":"Sign in to confirm you’re not a bot.",...}
```

Then in Vercel → Project → Settings → Environment Variables add **`YT_COOKIES`**
with that base64 string (raw Netscape text works too), and redeploy. The app
writes it to `/tmp` on first use; nothing is committed.

Use a **throwaway Google account for this**, not your personal one. A datacenter
IP plus automation is exactly the pattern YouTube flags, and a flagged account
can be restricted. The account only needs to be signed in — it does not need any
subscriptions or history.

## Keeping extraction working

`requirements.txt` asks for `yt-dlp[curl-cffi]`, and the extra is not decoration:
TikTok's extractor fetches its page with `impersonate=True`. Without `curl_cffi`
yt-dlp cannot pretend to be a browser, TikTok answers with a challenge page that
has no `__UNIVERSAL_DATA_FOR_REHYDRATION__`, and the app reports *"Unable to
extract universal data for rehydration"*. Keeping the extra installed is the
difference between TikTok working and not.

`/api/health` reports both facts, so a stale build is visible immediately:

```json
{"ok":true,"service":"sonora","version":"1.0.0","ytdlp":"2026.12.12","impersonate":true}
```

If a platform breaks after a site change, the order is: check that JSON, update
the yt-dlp pin, redeploy. Extractor fixes land upstream in days.

### Artwork

A resolved track often arrives with no picture: TikTok only carries a thumbnail
when the rehydrated page exposes one, YouTube signs its, Instagram wants a
token. So `/api/extract` falls back to the platform's **oEmbed** document
(`youtube.com/oembed`, `tiktok.com/oembed`, `soundcloud.com/oembed`,
`vimeo.com/api/oembed.json`), which carries a thumbnail and a real title, and
returns an `art` path next to `thumbnail`.

`/api/art?img=<url>` (or `?page=<url>` to look the image up first) serves the
bytes from this origin with a week-long cache. That exists because several of
those CDNs refuse a browser hotlink; a same-origin URL also keeps the referer
off the request. Only allow-listed image hosts are fetched, so it is not an open
relay (`/api/art?img=http://169.254.169.254/…` → 403). The fetch is best-effort:
if our own request fails or is slow the browser is redirected to the CDN
instead, because an artwork problem must never become a broken player. In the
player, a failed image retries once through `/api/art?page=…` and then settles
into the empty state, which shows the platform's mark rather than a note glyph.


## The material

Sonora is drawn as one soft-UI surface. The page, the cards and the controls
share a single colour (`#E4E7EC` pale, `#262A32` dark), and every shape is
pressed out of it with the same two shadows — white top-left, cool
`#97A1B4` bottom-right — with `inset` versions for wells and pressed states.
Ink is `#2F343C`, muted `#8F97A5`, and one orange `#FF7440` carries action.
Geist and Geist Mono (SIL OFL, `static/fonts/`) set the type.

Soft shadows are decoration, not boundaries: the research is blunt that twin
blurred shadows measure around 1.6:1 against the surface, under the 3:1 WCAG
2.2 asks of a control edge. So every control also carries a hairline edge
(`--neu-hair`), a visible focus ring, and text at 4.5:1. Touch targets are
44px below 780px.


## Watch mode (watch an embed when the server is refused)

Some links cannot be extracted from a datacenter at all, so Watch mode hands the
picture to the platform: the embed loads from the **viewer's** IP, which is not
blocked. Paste a link, and a *Watch in the platform player* button appears when
the link has one.

| Pasted link | Loaded player |
| --- | --- |
| `youtube.com/watch?v=`, `youtu.be/`, `/shorts/` | `youtube-nocookie.com/embed/ID` (keeps `t=`/`start=`) |
| `tiktok.com/@user/video/ID` | `tiktok.com/embed/v2/ID` |
| `instagram.com/p|reel|tv/CODE` | `instagram.com/…/embed/` |
| `vimeo.com/ID` (and `/ID/hash`) | `player.vimeo.com/video/ID` |
| `soundcloud.com/…` | `w.soundcloud.com/player/?url=…` |
| `facebook.com/…`, `fb.watch/…` | `facebook.com/plugins/video.php` |

The frame is built by us, never from pasted HTML: fixed hosts, `sandbox`, `allow`,
`referrerpolicy` and `loading` set in markup. Add a host by adding a rule to
`watchTarget()` and a test to the suite — nothing else takes user input as markup.

The surface is a card, not a caption: a header with the platform's mark and the
word *Watch*, two controls (**open on the platform**, **leave**), and a 16:9
viewport. No URL, no handle, no explanatory paragraph — the platform's own player
already names what it is playing. Portrait videos (TikTok, Reels) letterbox inside
the 16:9 frame by design.

**What Watch mode costs** — and why it is a separate mode, not the player:

- the platform owns seek, volume and the sound; our transport is hidden, not greyed
  out, because a cross-origin iframe cannot be controlled or measured
- our `<audio>` is paused on entry and cannot resume while watching (no double audio)
- leaving the stage, pressing Esc or starting another track stops the embed (the
  frame is pointed at `about:blank`, which actually ends playback)
- the `P` poster export cannot capture an iframe, so Watch mode is not a way to
  make posters

TikTok's embed endpoint answers 400 to a request without a browser referer, which
means it cannot be verified from a script — the header always carries an *open on
the platform* control for exactly that case.

## TikTok and YouTube judge the IP — the honest situation

Both platforms refuse Vercel's datacenter IPs, and this is measured, not assumed.
`/api/diagnose` reads TikTok's own JSON out of the page:

```json
{"statusCode": 10204, "has_item": false, "rehydration": true, "bytes": 440060}
```

A full 440 KB page arrives, and inside it TikTok says *"Your IP address is blocked
from accessing this post"*. YouTube does the same thing to every player client from
`iad1` and `bom1`. No amount of retrying, impersonating or client-switching changes
a refusal that the platform makes about the address itself.

What still works from Vercel: SoundCloud, X, Vimeo, Bandcamp, Reddit and most other
yt-dlp sources — verified, `{"ok":true,"has_audio":true}`.

Three ways to get TikTok and YouTube back, in order of effort:

1. **`SONORA_PROXY`** — set it to any HTTP proxy with a residential IP
   (`http://user:pass@host:port`). It is used for extraction, for the media relay
   in `/api/stream`, and for the probe. Everything else stays on Vercel. This is
   the shortest path.
2. **Self-host the backend** on a home connection (the app is one FastAPI file)
   and point the frontend at it.
3. **Accept it** — the message the app shows is accurate, and the rest of the
   sources keep working.

## TikTok refuses the IP intermittently

TikTok's answer to the same URL alternates between a 1 KB JS challenge and the
real 400 KB page, because extraction runs from a datacenter IP. Two things are
done about it:

- `extractor_retries` is raised, and a TikTok refusal that looks like the IP
  check is retried up to three times before the app gives up.
- `TIKTOK_COOKIES` is accepted (raw Netscape text or base64) and merged with
  `YT_COOKIES` into a single jar, because the two platforms gate independently.

Export cookies for `tiktok.com` from a browser where a **throwaway** account is
signed in, base64 it, add it as `TIKTOK_COOKIES` in Vercel, redeploy. That is the
reliable answer when the IP is what TikTok objects to.

## Choosing a Vercel region (it matters more than it looks)

The functions run in `sin1` for a reason. Extraction is judged by the IP, and the
region changes that IP:

- `bom1` (Mumbai) → TikTok answers with a redirect to `tiktok.com/in/about`, its
  region-block page, and every TikTok link fails with *"Unexpected response from
  webpage request"*. TikTok is not available in India.
- `sin1` (Singapore) → TikTok serves the real video page.
- YouTube is refused from every region tested so far (`iad1`, `bom1`); it needs
  cookies, see above.

`/api/diagnose` reports the redirect, which is how this was found:

```json
"probe": {"status": 200, "final_url": "https://www.tiktok.com/in/about", "rehydration": false}
```

A `final_url` that is not the link you asked for means the region is blocked, not
that the extractor is broken.

## Supported sources

Anything [yt-dlp supports](https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md):
TikTok, Instagram, YouTube (videos, Shorts, Music), X/Twitter, Facebook, SoundCloud,
Bandcamp, Vimeo, Reddit, Twitch clips, and ~1,000 more.

Notes:

- Stream URLs are **signed and expire** — if playback fails later, re-paste the link.
- HLS-only streams (`.m3u8`) can't play in a plain `<audio>` tag; most sources provide
  progressive MP4/M4A alternatives and the backend prefers those.

## Keyboard

| Key | Action |
| --- | --- |
| `Space` | play / pause |
| `←` / `→` | seek ±5 s |

## Be decent

This is a **personal-use** tool. The audio you play belongs to its creators and the
platforms it comes from — don't redistribute, re-upload, or monetize extracted content,
and respect each platform's terms of service and your local copyright law.

## Layout

```
server.py                  FastAPI app: /api/extract (yt-dlp), /api/health, static routes
vercel.json                Vercel function config (duration, bundle excludes)
requirements.txt           fastapi · uvicorn · yt-dlp
static/index.html          UI shell + icon sprite
static/styles.css          glass + motion design system
static/app.js              player, queue, source filter, extraction flow
tools/ui-test/             jsdom + cascade + geometry checks (no browser needed)
tools/api-test/            offline backend checks (YouTube bot-check fallback)
static/img/                generated backdrop art (both themes)
```

## Checks

```bash
cd tools/ui-test && node test.mjs && node cascade.mjs && node geometry.mjs
.venv/bin/python tools/api-test/youtube-fallback.py
```

The Node suite covers the DOM and the public endpoints. The Python script covers
the one path the Node suite cannot reach without the internet: YouTube's bot
check, the client fallbacks, and the cookie jar.
