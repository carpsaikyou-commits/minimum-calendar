# ガイド動画の BGM と効果音を合成する（ミニマルで柔らかいトーン）
# python audio.py outdir seconds
import sys, os
import numpy as np
import soundfile as sf

SR = 48000
out = sys.argv[1]
DUR = float(sys.argv[2]) if len(sys.argv) > 2 else 92
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)

def midi(n): return 440.0 * 2 ** ((n - 69) / 12)

def note(freq, dur, amp=0.2, decay=1.6, bright=0.35, attack=0.008):
    t = np.arange(int(dur * SR)) / SR
    env = np.minimum(1, t / attack) * np.exp(-t / decay)
    # エレピ風：基音＋少しの倍音（高い倍音ほど早く消える）
    w = np.sin(2 * np.pi * freq * t)
    w += bright * np.sin(2 * np.pi * 2 * freq * t) * np.exp(-t / (decay * 0.5))
    w += bright * 0.4 * np.sin(2 * np.pi * 3 * freq * t + 0.3) * np.exp(-t / (decay * 0.3))
    w += 0.08 * np.sin(2 * np.pi * 4.01 * freq * t) * np.exp(-t / 0.12)  # 打鍵の明るさ
    return amp * env * w

def pad(freqs, dur, amp=0.05):
    t = np.arange(int(dur * SR)) / SR
    env = np.minimum(1, t / 1.2) * np.minimum(1, (dur - t) / 1.2).clip(0)
    w = np.zeros_like(t)
    for f in freqs:
        for det in (-0.6, 0.6):
            w += np.sin(2 * np.pi * (f + det) * t + rng.uniform(0, 6))
            w += 0.25 * np.sin(2 * np.pi * 2 * (f + det) * t)
    return amp * env * w / len(freqs)

def add(buf, x, at):
    i = int(at * SR)
    if i >= len(buf): return
    n = min(len(x), len(buf) - i)
    buf[i:i + n] += x[:n]

def reverb(x, sec=2.2, mix=0.22):
    n = int(sec * SR)
    ir = rng.standard_normal(n) * np.exp(-np.arange(n) / SR / (sec / 5))
    ir[: int(0.012 * SR)] = 0
    ir /= np.sqrt(np.sum(ir ** 2))
    L = len(x) + n
    nfft = 1 << (L - 1).bit_length()
    wet = np.fft.irfft(np.fft.rfft(x, nfft) * np.fft.rfft(ir, nfft), nfft)[: len(x)]
    return (1 - mix) * x + mix * wet * 0.6

# ---------- BGM ----------
bpm = 74
beat = 60 / bpm
bar = beat * 4
# F major：Fmaj7 → Dm9 → B♭maj7 → C6/9（2小節ずつ）
chords = [
    (41, [65, 69, 72, 76]),   # F
    (38, [62, 65, 69, 72]),   # Dm
    (46, [62, 65, 69, 74]),   # Bb
    (48, [64, 67, 69, 74]),   # C
]
total = int(DUR * SR)
bgm = np.zeros(total)
t = 0.0
ci = 0
arp_pat = [0, 2, 1, 3, 2, 1, 3, 2]
while t < DUR:
    root, tones = chords[ci % len(chords)]
    span = bar * 2
    add(bgm, note(midi(root), span + 1.5, amp=0.11, decay=3.0, bright=0.15), t)
    add(bgm, pad([midi(n) for n in tones], span + 0.6, amp=0.035), t)
    # 8分音符のアルペジオ（やさしく・ときどき休む）
    for k in range(16):
        if k % 8 == 7 and rng.random() < 0.5: continue
        nt = tones[arp_pat[k % 8]] + (12 if k % 8 in (3, 6) else 0)
        add(bgm, note(midi(nt), 1.6, amp=0.045 + 0.01 * rng.random(), decay=0.9, bright=0.3), t + k * beat / 2 + rng.uniform(0, 0.012))
    t += span
    ci += 1
bgm = reverb(bgm, 2.4, 0.3)
fade_in, fade_out = int(1.5 * SR), int(3.5 * SR)
bgm[:fade_in] *= np.linspace(0, 1, fade_in)
bgm[-fade_out:] *= np.linspace(1, 0, fade_out) ** 1.5
bgm = bgm / np.max(np.abs(bgm)) * 0.5
sf.write(os.path.join(out, 'bgm.wav'), np.stack([bgm, bgm], 1), SR)

# ---------- 効果音 ----------
def tap():
    d = 0.09; t = np.arange(int(d * SR)) / SR
    f = 900 * np.exp(-t * 18) + 500
    ph = 2 * np.pi * np.cumsum(f) / SR
    x = np.sin(ph) * np.exp(-t / 0.025)
    x += 0.15 * rng.standard_normal(len(t)) * np.exp(-t / 0.004)
    return 0.5 * x / np.max(np.abs(x))

def whoosh():
    d = 0.45; n = int(d * SR); t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    # なめらかに音程が上がる帯域ノイズ（簡易フィルタ）
    out_ = np.zeros(n); y = 0.0
    for i in range(n):
        a = 0.02 + 0.25 * (t[i] / d)
        y += a * (noise[i] - y)
        out_[i] = y
    env = np.sin(np.pi * t / d) ** 2
    x = out_ * env
    return 0.35 * x / np.max(np.abs(x))

def chime():
    d = 1.4; t = np.arange(int(d * SR)) / SR
    x = np.zeros_like(t)
    for f0, at in ((midi(84), 0.0), (midi(88), 0.09)):
        tt = np.clip(t - at, 0, None)
        on = (t >= at).astype(float)
        for h, a, dec in ((1, 1, 0.7), (2.76, 0.3, 0.25), (5.4, 0.12, 0.08)):
            x += on * a * np.sin(2 * np.pi * f0 * h * tt) * np.exp(-tt / dec)
    x = reverb(x, 1.2, 0.25)
    return 0.32 * x / np.max(np.abs(x))

def pop():
    d = 0.16; t = np.arange(int(d * SR)) / SR
    f = 520 + 380 * (1 - np.exp(-t * 40))
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.05)
    return 0.4 * x / np.max(np.abs(x))

for name, fn in (('tap', tap), ('whoosh', whoosh), ('chime', chime), ('pop', pop)):
    x = fn()
    sf.write(os.path.join(out, name + '.wav'), np.stack([x, x], 1), SR)
print('ok', round(len(bgm) / SR, 1))
