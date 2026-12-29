"""
JK Cast for the phones: static cuts of Mona Sans (OFL), because React Native cannot set a width axis.

  python3 -m venv v && v/bin/pip install fonttools brotli
  npm pack @fontsource-variable/mona-sans@6.0.1 && tar xzf *.tgz
  v/bin/python app/scripts/make-fonts.py package/files app/assets/fonts

- One family per file, and the family, full and PostScript names are the same word, which is also the key in _layout.tsx: iOS looks a font
  up by the name inside it, Android by the key. Every file says it is "Regular", so neither phone tries to bolden or swap it.
- The tight tracking and the wider space between words (which React Native has no setting for) are cast into the widths.
- "Mona" is a reserved name, so the family is renamed; the licence stands beside the files (OFL-MonaSans.txt).
"""
import sys
from io import BytesIO
from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SRC, OUT = sys.argv[1:3]
# name: width, weight, tracking and extra word space in thousandths, line box (ascent, descent)
CUTS = {
    'JKCast-Poster': (125, 800, -45, 150, (930, -230)),
    'JKCast-Name': (110, 750, -16, 54, None),
    'JKCast-Strong': (100, 650, 0, 0, None),
    'JKCast-Body': (100, 450, 0, 0, None),
}
LATIN = [*range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x218, 0x21C), 0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026,
         0x2030, 0x2039, 0x203A, 0x2190, 0x2191, 0x2192, 0x2193, 0x20AC, 0x2212, 0x1E9E]

for name, (wdth, wght, track, space, box) in CUTS.items():
    parts = []
    for part in ('latin', 'latin-ext'):
        f = instancer.instantiateVariableFont(TTFont(f'{SRC}/mona-sans-{part}-wdth-normal.woff2'), {'wdth': wdth, 'wght': wght})
        o = subset.Options()
        o.layout_features, o.hinting, o.name_IDs = ['kern', 'ccmp', 'mark', 'tnum', 'locl'], False, ['*']
        s = subset.Subsetter(o)
        s.populate(unicodes=LATIN)
        s.subset(f)
        f.flavor = None
        b = BytesIO()
        f.save(b)
        b.seek(0)
        parts.append(b)
    f = Merger().merge(parts)
    space_glyphs = {f.getBestCmap()[u] for u in (0x20, 0xA0)}
    for g, (w, lsb) in f['hmtx'].metrics.items():
        if w:
            f['hmtx'].metrics[g] = (w + track + (space if g in space_glyphs else 0), lsb)
    if box:
        f['hhea'].ascent, f['hhea'].descent = f['OS/2'].sTypoAscender, f['OS/2'].sTypoDescender = box
        f['OS/2'].usWinAscent, f['OS/2'].usWinDescent = box[0], -box[1]
    f['OS/2'].usWeightClass, f['OS/2'].usWidthClass, f['OS/2'].fsSelection, f['head'].macStyle = 400, 5, 0x40 | 0x80, 0
    f['post'].formatType = 3.0
    names = f['name']
    credit = names.getDebugName(0)
    names.names = []
    for i, text in {0: credit, 1: name, 2: 'Regular', 3: f'{name};1', 4: name, 5: 'Version 1.000', 6: name,
                    13: 'SIL Open Font License 1.1', 14: 'https://openfontlicense.org'}.items():
        names.setName(text, i, 3, 1, 0x409)
        names.setName(text, i, 1, 0, 0)
    f.save(f'{OUT}/{name}.ttf')
    print(name, len(f.getBestCmap()), 'characters')
