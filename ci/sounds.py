"""Recreate the original non-musical Foley in client/android/sfx (Python + NumPy).

Only for editing the sound library. A normal Android build copies the checked-in
PCM files unchanged, with no synthesis, downloads or external audio at runtime.
"""
from pathlib import Path
import wave
import numpy as np

rate = 32000
rng = np.random.default_rng(302701)
folder = Path(__file__).resolve().parents[1] / "client/android/sfx"
folder.mkdir(parents=True, exist_ok=True)


def timeline(duration):
    return np.arange(round(rate * duration)) / rate


def noise(t, lo, hi):
    frequencies = np.fft.rfftfreq(len(t), 1 / rate)
    white = np.fft.rfft(rng.standard_normal(len(t)))
    filtered = white * np.exp(-(frequencies / hi) ** 4) * (1 - np.exp(-(frequencies / lo) ** 4))
    data = np.fft.irfft(filtered, n=len(t))
    return data / np.std(data)


def at(total, offset, source, gain=1):
    i = round(rate * offset)
    end = min(len(total), i + len(source))
    if end > i:
        total[i:end] += gain * source[:end - i]


def hit(t, attack, decay):
    return (1 - np.exp(-t / attack)) * np.exp(-t / decay)


def resonator(t, frequency, decay, bend=.17, attack=.00045):
    phase = 2 * np.pi * frequency * (t + bend * .017 * (1 - np.exp(-t / .017)))
    return np.sin(phase) * hit(t, attack, decay)


def export(name, samples, peak=.72):
    y = samples - np.mean(samples)
    y = np.tanh(y / max(.0001, np.max(np.abs(y))) * 1.55)
    # Soft release even for a short, abruptly interrupted burst of noise.
    y[-round(.012 * rate):] *= np.linspace(1, 0, round(.012 * rate)) ** 2
    y[:10] *= np.linspace(0, 1, 10)
    y *= peak / np.max(np.abs(y))
    pcm = np.round(y * 32767).astype("<i2")
    with wave.open(str(folder / ("rx_" + name + ".wav")), "wb") as stream:
        stream.setparams((1, 2, rate, len(pcm), "NONE", "not compressed"))
        stream.writeframes(pcm.tobytes())
    print(f"{name:12} {len(y)/rate:.3f}s  RMS {20*np.log10(np.mean(y*y)**.5):5.1f} dBFS")


def swish(duration, strength=1):
    t = timeline(duration)
    p = t / duration
    f = np.sin(p * np.pi) ** 1.9
    wind = (noise(t, 140, 720) * (1 - p) + noise(t, 550, 2750) * p * .71)
    rustle = noise(t, 2200, 7150) * (.58 + .42 * np.sin(p * 59 + 5 * np.sin(17*p)))
    return f * (wind * .75 + rustle * .36) * strength


def paper(factor=1):
    t = timeline(.119)
    air = noise(t, 2250 * factor, 8800) * hit(t, .00039, .012)
    crackle = noise(t, 510, 3370) * hit(t, .001, .022)
    flap = resonator(t, 395 * factor, .013, .69) + .68 * resonator(t, 893 * factor, .009)
    return .58 * air + .44 * crackle + flap * .35


def knock(f=193):
    t = timeline(.21)
    return (resonator(t, f, .032, .46) + .46 * resonator(t, f * 2.57, .019)
            + noise(t, 95, 880) * hit(t, .00045, .026) * .33)


export("pick", paper(1.33), .39)
export("drop", paper(.84) + .24 * resonator(timeline(.119), 290, .022), .32)
export("throw", swish(.225), .54)
export("pass", swish(.138), .31)
t = timeline(.16)
export("invalid", resonator(t, 158, .043, .61) + .42 * noise(t, 76, 490) * hit(t, .002, .028), .41)

# The leading edge is paper, with staggered air pockets and a single wood-table
# resonance. Card count changes timing, weight and texture, never a tune.
def stack(name, offsets, size, weight=.78, peak=.7):
    y = np.zeros_like(timeline(offsets[-1] + .22))
    for i, offset in enumerate(offsets):
        at(y, offset, paper(rng.uniform(.88, 1.17) * size), .65 + .35 * (i == 0))
        at(y, offset + .006, paper(.8 * size), .3)
        at(y, offset + .002, knock(rng.uniform(180, 235) * size), weight if i == 0 else weight * .51)
    export(name, y, peak)


stack("single", [0], 1.12, .62)
stack("pair", [0, .065], .98)
stack("triple", [0, .039, .088], .91)
stack("attached", [0, .026, .055, .125], .9)
stack("quad", [0, .014, .036, .052, .112, .134], .8, 1.16)
stack("run", [0, .028, .057, .087, .124], 1.15, .51)
stack("chain", [0, .018, .067, .085, .133, .154], .92, .65)
stack("deal", [0, .027, .048, .068, .094, .123, .159, .2], 1.22, .23, .34)
t = timeline(.47)
y = swish(.47) * .49 + noise(t, 60, 550) * np.sin(np.pi * t / .47) ** 2 * .39
for i in range(5):
    at(y, .046 * i, paper(1 - .07 * i), .71)
    at(y, .046 * i + .004, knock(164 - 5*i), .47)
export("plane", y)

# Throwing a lit fuse. A quick zip, a scratchy fizz, then distinct little sparks.
t = timeline(.59)
y = noise(t, 3450, 8780) * hit(t, .018, .51) * (.22 + .14 * np.sin(132*t + 7*np.sin(35*t)))
at(y, 0, swish(.38))
for offset in np.sort(rng.uniform(.011, .558, 26)):
    tt = timeline(.027)
    at(y, offset, noise(tt, 1750, 8200) * hit(tt, .00026, .005), rng.uniform(.36, 1.15))
export("fuse", y, .52)
t = timeline(.49)
export("rocket", swish(.49) + .48 * noise(t, 36, 480) * hit(t, .022, .32)
       + .21 * noise(t, 2900, 6300) * hit(t, .056, .18), .65)

# Layered, short cartoon impact. A filtered tail, decreasing drum resonance and
# a few scattered grains keep the result legible on a small phone speaker.
t = timeline(.88)
y = (noise(t, 63, 258) * hit(t, .005, .19) * .91
     + noise(t, 214, 1470) * hit(t, .002, .081) * 1.1
     + noise(t, 1390, 5500) * hit(t, .0009, .047) * .91
     + resonator(t, 79, .18, 1.95, .002) * 1.22
     + resonator(t, 149, .118, 1.41, .001) * .75)
for offset in rng.uniform(.105, .58, 16):
    at(y, offset, paper(1.33), rng.uniform(.12, .42) * (1 - offset))
dry = y.copy()
for offset, amp in [(.039, .29), (.105, .16), (.184, .083)]:
    at(y, offset, dry, amp)
export("blast", y, .88)

# Two short porcelain clacks for two cards. One brighter, long warning for one.
for count in (2, 1):
    t = timeline(.38 if count == 2 else .59)
    d = .071 if count == 2 else .18
    base = 730 if count == 2 else 962
    stroke = (resonator(t, base, d, .012, .0015)
              + .37 * resonator(t, base*2.61, d*.61, .004)
              + .17 * resonator(t, base*4.12, d*.45, .003)
              + .43 * noise(t, 480, 3820) * hit(t, .00055, .013)
              + .39 * resonator(t, 321, .053, .2))
    y = np.zeros_like(timeline(.635))
    at(y, 0, stroke)
    if count == 2:
        at(y, .186, stroke, .97)
    export("two" if count == 2 else "one", y, .61)
