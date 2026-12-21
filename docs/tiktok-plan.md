# Sonora on TikTok — faceless, ~40 minutes a week

## 1. Account

Reuse `@lavourbags`. 4 followers, no violations — nothing to lose, and you skip the new-account cold start.

- **Handle:** one word, product-shaped. Candidates: `sonora.audio`, `usesonora`, `sonora.sounds`, `linktosong`. Availability can only be checked in the app — take the first that's free. Handle changes are rate-limited, so this is a one-shot decision.
- **Name:** `Sonora` · **Bio:** `paste a link → it plays`
- **Photo:** `assets/brand/pfp-focus-1080.png` — the glass panel with the green→cyan meter on the room backdrop. Checked circle-cropped at 32/48/64px (`assets/brand/pfp-legibility.png`); use this one, not the wider `pfp-1080.png`, because the bars need to survive a small avatar.
- **Account type:** Personal. Never Business — Business accounts lose the full sound library and trending sounds.
- **Link in bio:** `https://sonoraplays.vercel.app` — short enough to say out loud, no suffix.

## 2. Audio rule (the only thing that can kill this account)

Your recording is muted. The song comes from **TikTok's own in-app library**, chosen at upload. The visual is the player; the sound is licensed by TikTok.

- If the song isn't in TikTok's library, skip it — or DM the artist for permission and keep the screenshot.
- Never lower the volume of a copyrighted track to hide it. TikTok fingerprints the signal, not the level.
- Strikes expire in 90 days; TikTok bans at roughly three copyright strikes.
- Reels and Shorts need their audio re-added natively on each platform. TikTok's licence covers TikTok only.

## 3. The template (build once, 2 minutes per post after)

CapCut or any editor, saved as a reusable template:

| Element | Spec |
|---|---|
| Frame | 1080 × 1920, 9:16 |
| Length | 7–10 s |
| Clip 1 | 0.0–0.4 s: black or blurred frame + hook text (first frame must move) |
| Clip 2 | 0.4 s–end: screen recording, paste → resolve → play |
| Overlay | one text block, top third, same font/weight/position every time |
| End card | last 0.5 s: `@yourhandle`, small, bottom |
| Music | none in the edit — added in the TikTok upload screen |

The repeatable parts are the frame, the text position and the end card. Only the song title and the recording change.

## 4. First 9 posts

Post one a day. Do not post twice in a day, do not post five at once.

| # | Concept | Hook text on screen | Caption |
|---|---|---|---|
| 1 | Launch | `I made a thing that turns any link into a song` | drop a link and I'll play it |
| 2 | Waveform guess | `name this in 3 seconds` | no skips — answer in the comments |
| 3 | Unfindable | `this song isn't on Spotify` | found it on a link nobody saved |
| 4 | Comment request | screenshot the comment, then play it | you asked, so here it is |
| 5 | 2am link | `POV: someone sends you a link at 2am` | we all have that friend |
| 6 | Deleted track | `deleted from streaming, still playable here` | archives are undefeated |
| 7 | Silent loop | one word only: `satisfying` | no thoughts |
| 8 | Stitch bait | `stitch this with the link you're embarrassed about` | I'll play the best one |
| 9 | Week 1 recap | `the 8 songs you sent me this week` | day 1 of the playlist |

## 5. The weekly loop (~40 minutes)

1. **20 min, one sitting.** Pick 7 songs, screen-record 7 clips back to back. Don't edit between recordings.
2. **15 min.** Load the template 7 times, swap the clip and the title text.
3. **5 min.** Schedule the 7 uploads, one per day, same slot. Add the in-app sound at each upload.

Comments are the growth engine: reply to a request with a video *about that request* instead of text. It doubles the number of posts for the same effort and it's the only format that reliably repeats.

## 6. What to check after 2 weeks

- **Retention at 3 s** — if it's under ~50%, the hook frame is the problem, not the song.
- **Which concept wins** — kill the two weakest, make three more of the winner.
- **Follower-to-comment ratio** — comments matter more than likes here, because requests are your content supply.

Ignore view counts on single posts. Two weeks is the shortest window where a signal exists.

## 7. Don'ts

- No watermarked TikTok exports re-uploaded to Reels — Meta downranks them.
- No `#fyp #viral #foryou` walls. Two descriptive hashtags, maximum.
- No trending-audio clip where the audio is the only thing happening — the player must be visible in the first second.
- No on-screen explanation of how the app works. One line of text per video, ever.

## 8. Assets

| File | Use |
|---|---|
| `assets/brand/pfp-focus-1080.png` | TikTok / Instagram avatar — tight crop, reads at 32px |
| `assets/brand/pfp-1080.png` | Same icon, wider framing — app stores, GitHub org avatar |
| `assets/brand/pfp-legibility.png` | Proof sheet: circle-masked at 32/48/64px on dark and light |
| `assets/brand/banner-youtube-2048x1152.png` | YouTube channel art (safe area: keep a handle inside the central 1235×338) |
| `assets/brand/banner-x-1500x500.png` | X / Twitter header, bottom-biased so the waveform stays in frame |
| `assets/brand/og-1200x630.png` | Master link-preview card; the app serves a 91 KB `og.jpg` version |
| `assets/brand/banner.png`, `pfp.png` | Untouched originals |

TikTok has no profile banner. The cover grid of your videos *is* the banner, so those nine thumbnails matter more than any header image.

## 9. Recording with the capture modes

The app has three capture modes so a take doesn't need CapCut compositing.

| URL | What it does | Key |
|---|---|---|
| `?reel=1` | Phone-native frame: artwork, title, meta line, animated meter, domain tag. Nothing else on screen. | `R` toggles |
| `?clean=1` | Landscape with sidebar, right panel and footer extras hidden, hero and queue scaled up. | `C` toggles |
| `?safe=1` | Dashed guide for TikTok's UI-safe band (add it with `G` inside reel mode). | `G` |

`P` saves a 1080×1920 poster PNG of the current track. `Esc` leaves reel mode.

**Why the guide sits where it does.** On a 1080×1920 frame TikTok covers roughly the top 250px (tabs), the bottom 600px (username, caption, sound line) and ~150px down the right edge (like/comment/share). The clear band is about y 250–1300, x 120–860 — a little above and left of centre. Reel mode centres its content inside that band, so nothing important lands under the interface.

**Poster caveat.** Artwork is drawn when the image host allows cross-origin reads. TikTok and YouTube CDNs often don't, and then the poster falls back to the brand meter instead of the cover — still a clean card, just not the real artwork.

## 10. Video, not just artwork

When a source offers a progressive MP4 (TikTok, Instagram and X usually do), the stage and the reel surface play the actual video instead of the cover image. It is muted — the sound still comes from the audio element, so seek, volume, shuffle and the sleep timer behave exactly as before.

- Video is fetched separately (`/api/video`) *after* audio starts, so a take doesn't wait on it.
- No progressive file, or a blocked CDN: the artwork stays. Nothing breaks.
- YouTube streams are signed against the IP that asked for them, so the browser's own request is rejected. `/api/extract` and `/api/video` therefore return `proxy_url` + `requires_proxy`, and the player fetches YouTube (and any CDN that refuses the browser) through `/api/stream`, a range-aware proxy on our own domain.
- Because the proxy path exists, YouTube now plays a real picture too: muxed formats first, then a video-only track built for 1080p — the video surface is muted anyway, so a picture-only stream is enough.
- `/api/stream` only forwards allow-listed CDN hosts (`googlevideo`, `tiktok`, `fbcdn`, `twimg`, `sndcdn`, …), clamps every range to 2 MB so a serverless response stays small, and sends the referer those CDNs expect. Anything else is a 403.
- In reel mode the art slot switches to 9:16 when a video is attached, so a vertical TikTok fills the frame properly.

Links expire, so resolved video URLs are kept in memory only and never saved with the queue.
