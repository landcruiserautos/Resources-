#!/usr/bin/env python3
"""Synthesize seamless-loop demo tracks (royalty-free, generated locally).

Each track is written as 16-bit mono WAV. Notes wrap around the buffer end so
every file loops perfectly in the browser player.
"""
import numpy as np
import wave
import os

SR = 22050
OUT_DIR = os.path.dirname(os.path.abspath(__file__))


def env(n, attack, decay, sustain_level=0.0, release=0.0, hold=0.0):
    """Simple AHDSR envelope of n samples."""
    a = max(1, int(attack * SR))
    h = int(hold * SR)
    d = max(1, int(decay * SR))
    r = max(1, int(release * SR))
    e = np.zeros(n)
    idx = 0
    seg = min(a, n)
    e[:seg] = np.linspace(0, 1, seg, endpoint=False)
    idx = seg
    if idx < n and h:
        seg = min(h, n - idx)
        e[idx:idx + seg] = 1.0
        idx += seg
    if idx < n:
        seg = min(d, n - idx)
        e[idx:idx + seg] = np.linspace(1, sustain_level, seg, endpoint=False)
        idx += seg
    if idx < n and sustain_level > 0:
        seg = min(max(0, n - idx - r), n - idx)
        e[idx:idx + seg] = sustain_level
        idx += seg
    if idx < n:
        seg = n - idx
        start = e[idx - 1] if idx > 0 else sustain_level
        e[idx:] = np.linspace(start, 0, seg)
    return e


def lowpass(x, cutoff):
    """One-pole lowpass."""
    a = np.exp(-2 * np.pi * cutoff / SR)
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc
        y[i] = acc
    return y


def lowpass_fast(x, cutoff):
    """Vectorized approximation via cumulative IIR through scipy-free trick."""
    a = np.exp(-2 * np.pi * cutoff / SR)
    # use lfilter-equivalent with numpy only: iterative but on float32 chunks
    from math import exp
    y = np.empty_like(x)
    acc = 0.0
    b = 1 - a
    for i in range(x.shape[0]):
        acc = b * x[i] + a * acc
        y[i] = acc
    return y


def highpass(x, cutoff):
    return x - lowpass_fast(x, cutoff)


def note_freq(semi):
    """MIDI-ish: semi = semitones from A4 (440)."""
    return 440.0 * (2 ** (semi / 12))


def wrap_add(buf, start, sig):
    """Add sig into buf at sample `start`, wrapping around the end (seamless)."""
    n = len(buf)
    start = int(start) % n
    end = start + len(sig)
    if end <= n:
        buf[start:end] += sig
    else:
        first = n - start
        buf[start:] += sig[:first]
        buf[:end - n] += sig[first:]


def kick(dur=0.5, f0=120, f1=45, tau=0.13, amp=0.9):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / 0.035)
    phase = 2 * np.pi * np.cumsum(f) / SR
    e = np.exp(-t / tau)
    click = np.exp(-t / 0.002) * 0.25 * np.random.default_rng(1).standard_normal(n)
    return (np.sin(phase) * e + click * e) * amp


def snare(dur=0.35, amp=0.5, seed=2):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    body = np.sin(2 * np.pi * 185 * t) * np.exp(-t / 0.06)
    s = highpass(noise, 900) * np.exp(-t / 0.10) * 0.8 + body * 0.5
    return s * amp


def hat(dur=0.08, amp=0.22, seed=3, closed=True):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    s = highpass(noise, 6500) * np.exp(-t / (0.03 if closed else 0.12))
    return s * amp


def rhodes(freq, dur, amp=0.5, detune=0.004):
    """Electric-piano-ish tone: fundamental + bell harmonics, soft attack."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = (
        np.sin(2 * np.pi * freq * t)
        + 0.45 * np.sin(2 * np.pi * freq * (1 + detune) * t + 0.7)
        + 0.28 * np.sin(2 * np.pi * freq * 2 * t)
        + 0.10 * np.sin(2 * np.pi * freq * 3 * t + 1.3)
        + 0.06 * np.sin(2 * np.pi * freq * 4.2 * t)
    )
    e = np.exp(-t / max(0.25, dur * 0.55))
    a = int(0.006 * SR)
    e[:a] *= np.linspace(0, 1, a)
    # gentle tremolo tied to whole-buffer period for loop safety
    trem = 1 + 0.04 * np.sin(2 * np.pi * (1 / max(dur, 0.001)) * t)
    return sig * e * trem * amp * 0.28


def pad(freqs, dur, amp=0.4, swell=0.35):
    """Warm sustaining chord with slow attack/release."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = np.zeros(n)
    for k, f in enumerate(freqs):
        det = 1 + (0.0025 * ((k % 3) - 1))
        sig += np.sin(2 * np.pi * f * det * t + k * 1.1)
        sig += 0.35 * np.sin(2 * np.pi * f * 2 * det * t + k * 0.6)
    sig /= len(freqs)
    e = np.ones(n)
    a = int(swell * SR)
    r = int(min(swell, dur * 0.4) * SR)
    e[:a] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, a))
    e[n - r:] = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, r))
    # keep loop-safe: envelope must start and end near 0 -> handled above
    return sig * e * amp * 0.5


def bass(freq, dur, amp=0.7):
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = np.sin(2 * np.pi * freq * t) + 0.3 * np.sin(2 * np.pi * freq * 2 * t)
    e = np.ones(n)
    a = int(0.01 * SR)
    e[:a] = np.linspace(0, 1, a)
    rel = int(min(0.08, dur * 0.4) * SR)
    e[-rel:] = np.linspace(1, 0, rel)
    e *= np.exp(-t / (dur * 1.4))
    return sig * e * amp * 0.5


def pluck(freq, dur, amp=0.4, harmonics=7):
    """Saw-ish pluck for arpeggios."""
    n = int(dur * SR)
    t = np.arange(n) / SR
    sig = np.zeros(n)
    for h in range(1, harmonics + 1):
        sig += np.sin(2 * np.pi * freq * h * t) / h
    e = np.exp(-t / (dur * 0.35))
    a = int(0.004 * SR)
    e[:a] *= np.linspace(0, 1, a)
    return sig * e * amp * 0.3


def vinyl(dur, amp=0.05, seed=7):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    base = rng.standard_normal(n) * 0.15
    base = lowpass_fast(base, 3000)
    crackle = np.zeros(n)
    n_pops = int(dur * 9)
    pops = rng.choice(n, size=n_pops, replace=False)
    crackle[pops] = rng.standard_normal(n_pops) * 0.8
    crackle = lowpass_fast(crackle, 5000)
    return (base + crackle) * amp


def rain(dur, amp=0.10, seed=11):
    rng = np.random.default_rng(seed)
    n = int(dur * SR)
    noise = lowpass_fast(rng.standard_normal(n), 4200)
    t = np.arange(n) / SR
    lfo = 1 + 0.25 * np.sin(2 * np.pi * (2 / dur) * t)  # loop-safe LFO
    return noise * lfo * amp


def write_wav(name, data, dur):
    peak = np.max(np.abs(data)) + 1e-9
    data = data / peak * 0.82
    data = np.tanh(data * 1.15)  # gentle saturation
    pcm = (data * 32767).astype(np.int16)
    path = os.path.join(OUT_DIR, name)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"wrote {name}  ({dur:.1f}s, {os.path.getsize(path)//1024} KB)")


def midi(semi_from_a4):
    return note_freq(semi_from_a4)


# ---------------------------------------------------------------- track 1
def track_midnight_drive():
    """Synthwave: Am - F - C - G, 100 bpm, 12 bars -> 28.8s."""
    bpm, bars = 100, 12
    beat = 60 / bpm
    bar = beat * 4
    dur = bars * bar
    buf = np.zeros(int(dur * SR))
    # chord root semitones rel A4: Am(A2=-24? use A2 = -24), F, C, G
    prog = [
        ("Am", -24, [-12, -9, -5, 0]),    # A C E A-ish
        ("F",  -28, [-16, -13, -9, -4]),  # F A C F
        ("C",  -21, [-9, -5, -2, 3]),     # C E G C
        ("G",  -26, [-14, -10, -7, -2]),  # G B D G
    ]
    for b in range(bars):
        name, root, chord = prog[b % 4]
        t0 = b * bar
        # driving eighth-note bass
        for e in range(8):
            f = midi(root + (12 if e in (3, 7) else 0))
            wrap_add(buf, (t0 + e * beat / 2) * SR, bass(f, beat / 2 * 0.95, amp=0.55))
        # kick on 1 & 3, snare on 2 & 4, hats on eighths
        for bt in range(4):
            ts = t0 + bt * beat
            if bt in (0, 2):
                wrap_add(buf, ts * SR, kick(amp=0.75))
            if bt in (1, 3):
                wrap_add(buf, ts * SR, snare(amp=0.35))
            wrap_add(buf, ts * SR, hat(amp=0.16, seed=100 + b * 4 + bt))
            wrap_add(buf, (ts + beat / 2) * SR, hat(amp=0.10, seed=200 + b * 4 + bt))
        # pad chord across the bar
        wrap_add(buf, t0 * SR, pad([midi(s) for s in chord], bar, amp=0.30, swell=0.4))
        # arpeggio: 16ths up the chord
        arp_notes = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[3] + 12]
        for s in range(16):
            f = midi(arp_notes[s % 4] + (12 if (s // 4) % 2 == 1 else 0))
            wrap_add(buf, (t0 + s * beat / 4) * SR, pluck(f, beat / 2, amp=0.30))
    buf += vinyl(dur, amp=0.045, seed=21)
    write_wav("midnight_drive.wav", buf, dur)


# ---------------------------------------------------------------- track 2
def track_glass_rooms():
    """Ambient lo-fi piano: 72 bpm, 7 bars of Dm9 - G - Cmaj7 - Am7 - Fmaj7 - Em7 - G -> ~23.3s."""
    bpm, bars = 72, 7
    beat = 60 / bpm
    bar = beat * 4
    dur = bars * bar
    buf = np.zeros(int(dur * SR))
    chords = [
        [-17, -14, -10, -7, -3],   # D F A C E (Dm9-ish)
        [-14, -10, -7, -2, 1],     # G B D G B? (G)
        [-21, -17, -14, -11, -7],  # C E G B D (Cmaj9)
        [-24, -21, -17, -14, -10], # A C E G B (Am9)
        [-28, -24, -21, -17, -14], # F A C E G (Fmaj9)
        [-19, -16, -12, -9, -5],   # E G B D F#? use E G B D (Em7): -19,-16,-12,-9
        [-14, -10, -7, -2, 1],     # G
    ]
    chords[5] = [-19, -16, -12, -9]
    for b in range(bars):
        t0 = b * bar
        ch = chords[b]
        # sustained warm pad for whole bar
        wrap_add(buf, t0 * SR, pad([midi(s) for s in ch[:3]], bar + 0.3, amp=0.34, swell=0.9))
        # sparse piano voicing: root on 1, upper structure on 3
        wrap_add(buf, t0 * SR, rhodes(midi(ch[0]), beat * 3.4, amp=0.55))
        wrap_add(buf, (t0 + beat) * SR, rhodes(midi(ch[2]), beat * 2.6, amp=0.35))
        wrap_add(buf, (t0 + 2 * beat) * SR, rhodes(midi(ch[3]), beat * 2.4, amp=0.42))
        wrap_add(buf, (t0 + 3 * beat) * SR, rhodes(midi(ch[1] + 12), beat * 1.6, amp=0.25))
        # soft kick on 1 and 3.5, brushy hats
        wrap_add(buf, t0 * SR, kick(dur=0.6, f0=90, f1=42, tau=0.18, amp=0.45))
        wrap_add(buf, (t0 + 2.5 * beat) * SR, kick(dur=0.5, f0=85, f1=42, tau=0.15, amp=0.30))
        for e in range(8):
            wrap_add(buf, (t0 + e * beat / 2) * SR, hat(amp=0.06 + 0.04 * (e % 2), seed=300 + b * 8 + e))
    buf += vinyl(dur, amp=0.075, seed=42)
    write_wav("glass_rooms.wav", buf, dur)


# ---------------------------------------------------------------- track 3
def track_neon_rain():
    """Chillhop: 85 bpm, 8 bars, Cm9 - Abmaj7 - Ebmaj7 - Bb, ~22.6s."""
    bpm, bars = 85, 8
    beat = 60 / bpm
    bar = beat * 4
    dur = bars * bar
    buf = np.zeros(int(dur * SR))
    prog = [
        [-21, -17, -14, -11, -7],   # Cm: C Eb G Bb D
        [-28, -24, -21, -17, -14],  # Ab: Ab C Eb G Bb
        [-16, -12, -9, -5, -2],     # Eb: Eb G Bb D F
        [-14, -10, -7, -3, 0],      # Bb: Bb D F A C
    ]
    bass_line = [-21, -21, -28, -28, -16, -16, -14, -14]  # root per half-bar
    for b in range(bars):
        t0 = b * bar
        ch = prog[b % 4]
        wrap_add(buf, t0 * SR, pad([midi(s) for s in ch[:4]], bar + 0.25, amp=0.26, swell=0.5))
        # boom-bap: kick 1, 3.5(ish); snare 2, 4
        kick_times = [0, 2.5, 3.0]
        for kt in kick_times:
            wrap_add(buf, (t0 + kt * beat) * SR, kick(amp=0.8 if kt == 0 else 0.55))
        for st in (1, 3):
            wrap_add(buf, (t0 + st * beat) * SR, snare(amp=0.42, seed=5 + b))
        for e in range(8):
            amp = 0.14 if e % 2 == 0 else 0.09
            wrap_add(buf, (t0 + e * beat / 2) * SR, hat(amp=amp, seed=400 + b * 8 + e))
        # bass groove: root on 1, octave push on 3.5
        wrap_add(buf, t0 * SR, bass(midi(bass_line[b]), beat * 2.4, amp=0.65))
        wrap_add(buf, (t0 + 2 * beat) * SR, bass(midi(bass_line[b] + 12), beat * 1.2, amp=0.4))
        wrap_add(buf, (t0 + 3.5 * beat) * SR, bass(midi(bass_line[b]), beat * 0.5, amp=0.5))
        # rhodes stabs on the "and" of 2 and on 4
        wrap_add(buf, (t0 + 1.5 * beat) * SR, rhodes(midi(ch[2] + 12), beat * 1.2, amp=0.4))
        wrap_add(buf, (t0 + 3 * beat) * SR, rhodes(midi(ch[3] + 12), beat * 1.4, amp=0.34))
    buf += rain(dur, amp=0.085, seed=99)
    buf += vinyl(dur, amp=0.04, seed=55)
    write_wav("neon_rain.wav", buf, dur)


# ---------------------------------------------------------------- track 4
def track_slow_signal():
    """Downtempo ambient: 60 bpm, 6 bars, Fmaj7 - Em7 - Dm7 - Cmaj7 - Am7 - G6 -> 24s."""
    bpm, bars = 60, 6
    beat = 60 / bpm
    bar = beat * 4
    dur = bars * bar
    buf = np.zeros(int(dur * SR))
    chords = [
        [-28, -24, -21, -17],  # F A C E
        [-31, -27, -24, -20],  # E G B D -> Em7 (E=-31? A4=0, E3=-28... use relative)
        [-33, -30, -26, -23],  # D F A C
        [-21, -17, -14, -11],  # C E G B
        [-24, -21, -17, -14],  # A C E G
        [-26, -22, -19, -15],  # G B D F#? use G B D E (G6): -26,-22,-19,-17
    ]
    chords[5] = [-26, -22, -19, -17]
    for b in range(bars):
        t0 = b * bar
        ch = chords[b]
        # long swelling pad
        wrap_add(buf, t0 * SR, pad([midi(s) for s in ch], bar + 0.6, amp=0.40, swell=1.6))
        # sparse felt-piano notes: root, then fifth, then ninth
        wrap_add(buf, (t0 + 0.0) * SR, rhodes(midi(ch[0] + 12), beat * 3.2, amp=0.5))
        wrap_add(buf, (t0 + 1.5 * beat) * SR, rhodes(midi(ch[2] + 12), beat * 2.2, amp=0.32))
        wrap_add(buf, (t0 + 3.0 * beat) * SR, rhodes(midi(ch[1] + 24), beat * 1.6, amp=0.22))
        # deep soft kick once per bar
        wrap_add(buf, t0 * SR, kick(dur=0.9, f0=70, f1=38, tau=0.3, amp=0.4))
        # distant blip on beat 4 (the "slow signal")
        if b % 2 == 1:
            wrap_add(buf, (t0 + 3.5 * beat) * SR, pluck(midi(ch[3] + 24), 0.5, amp=0.18, harmonics=3))
    # tape hiss
    rng = np.random.default_rng(1234)
    hiss = lowpass_fast(rng.standard_normal(int(dur * SR)), 6000) * 0.02
    buf += hiss
    write_wav("slow_signal.wav", buf, dur)


if __name__ == "__main__":
    track_midnight_drive()
    track_glass_rooms()
    track_neon_rain()
    track_slow_signal()
    print("all demo tracks generated")
