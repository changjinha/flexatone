#!/usr/bin/env python3
"""
Flexatone — tools/build-icon-font.py
Builds fonts/flexatone-icons.ttf: monochrome line glyphs for the emoji code points the UI uses as icons
(lock, link, dice, ...). The font is listed first in the app's font stacks with a unicode-range (shell.css),
so those characters draw in the text colour instead of as colour emoji; the strings in the code are unchanged.
UI가 아이콘으로 쓰는 이모지 코드포인트용 단색 선 글리프 글꼴을 만듦. 글꼴 스택 맨 앞에 unicode-range로 등록되어
해당 문자가 색 이모지 대신 글자색으로 그려짐. 코드의 문자열은 그대로.

Run:  python3 tools/build-icon-font.py      (needs fontTools)
A new icon = one entry in GLYPHS + its code point in the unicode-range of shell.css.
"""
import math, os
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

UPM, ADV, T = 1000, 1050, 70
CX, CY = 525, 345


def area(p):
    return sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p))) / 2


def solid(p):  # counter-clockwise = filled
    return p if area(p) > 0 else p[::-1]


def hole(p):  # clockwise = cut out
    return p if area(p) < 0 else p[::-1]


def ell(cx, cy, rx, ry, n=40, a0=0, a1=360):
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * k / n)), cy + ry * math.sin(math.radians(a0 + (a1 - a0) * k / n))) for k in range(n + (0 if a1 - a0 == 360 else 1))]


def disc(cx, cy, r):
    return [solid(ell(cx, cy, r, r))]


def ring(cx, cy, r, t=T, ry=None):
    ry = r if ry is None else ry
    return [solid(ell(cx, cy, r, ry)), hole(ell(cx, cy, r - t, ry - t))]


def rect(x0, y0, x1, y1):
    return [solid([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])]


def rhole(x0, y0, x1, y1):
    return [hole([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])]


def box(x0, y0, x1, y1, t=T):
    return rect(x0, y0, x1, y1) + rhole(x0 + t, y0 + t, x1 - t, y1 - t)


def line(x0, y0, x1, y1, t=T):
    d = math.hypot(x1 - x0, y1 - y0)
    nx, ny = -(y1 - y0) / d * t / 2, (x1 - x0) / d * t / 2
    return [solid([(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)])]


def arc(cx, cy, r, a0, a1, t=T):  # r = centre line
    return [solid(ell(cx, cy, r + t / 2, r + t / 2, 24, a0, a1) + ell(cx, cy, r - t / 2, r - t / 2, 24, a1, a0))]


def poly(*p):
    return [solid(list(p))]


LOCK_BODY = rect(225, -55, 825, 400) + [hole(ell(525, 170, 60, 60, 20))]

GLYPHS = {
    0x1F517: ('link', ring(370, CY, 215) + ring(680, CY, 215)),
    0x1F310: ('globe', ring(CX, CY, 400) + ring(CX, CY, 190, 60, 400) + line(125, CY, 925, CY, 60)),
    0x1F512: ('lock', LOCK_BODY + arc(525, 520, 200, 0, 180) + line(325, 400, 325, 520) + line(725, 400, 725, 520)),
    0x1F513: ('unlock', LOCK_BODY + arc(725, 520, 200, 0, 180) + line(525, 400, 525, 520) + line(925, 430, 925, 520)),
    0x1F3B2: ('dice', box(145, -35, 905, 725) + disc(345, 525, 62) + disc(CX, CY, 62) + disc(705, 165, 62)),
    0x1F3AF: ('target', ring(CX, CY, 400) + ring(CX, CY, 225) + disc(CX, CY, 75)),
    0x1F9F2: ('magnet', arc(CX, 280, 255, 180, 360, 150) + rect(195, 280, 345, 730) + rect(705, 280, 855, 730) + rhole(190, 540, 350, 590) + rhole(700, 540, 860, 590)),
    0x1F3B9: ('keys', box(105, 45, 945, 645) + line(385, 45, 385, 645, 50) + line(665, 45, 665, 645, 50) + rect(330, 330, 440, 645) + rect(610, 330, 720, 645)),
    0x1F3AC: ('video', box(105, 25, 945, 665) + poly((430, 190), (690, 345), (430, 500))),
    0x1F4CC: ('pin', disc(CX, 520, 205) + line(CX, 520, CX, -70)),
    0x1F4CD: ('place', ring(CX, 490, 240) + line(CX, 260, CX, -70)),
    0x1F39A: ('fader', line(360, -45, 360, 735, 50) + line(690, -45, 690, 735, 50) + rect(255, 430, 465, 560) + rect(585, 130, 795, 260)),
    0x1F4F7: ('camera', box(105, 5, 945, 605) + rect(380, 605, 670, 700) + ring(CX, 305, 175)),
    0x1F4F8: ('camera', None),
    0x1F58C: ('brush', line(880, 730, 430, 280, 95) + poly((340, 360), (510, 190), (160, 10))),
    0x1F465: ('people', disc(390, 520, 145) + [solid(ell(390, -45, 265, 340, 24, 0, 180))] + disc(725, 560, 115) + [solid(ell(725, -45, 215, 420, 24, 0, 180))]),
    0x1F441: ('eye', ring(CX, CY, 430, T, 265) + disc(CX, CY, 115)),
    0x1F4D0: ('square', [solid([(125, -35), (925, -35), (125, 765)]), hole([(195, 35), (756, 35), (195, 596)])]),
    0x1F50A: ('speaker', poly((120, 220), (300, 220), (520, 40), (520, 650), (300, 470), (120, 470)) + arc(520, CY, 190, -50, 50) + arc(520, CY, 340, -50, 50)),
    0x1F4C8: ('chart', line(125, 745, 125, -35, 60) + line(95, -35, 925, -35, 60) + line(220, 150, 440, 390) + line(440, 390, 570, 265) + line(570, 265, 880, 650)),
    0x270B: ('hand', None),
}
GLYPHS[0x1F4F8] = ('camera2', GLYPHS[0x1F4F7][1])
# hand (grab / pan): palm + four fingers + thumb / 손(잡기·이동)
GLYPHS[0x270B] = ('hand', rect(300, -40, 760, 380) + line(345, 380, 345, 640, 90) + line(465, 380, 465, 730, 90) + line(590, 380, 590, 700, 90) + line(715, 380, 715, 600, 90) + line(300, 120, 170, 330, 90))


def main():
    names, cmap, glyphs, metrics = ['.notdef'], {}, {}, {'.notdef': (ADV, 0)}
    glyphs['.notdef'] = TTGlyphPen(None).glyph()
    for cp, (name, contours) in GLYPHS.items():
        pen = TTGlyphPen(None)
        for c in contours:
            pen.moveTo((round(c[0][0]), round(c[0][1])))
            for x, y in c[1:]:
                pen.lineTo((round(x), round(y)))
            pen.closePath()
        names.append(name)
        cmap[cp] = name
        glyphs[name] = pen.glyph()
        metrics[name] = (ADV, 0)
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(names)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({n: (metrics[n][0], fb.font['glyf'][n].xMin if hasattr(fb.font['glyf'][n], 'xMin') else 0) for n in names})
    fb.setupHorizontalHeader(ascent=800, descent=-200)
    fb.setupNameTable({'familyName': 'Flexatone Icons', 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
    fb.setupPost()
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'fonts', 'flexatone-icons.ttf')
    fb.save(out)
    print(os.path.normpath(out), os.path.getsize(out), 'bytes;', 'unicode-range:', ', '.join(f'U+{cp:X}' for cp in sorted(cmap)))


if __name__ == '__main__':
    main()
