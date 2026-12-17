"""Build the PMS phrase comparisons after cargo build --release --example studio_phrase."""
import subprocess
import wave
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parents[1]
output = ROOT/'out/studio-pass/phrases'
output.mkdir(parents=True,exist_ok=True)
for name in ['classical_guitar','tenor_sax']:
    with wave.open(str(ROOT.parent/'pms-education/out/showcase'/f'{name}.wav')) as f:
        assert (f.getnchannels(), f.getsampwidth(), f.getframerate()) == (2,2,48000)
        dry = np.frombuffer(f.readframes(f.getnframes()),'<i2').astype('<f4')/32768
    signals = {'dry':np.pad(dry,(0,48000*6))}
    for mode in ['room','wide']:
        rendered = subprocess.check_output([ROOT/'target/release/examples/studio_phrase',mode],input=dry.tobytes())
        signals[mode]=np.frombuffer(rendered,'<f4')
    for key,x in signals.items():
        assert np.all(np.isfinite(x)) and len(x)==len(signals['dry'])
        signals[key] = x / np.sqrt(np.mean(x[:len(dry)]**2))
    scale=.87 / max(abs(x).max() for x in signals.values())
    for key,x in signals.items():
        y=scale*x
        print(name,key,'rms',round(10*np.log10(np.mean(y[:len(dry)]**2)),2),'peak',round(abs(y).max(),4),'tail',round(abs(y[-960:]).max(),6))
        with wave.open(str(output/f'{name}-{key}.wav'),'w') as f:
            f.setparams((2,2,48000,0,'NONE','NONE'))
            f.writeframes(np.rint(y*32767).astype('<i2').tobytes())
(output/'index.html').write_text((ROOT/'tools/studio_phrases.html').read_text())
