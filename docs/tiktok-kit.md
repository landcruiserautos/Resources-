# TikTok kit — @sonoraplays

Everything here assumes the account that already exists: **@sonoraplays**, no face,
no voice, no editing software beyond the browser. The account's job is not to be a
brand channel; it is to be the proof that the player works, and to send people to
`sonoraplays.vercel.app`.

## What you post

Screen recordings of the player itself. That is the whole format. A link goes in,
audio comes out, the glass UI does the visual work.

| Video | What happens on screen | Why it works |
| --- | --- | --- |
| 1 | Paste a TikTok link, it plays, the card fills with artwork | Shows the exact thing the viewer wants to do with the app |
| 2 | Paste a YouTube or Instagram link — the "wait, that works too?" beat | Widens the promise past TikTok |
| 3 | Poster export (`P`) — the 1080×1920 card appears with the handle on it | Proves the tool makes content, not just plays it |

Post them in that order. Video 1 carries the account.

## Recording, in order

1. Open `https://sonoraplays.vercel.app` in Chrome at 1920×1080.
2. Paste the link, press **Enter**, let the track start.
3. Press `R` (phone-native frame), then `G` (safe-zone guide).
4. Play, wait about two seconds so the first frame is not a loading state.
5. Record 8–12 seconds with OBS — the recipe is in `docs/tiktok-plan.md` §9.
6. Press `Esc` to leave capture mode, mute Mic/Aux, stop.
7. Trim to 8–12 s, then post from the phone.

The safe band drawn by `G` keeps your card undimmed by TikTok's own UI. Nothing
you place inside the dashed guide gets covered by captions or buttons.

## Captions

Short, lower-case, one idea. Three templates:

1. `paste the link. press play. that's the whole app.`
2. `you can listen to a tiktok without watching it`
3. `no download. no account. just the link.`

Second line, optional, one of:

- `sound on for the first 3 seconds`
- `works with youtube + instagram too`

## Hashtags

Three to five, never a wall. Mix one broad with two specific:

- Broad: `#fyp` `#foryou` `#music`
- Specific: `#musictok` `#listen` `#nowplaying` `#tiktokmusic` `#webtools`
- Own: `#sonora` (use it every time so the account has one feed)

Do not stuff ten hashtags in. It reads as spam and the algorithm already knows
what the video is.

## Rules that actually matter

- **No copyrighted audio in your recordings.** The video is a screen recording of
  *someone else's* post. TikTok's fingerprinting catches that; three strikes is a
  ban. Record with the tab muted if you need to stay safe, or pick links you own.
- **TikTok's own sound library is capped at 60 s** for most tracks — not relevant
  to your recordings, but it is why the app never promises full songs from TikTok.
- **Creator Rewards is not available in Pakistan.** Do not build the plan around
  monetisation. The account's value is traffic to the site.
- **No clickable link in captions** until 1,000 followers. The handle is stamped
  into every exported poster instead — that is the loop.
- Post from the phone, not the desktop uploader. Reach is measurably better.
- One video a day beats five in one night, then nothing for a week.

## After posting

- Pin the best-performing video to the profile.
- Put `sonoraplays.vercel.app` in the bio as plain text (it is not clickable yet,
  but people type it).
- Reply to every comment for the first hour — that is the cheapest reach there is.
