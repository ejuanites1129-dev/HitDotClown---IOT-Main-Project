"""Rebuild shipped effects from the credited sources and the supplied Pou MP3."""
import argparse, array, hashlib, json, math, subprocess, urllib.request, wave
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--ffmpeg', required=True)
parser.add_argument('--pou', required=True)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
output = root / 'public/assets/audio'
cache = Path(__file__).resolve().parents[4] / '.tools/audio-source'
cache.mkdir(parents=True, exist_ok=True)
sources = {
    'clown.mp3': 'https://cdn.freesound.org/previews/808/808419_12674763-hq.mp3',
    'race.ogg': 'https://opengameart.org/sites/default/files/countdown.ogg',
}
for name, url in sources.items():
    if not (cache/name).exists():
        (cache/name).write_bytes(urllib.request.urlopen(url, timeout=30).read())

def convert(source, name, filters):
    subprocess.run([args.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source),
        '-af', filters, '-ac', '1', '-ar', '44100', '-c:a', 'pcm_s16le', str(output/name)], check=True)

# The attachment contains 2.9 s of silence and two repeated responses. Extract
# the first complete response for immediate, single feedback on each life lost.
convert(Path(args.pou), 'pou-nya.wav', 'atrim=start=2.86:end=3.30,asetpts=PTS-STARTPTS,afade=t=in:d=0.005,afade=t=out:st=0.405:d=0.035')
convert(cache/'clown.mp3', 'clown-laugh.wav', 'afade=t=out:st=3.30:d=0.14')
# Source beeps begin at 0, 1, 2 and 3 seconds. Keep the first four seconds and
# fade only the final tail, preserving the three "tut" tones and higher "go".
convert(cache/'race.ogg', 'race-countdown.wav', 'atrim=duration=4,asetpts=PTS-STARTPTS,afade=t=out:st=3.92:d=0.08')

# Original three-second success fanfare, with no speech.
rate = 44100
samples = array.array('h')
notes = [(0, .30, 523.25), (.35, .30, 659.25), (.70, .30, 783.99), (1.05, .4, 1046.5),
         (1.55, 1.4, 523.25), (1.55, 1.4, 659.25), (1.55, 1.4, 783.99)]
for frame in range(3 * rate):
    t = frame / rate
    value = 0
    for start, length, frequency in notes:
        age = t - start
        if 0 <= age < length:
            envelope = min(1, age / .015) * min(1, (length-age) / .15)
            value += .13 * envelope * (math.sin(2*math.pi*frequency*age) + .15*math.sin(4*math.pi*frequency*age))
    samples.append(round(max(-.95, min(.95, value)) * 32767))
with wave.open(str(output/'round-success.wav'), 'wb') as wav:
    wav.setparams((1, 2, rate, len(samples), 'NONE', 'not compressed'))
    wav.writeframes(samples.tobytes())

metadata = {}
for name in ['pou-nya.wav', 'clown-laugh.wav', 'race-countdown.wav', 'round-success.wav']:
    with wave.open(str(output/name)) as wav:
        duration = wav.getnframes() / wav.getframerate()
    metadata[name] = { 'seconds': duration, 'sha256': hashlib.sha256((output/name).read_bytes()).hexdigest() }
(output/'transition-audio.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
print(json.dumps(metadata, indent=2))
