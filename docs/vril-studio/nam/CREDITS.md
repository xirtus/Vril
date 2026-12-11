# Bundled NAM captures

These 24 Neural Amp Modeler captures come from
[pelennor2170/NAM_models](https://github.com/pelennor2170/NAM_models), a community collection
released under the GNU General Public License v3.0. Vril is GPL-3.0-or-later, and the
captures are redistributed here under the same licence, unchanged apart from the JSON being
re-serialised compactly (every weight is bit-identical as a 32-bit float).

Each capture's creator and original file name are listed in `index.json`
(`author`, `source_file`). Thanks to Tim R, Phillipe P, Sascha S, George B, Helga B,
Roman A, Tudor N, Keith B, Peter N and Jason Z for sharing their captures.

`loudness_db` is the output RMS that Vril measured for each capture on its test signal,
so a host can level-match captures against each other.

Vril's WaveNet inference was checked against NeuralAmpModelerCore (MIT): on these captures
the two outputs null to between -117 dB and -137 dB (`examples/nam_compare.rs`).
