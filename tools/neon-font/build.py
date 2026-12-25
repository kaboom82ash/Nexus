#!/usr/bin/env python3
"""Build public/fonts/nexus-neon*.woff2 and src/neon-icons.css: emoji redrawn as neon line icons.

    npm pack lucide-static@1.96.0 @fontsource-variable/noto-emoji@5.3.3   # unpack both
    pip install fonttools brotli skia-pathops
    python3 tools/neon-font/build.py <lucide package dir> <noto package dir>

The glow and gradient are COLR v0 layers (flat shapes), because Safari does not
draw the newer gradient fonts. Palettes: 0 dark, 1 light, 2 on coloured buttons.
"""
import glob, os, re, sys, xml.etree.ElementTree as ET
from fontTools.colorLib.builder import buildCOLR, buildCPAL
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib import SVGPath
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from pathops import LineCap, LineJoin, Path, PathOp, PathOpsError, op
sys.path.insert(0, os.path.dirname(__file__))
from icons import DOTS, ICONS, SQUARES

LUCIDE, NOTO = sys.argv[1:3]
OUT = os.path.join(os.path.dirname(__file__), '../../public/fonts')
EM, ADV, MID, SIZE = 1000, 1220, 355, 1080  # SIZE: the 24-unit icon grid
Z = 50  # icons are worked on this much bigger, so curves stay smooth
K = SIZE / 24 / Z

STEPS = 5
LINES = ['red', 'orange', 'amber', 'green', 'blue', 'purple', 'white']
DARK = ['#7df9ff', '#5fc4ff', '#6b8dff', '#a86bff', '#f05bff']
LIGHT = ['#0891b2', '#0a78d6', '#4a55e8', '#8b35e6', '#c81fd0']
DARK1 = ['#ff4d6d', '#ff8a3d', '#ffd23f', '#3dffa0', '#4db8ff', '#c07bff', '#e8ecff']
LIGHT1 = ['#e11d48', '#ea580c', '#c98a00', '#0a9f5c', '#0b78dc', '#8b35e6', '#8a93ab']


def rgba(h, a=1.0):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)) + (a,)


def palette(grad, one, far, near, core):
    out = [rgba(c) for c in grad] + [rgba(c) for c in one]
    out += [rgba(grad[i], a) for i, a in ((3, far), (2, near))]
    for c in one:
        out += [rgba(c, far), rgba(c, near)]
    return out + [rgba('#ffffff', core)]


PALETTES = [palette(DARK, DARK1, .20, .34, .62), palette(LIGHT, LIGHT1, .07, .13, 0),
            palette(['#ffffff'] * 5, ['#ffffff'] * 7, .12, .2, 0)]
CORE = len(PALETTES[0]) - 1


def colour(i, part):
    """Palette index of a one-colour icon's line, far glow or near glow."""
    n = LINES.index(i)
    return STEPS + n if part == 'line' else STEPS + len(LINES) + 2 + 2 * n + (part == 'near')


def stroked(p, w):
    for nudge in (0, .02, -.02, .05, -.05, .09):  # skia gives up on a few exact widths
        q = Path(p)
        q.stroke((w + nudge * w) * Z, LineCap.ROUND_CAP, LineJoin.ROUND_JOIN, 4)
        q.convertConicsToQuads(1)
        try:
            q.simplify(fix_winding=True)
            return q
        except PathOpsError:
            pass
    return None


def lucide(name):
    root = ET.parse(f'{LUCIDE}/icons/{name}.svg').getroot()
    p = Path()
    SVGPath.fromstring(ET.tostring(root)).draw(TransformPen(p.getPen(), (Z, 0, 0, Z, 0, 0)))
    return p


def shape(svg):
    p = Path()
    SVGPath.fromstring(f'<svg xmlns="http://www.w3.org/2000/svg">{svg}</svg>'.encode()).draw(TransformPen(p.getPen(), (Z, 0, 0, Z, 0, 0)))
    return p


def beyond(t):
    """Everything past fraction t of the way along the (4,2)-(20,22) gradient."""
    dx, dy = 16 * Z, 20 * Z
    x, y = 4 * Z + dx * t, 2 * Z + dy * t
    nx, ny = -dy * 4, dx * 4
    p = Path()
    pen = p.getPen()
    pen.moveTo((x + nx, y + ny)); pen.lineTo((x - nx, y - ny))
    pen.lineTo((x - nx + dx * 4, y - ny + dy * 4)); pen.lineTo((x + nx + dx * 4, y + ny + dy * 4)); pen.closePath()
    return p


HALVES = [beyond((i + .5) / STEPS + .02) for i in range(STEPS - 1)]


class Font:
    def __init__(self):
        self.glyphs, self.adv, self.cmap, self.layers = {}, {}, {}, {}
        for n, a in (('.notdef', ADV), ('empty', 0)):
            self.glyphs[n], self.adv[n] = TTGlyphPen(None).glyph(), a
        for c in (0x200D, 0xFE0E, 0xFE0F):
            n = f'u{c:X}'
            self.glyphs[n], self.adv[n], self.cmap[c] = TTGlyphPen(None).glyph(), 0, n
        for c in range(0x1F3FB, 0x1F400):  # skin tones do nothing to a line icon
            self.cmap[c] = 'empty'

    def outline(self, name, path):
        g = TTGlyphPen(None)
        # The 24-unit grid has y pointing down.
        path.draw(TransformPen(Cu2QuPen(g, 2.0, reverse_direction=False), (K, 0, 0, -K, (ADV - SIZE) / 2, MID + SIZE / 2)))
        self.glyphs[name], self.adv[name] = g.glyph(), ADV

    def add(self, name, cps, line, core=None, col=None, centre=None):
        layers = []

        def put(path, i):
            if len(list(path.segments)):
                n = f'{name}.{len(layers)}'
                self.outline(n, path)
                layers.append((n, i))

        def grown(w):
            if centre is not None:
                return stroked(centre, 2 + w)
            q = stroked(line, w)
            if q is None:
                print('no glow:', name)
                return line
            return op(q, line, PathOp.UNION)
        put(grown(3.4), colour(col, 'far') if col else STEPS + len(LINES))
        put(grown(1.6), colour(col, 'near') if col else STEPS + len(LINES) + 1)
        put(line, colour(col, 'line') if col else 0)
        if not col:
            for i, h in enumerate(HALVES):
                put(op(line, h, PathOp.INTERSECTION), i + 1)
        if core is not None:
            put(core, CORE)
        self.glyphs[name], self.adv[name] = self.glyphs[f'{name}.2'], ADV
        self.layers[name] = layers
        for c in cps:
            self.cmap[c] = name

    def save(self, file):
        icons = ' '.join(self.layers)
        fea = ''
        if 'family' in self.layers:
            m, w, g = (self.cmap[ord(c)] for c in '👨👩👧')
            fea += f'lookup FAM {{ sub {m} u200D {w} u200D {g} by family; }} FAM;\n'
        # Of a joined emoji (person + laptop...) keep the first picture.
        fea += f'@I=[{icons}];@J=[u200D];lookup HIDE {{ {" ".join(f"sub {n} by empty;" for n in self.layers)} }} HIDE;\n'
        fea += 'feature ccmp { ' + ('lookup FAM; ' if 'family' in self.layers else '')
        fea += "lookup NEXT { sub @J @I' lookup HIDE; sub @J uFE0F @I' lookup HIDE; } NEXT; } ccmp;"
        fb = FontBuilder(EM, isTTF=True)
        fb.setupGlyphOrder(list(self.glyphs)); fb.setupCharacterMap(self.cmap); fb.setupGlyf(self.glyphs)
        fb.setupHorizontalMetrics({n: (a, getattr(self.glyphs[n], 'xMin', 0) or 0) for n, a in self.adv.items()})
        fb.setupHorizontalHeader(ascent=930, descent=-240)
        fb.setupNameTable({'familyName': 'Nexus Neon', 'styleName': 'Regular',
                           'licenseDescription': 'Icons from Lucide (ISC) and Noto Emoji (SIL OFL 1.1). This font: SIL OFL 1.1.'})
        fb.setupOS2(sTypoAscender=930, sTypoDescender=-240, usWinAscent=1000, usWinDescent=300); fb.setupPost(keepGlyphNames=False)
        f = fb.font
        f['COLR'] = buildCOLR(self.layers, version=0); f['CPAL'] = buildCPAL(PALETTES)
        addOpenTypeFeaturesFromString(f, fea)
        f.flavor = 'woff2'; os.makedirs(OUT, exist_ok=True); f.save(f'{OUT}/{file}')
        print(file, len(self.layers), 'icons', os.path.getsize(f'{OUT}/{file}') // 1024, 'KB')


def noto():
    """{codepoint: outline on the 24 grid} for every single-character emoji."""
    out = {}
    for file in glob.glob(f'{NOTO}/files/*wght-normal.woff2'):
        f = instantiateVariableFont(TTFont(file), {'wght': 500})
        gs = f.getGlyphSet()
        for c, n in f.getBestCmap().items():
            if c < 0x2600 or 0x1F1E6 <= c <= 0x1F1FF or 0x1F3FB <= c <= 0x1F3FF or c in (0xFE0F, 0x2714, 0x2716) or c in out:
                continue
            p = Path()
            gs[n].draw(p.getPen(glyphSet=gs))
            if not len(list(p.segments)):
                continue
            x0, y0, x1, y1 = p.bounds
            k = 21.5 * Z / max(x1 - x0, y1 - y0)
            q = Path()
            p.draw(TransformPen(q.getPen(), (k, 0, 0, -k, 12 * Z - k * (x0 + x1) / 2, 12 * Z + k * (y0 + y1) / 2)))
            q.simplify(fix_winding=True)
            out[c] = q
    return out


def ranges(cps):
    cps, out = sorted(cps), []
    for c in cps:
        if out and out[-1][1] == c - 1:
            out[-1][1] = c
        else:
            out.append([c, c])
    return ', '.join(f'U+{a:X}' + (f'-{b:X}' if b > a else '') for a, b in out)


root = os.path.join(os.path.dirname(__file__), '../..')
picker = {ord(c) for c in open(f'{root}/src/planner/emojiData.ts').read() if ord(c) >= 0x2600}
main, more, names = Font(), Font(), {}
for item in re.split(r'[|\n]', ICONS.strip()):
    ch, name = item.split(' ')
    names.setdefault(name, []).append(ord(ch))
for spec, cps in names.items():
    name, _, col = spec.partition(':')
    p = lucide(name)
    main.add('i_' + re.sub(r'\W', '_', spec), cps, stroked(p, 2.0), stroked(p, .55), col or None, p)
main.add('family', [], stroked(lucide('users-round'), 2.0), stroked(lucide('users-round'), .55), None, lucide('users-round'))
for table, svg, hi in ((DOTS, '<circle cx="12" cy="12" r="6.6"/>', '<circle cx="10.2" cy="9.8" r="1.9"/>'),
                       (SQUARES, '<rect x="5" y="5" width="14" height="14" rx="3.6"/>', '<rect x="7.2" y="7.2" width="5" height="2.4" rx="1.2"/>')):
    for ch, col in table.items():
        main.add(f'solid_{ord(ch):X}', [ord(ch)], shape(svg), shape(hi), col)
for c, p in sorted(noto().items()):
    if c not in main.cmap:
        (main if c in picker or chr(c) in '👨👩👧' else more).add(f'n{c:X}', [c], p)
missing = [c for c in picker if c not in main.cmap]
print('picker emoji with no icon:', ''.join(map(chr, missing)) or 'none')
main.save('nexus-neon.woff2'); more.save('nexus-neon-more.woff2')
shared = {0x200D, 0xFE0E, 0xFE0F, *range(0x1F3FB, 0x1F400)}


def faces(family, url):
    return ''.join(f"""@font-face {{
  font-family: '{family}';
  src: url('{url}{file}') format('woff2');
  font-display: block;
  unicode-range: {r};
}}
""" for file, r in (('nexus-neon.woff2', ranges(set(main.cmap))), ('nexus-neon-more.woff2', ranges(set(more.cmap) - shared))))


NOTE = '/* Made by tools/neon-font/build.py: emoji drawn as neon line icons. */\n'
with open(f'{root}/src/neon-icons.css', 'w') as f:
    f.write(NOTE + faces('Nexus Neon', '/fonts/') + """@font-palette-values --neon-light {
  font-family: 'Nexus Neon';
  base-palette: 1;
}
@font-palette-values --neon-white {
  font-family: 'Nexus Neon';
  base-palette: 2;
}
""")
# The digest names its fonts in many places, so the icons join those families.
with open(f'{root}/public/briefing/neon-icons.css', 'w') as f:
    f.write(NOTE + ''.join(faces(n, '../fonts/') for n in ('Nexus Neon', 'Source Sans 3', 'Fraunces', 'IBM Plex Mono')))
