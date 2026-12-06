"""Generate src/components/brand/PeekingCat.tsx: Pawket's tuxedo tom peeking over a card.

Same drawing language as the Caracal mascot (round soft head, big glinting eyes, blush, paws on
the card rim, every edge drawn as a hand-wobbled fur line under a pencil filter), in Pawket's
tuxedo style: black head, white blaze and chin, amber eyes, white paws.

Run from apps/web:  python3 scripts/gen_peeking_cat.py
"""

import math
import random
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "src/components/brand/PeekingCat.tsx"


def cubic(p0, p1, p2, p3, t):
    u = 1 - t
    return (
        u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
        u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1],
    )


def sample(segments, step=0.9):
    """segments: list of (p0, p1, p2, p3). Returns points spaced about `step` apart."""
    dense = []
    for seg in segments:
        for i in range(200):
            dense.append(cubic(*seg, i / 200))
    dense.append(segments[-1][3])
    pts = [dense[0]]
    acc = 0.0
    for a, b in zip(dense, dense[1:]):
        acc += math.dist(a, b)
        if acc >= step:
            pts.append(b)
            acc = 0.0
    if math.dist(pts[-1], dense[-1]) > 0.05:
        pts.append(dense[-1])
    return pts


def ellipse(cx, cy, rx, ry):
    k = 0.5523
    return [
        ((cx - rx, cy), (cx - rx, cy - k * ry), (cx - k * rx, cy - ry), (cx, cy - ry)),
        ((cx, cy - ry), (cx + k * rx, cy - ry), (cx + rx, cy - k * ry), (cx + rx, cy)),
        ((cx + rx, cy), (cx + rx, cy + k * ry), (cx + k * rx, cy + ry), (cx, cy + ry)),
        ((cx, cy + ry), (cx - k * rx, cy + ry), (cx - rx, cy + k * ry), (cx - rx, cy)),
    ]


def fur(segments, amp=0.75, wave=5.5, seed=1, closed=False):
    """A fur line: the base curve pushed along its normal by a small wiggle plus slow drift."""
    rnd = random.Random(seed)
    pts = sample(segments)
    n = len(pts)
    drift = [rnd.uniform(-1, 1) for _ in range(n // 12 + 3)]
    out = []
    s = 0.0
    for i, p in enumerate(pts):
        a = pts[i - 1] if i > 0 else pts[i]
        b = pts[i + 1] if i < n - 1 else pts[i]
        dx, dy = b[0] - a[0], b[1] - a[1]
        ln = math.hypot(dx, dy) or 1
        nx, ny = dy / ln, -dx / ln
        if i:
            s += math.dist(pts[i - 1], p)
        f = i / 12
        j = int(f)
        d = drift[j] * (1 - (f - j)) + drift[j + 1] * (f - j)
        off = amp * math.sin(2 * math.pi * s / wave + seed) + 0.35 * d
        taper = 1.0
        if not closed:
            taper = min(1.0, i / 6, (n - 1 - i) / 6)
        out.append((p[0] + nx * off * taper, p[1] + ny * off * taper))
    d = "M" + " L".join(f"{x:.2f} {y:.2f}" for x, y in out)
    return d + (" Z" if closed else "")


def strand(x0, y0, x1, y1, bend, seed):
    """A short curly hair line (ear floof)."""
    mx, my = (x0 + x1) / 2 + bend, (y0 + y1) / 2
    return fur([((x0, y0), (mx, my), (mx, my), (x1, y1))], amp=0.45, wave=3.2, seed=seed)


def plain(segments):
    d = f"M{segments[0][0][0]} {segments[0][0][1]}"
    for _, c1, c2, p in segments:
        d += f" C{c1[0]} {c1[1]} {c2[0]} {c2[1]} {p[0]} {p[1]}"
    return d + " Z"


# ---- head, on a 150 x 126 board (viewBox 0 -6 150 126); the card hides everything below y 112
EAR_L = [((24, 90), (22, 68), (24, 48), (31, 27)), ((31, 27), (44, 35), (57, 47), (66, 64)), ((66, 64), (50, 70), (36, 80), (24, 90))]
EAR_R = [((126, 90), (128, 68), (126, 48), (119, 27)), ((119, 27), (106, 35), (93, 47), (84, 64)), ((84, 64), (100, 70), (114, 80), (126, 90))]
INNER_L = [((33, 80), (32, 66), (33, 52), (37, 40)), ((37, 40), (46, 46), (53, 54), (58, 64)), ((58, 64), (48, 68), (40, 73), (33, 80))]
INNER_R = [((117, 80), (118, 66), (117, 52), (113, 40)), ((113, 40), (104, 46), (97, 54), (92, 64)), ((92, 64), (102, 68), (110, 73), (117, 80))]
FACE = ellipse(75, 110, 57, 49)
BLAZE = [((75, 56), (78, 68), (82, 80), (88, 90)), ((88, 90), (95, 100), (94, 114), (75, 117)), ((75, 117), (56, 114), (55, 100), (62, 90)), ((62, 90), (68, 80), (72, 68), (75, 56))]
CHIN = ellipse(75, 124, 34, 17)

head = {
    "earL": plain(EAR_L),
    "earR": plain(EAR_R),
    "innerL": plain(INNER_L),
    "innerR": plain(INNER_R),
    "earLineL": fur(EAR_L[:2], seed=3),
    "earLineR": fur(EAR_R[:2], seed=5),
    "face": plain(FACE),
    "faceLine": fur(FACE, amp=0.85, wave=6, seed=7, closed=True),
    "blaze": fur(BLAZE, amp=0.6, wave=4.5, seed=11, closed=True),
    "chin": fur(CHIN, amp=0.6, wave=4.5, seed=13, closed=True),
    "floofL": " ".join([strand(38, 78, 42, 60, 3, 21), strand(43, 76, 47, 62, 2.5, 22), strand(48, 74, 50, 64, 2, 23)]),
    "floofR": " ".join([strand(112, 78, 108, 60, -3, 24), strand(107, 76, 103, 62, -2.5, 25), strand(102, 74, 100, 64, -2, 26)]),
    "whiskers": " ".join(
        [
            fur([((52, 110), (40, 106), (30, 106), (20, 108))], amp=0.35, wave=4, seed=31),
            fur([((52, 113), (40, 113), (30, 115), (21, 118))], amp=0.35, wave=4, seed=32),
            fur([((98, 110), (110, 106), (120, 106), (130, 108))], amp=0.35, wave=4, seed=33),
            fur([((98, 113), (110, 113), (120, 115), (129, 118))], amp=0.35, wave=4, seed=34),
        ]
    ),
}

# ---- paws, on a 150 x 26 board, sitting on the card's top edge
PAW_L = ellipse(38, 12, 12.5, 8.6)
PAW_R = ellipse(112, 12, 12.5, 8.6)
paws = {
    "pawL": plain(PAW_L),
    "pawR": plain(PAW_R),
    "pawLineL": fur(PAW_L, amp=0.55, wave=4.2, seed=41, closed=True),
    "pawLineR": fur(PAW_R, amp=0.55, wave=4.2, seed=43, closed=True),
    "toesL": "M34 5 L34 9.8 M42 5 L42 9.8",
    "toesR": "M108 5 L108 9.8 M116 5 L116 9.8",
}

consts = "\n".join(f'const {k} = "{v}";' for k, v in {**head, **paws}.items())

tsx = f'''// GENERATED by scripts/gen_peeking_cat.py. Edit the script, not this file.
// Pawket's mascot: a tuxedo tom peeking over a card. The head sits behind the card, the paws in front
// of it, on the rim. Colours come from the --pc-* tokens, moods from the .cat rules in globals.css.
// Parts are grouped so moods can move them: ears, eyes, eyelids, happy eyes, yawn, z's, "?", sweat drop.
import {{ useId, type CSSProperties }} from "react";
import type {{ CatMood }} from "./moods";

{consts}

function Pencil({{ id }}: {{ id: string }}) {{
  return (
    <defs>
      <filter id={{id}} x="-10%" y="-10%" width="120%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves={{2}} seed={{4}} result="n" />
        <feDisplacementMap in="SourceGraphic" in2="n" scale={{1.5}} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  );
}}

const line = {{ fill: "none", strokeLinecap: "round", strokeLinejoin: "round" }} as const;

/** prop: the page's object the cat keeps holding while it dozes or yawns ("bill", "coin") */
type Props = {{ className?: string; style?: CSSProperties; mood?: CatMood; prop?: string }};

/* Behind the card. Width 112: the board is 150 wide. */
export function CatHead({{ className = "", style, mood = "peek", prop }}: Props) {{
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg viewBox="0 -6 150 126" overflow="visible" className={{`cat ${{className}}`}} data-mood={{mood}} data-prop={{prop}} style={{style}} aria-hidden>
      <Pencil id={{id}} />
      {{/* rain: a lavender umbrella held over the head (its handle runs down behind the head) */}}
      <g className="cat-umbrella">
        <path d="M75 22 L75 96" stroke="var(--pc-line)" strokeWidth={{3}} strokeLinecap="round" />
        <path d="M20 22 Q75 -30 130 22 Q120.8 16 111.6 22 Q102.4 16 93.2 22 Q84 16 75 22 Q66 16 56.8 22 Q47.6 16 38.4 22 Q29.2 16 20 22 Z" fill="var(--lavender)" stroke="var(--pc-line)" strokeWidth={{2}} strokeLinejoin="round" />
        <path d="M75 -4 Q60 6 56.8 22 M75 -4 Q90 6 93.2 22" fill="none" stroke="var(--pc-line)" strokeWidth={{1.4}} opacity={{0.5}} />
        <path d="M75 -4 L75 -11" stroke="var(--pc-line)" strokeWidth={{2.4}} strokeLinecap="round" />
      </g>
      <g className="cat-head">
        <g className="cat-ear-l">
          <path d={{earL}} fill="var(--pc-fur)" />
          <path d={{innerL}} fill="var(--pc-ear)" />
          <g filter={{`url(#${{id}})`}}>
            <path d={{earLineL}} {{...line}} stroke="var(--pc-line)" strokeWidth={{2.3}} />
            <path d={{floofL}} {{...line}} stroke="var(--pc-white)" strokeWidth={{1.6}} />
          </g>
        </g>
        <g className="cat-ear-r">
          <path d={{earR}} fill="var(--pc-fur)" />
          <path d={{innerR}} fill="var(--pc-ear)" />
          <g filter={{`url(#${{id}})`}}>
            <path d={{earLineR}} {{...line}} stroke="var(--pc-line)" strokeWidth={{2.3}} />
            <path d={{floofR}} {{...line}} stroke="var(--pc-white)" strokeWidth={{1.6}} />
          </g>
        </g>
        <path d={{face}} fill="var(--pc-fur)" />
        <path d={{blaze}} fill="var(--pc-white)" />
        <path d={{chin}} fill="var(--pc-white)" />
        <g filter={{`url(#${{id}})`}}>
          <path d={{faceLine}} {{...line}} stroke="var(--pc-line)" strokeWidth={{2.3}} />
          <path d={{whiskers}} {{...line}} stroke="var(--pc-whisker)" strokeWidth={{1.2}} />
        </g>
        <g className="cat-eyes">
          {{[54, 96].map((x) => (
            <g key={{x}} className="cat-eye">
              <circle cx={{x}} cy={{99}} r={{11}} fill="var(--pc-eye)" />
              <g className="cat-pupil">
                <circle cx={{x}} cy={{99.5}} r={{7.6}} fill="var(--pc-pupil)" />
                <circle cx={{x + 3.6}} cy={{95}} r={{3.6}} fill="#fff" />
                <circle cx={{x - 3}} cy={{103}} r={{1.6}} fill="#fff" />
              </g>
            </g>
          ))}}
        </g>
        <g className="cat-lids" {{...line}} stroke="var(--pc-white)" strokeWidth={{2.6}}>
          <path d="M44 99 Q54 106 64 99" />
          <path d="M86 99 Q96 106 106 99" />
        </g>
        <g className="cat-happy" {{...line}} stroke="var(--pc-white)" strokeWidth={{2.8}}>
          <path d="M45 102 Q54 91 63 102" />
          <path d="M87 102 Q96 91 105 102" />
        </g>
        <ellipse cx={{36}} cy={{113}} rx={{8}} ry={{4.6}} fill="var(--pc-blush)" />
        <ellipse cx={{114}} cy={{113}} rx={{8}} ry={{4.6}} fill="var(--pc-blush)" />
        <path d="M71 107 Q75 104.6 79 107 Q77 110.6 75 111 Q73 110.6 71 107 Z" fill="var(--pc-nose)" />
        <g className="cat-yawn">
          <ellipse cx={{75}} cy={{117}} rx={{6}} ry={{7}} fill="#3a1717" />
          <ellipse cx={{75}} cy={{121}} rx={{3.8}} ry={{2.4}} fill="var(--pc-ear)" />
        </g>
        {{/* snow: flakes settled on the ears and the top of the head */}}
        <g className="cat-snowcap" fill="#ffffff" stroke="rgb(120 130 160 / 0.45)" strokeWidth={{0.8}}>
          <circle cx={{31}} cy={{33}} r={{3.6}} />
          <circle cx={{37}} cy={{40}} r={{2.6}} />
          <circle cx={{119}} cy={{33}} r={{3.6}} />
          <circle cx={{113}} cy={{40}} r={{2.6}} />
          <circle cx={{66}} cy={{60}} r={{3}} />
          <circle cx={{75}} cy={{57}} r={{3.8}} />
          <circle cx={{84}} cy={{60}} r={{2.8}} />
        </g>
      </g>
      <g className="cat-zzz" fill="var(--pc-z)" fontWeight={{700}}>
        <text x={{124}} y={{60}} fontSize={{16}}>z</text>
        <text x={{134}} y={{44}} fontSize={{12}}>z</text>
        <text x={{142}} y={{31}} fontSize={{9}}>z</text>
      </g>
      <text className="cat-q" x={{128}} y={{40}} fontSize={{26}} fontWeight={{700}} fill="var(--pc-z)">?</text>
      {{/* Activity: a magnifying glass the cat sweeps across its eyes, checking the list */}}
      <g className="cat-lens">
        <path d="M105.5 108.5 L117 121" stroke="var(--pc-line)" strokeWidth={{6}} strokeLinecap="round" />
        <path d="M106.5 109.5 L116 120" stroke="var(--amber)" strokeWidth={{3.2}} strokeLinecap="round" />
        <circle cx={{96}} cy={{99}} r={{13.5}} fill="rgb(220 235 255 / 0.32)" stroke="var(--pc-line)" strokeWidth={{3.2}} />
        <path d="M87.5 93.5 Q90 89 95 88" fill="none" stroke="#fff" strokeWidth={{2}} strokeLinecap="round" />
      </g>
      {{/* Bills: a receipt the cat holds up and ticks off line by line */}}
      <g className="cat-bill">
        <path d="M126 62 H150 V98 L147 101 L144 98 L141 101 L138 98 L135 101 L132 98 L129 101 L126 98 Z" fill="#fff" stroke="var(--pc-line)" strokeWidth={{1.5}} strokeLinejoin="round" />
        <path d="M130 70 H139 M130 78 H141 M130 86 H137" stroke="#c9c9c4" strokeWidth={{2}} strokeLinecap="round" />
        <g fill="none" stroke="#1d9a5c" strokeWidth={{2}} strokeLinecap="round" strokeLinejoin="round">
          <path className="cat-tick cat-tick-1" d="M142.6 70 L144.4 71.8 L147.6 68" />
          <path className="cat-tick cat-tick-2" d="M142.6 78 L144.4 79.8 L147.6 76" />
          <path className="cat-tick cat-tick-3" d="M142.6 86 L144.4 87.8 L147.6 84" />
        </g>
      </g>
      {{/* Goals: a coin the cat flips and drops behind the card, into the pocket */}}
      <g className="cat-coin">
        <g className="cat-coin-spin">
          <circle cx={{120}} cy={{110}} r={{8.5}} fill="var(--amber)" stroke="var(--pc-line)" strokeWidth={{1.6}} />
          <circle cx={{120}} cy={{110}} r={{5.2}} fill="none" stroke="#b07d00" strokeWidth={{1.3}} />
          <path d="M116.4 106.4 Q117.8 105.2 119.4 105" fill="none" stroke="#fff" strokeWidth={{1.4}} strokeLinecap="round" />
        </g>
      </g>
      <path className="cat-sweat" d="M24 66 C27 72 29 76 27 79 C25 81.5 21 81 20.5 78 C20 75 22 71 24 66 Z" fill="#9ed1ff" stroke="var(--pc-line)" strokeWidth={{1.4}} />
    </svg>
  );
}}

/* In front of the card, overlapping its top edge. */
export function CatPaws({{ className = "", style, mood = "peek", prop }}: Props) {{
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg viewBox="0 0 150 26" overflow="visible" className={{`cat-paws ${{className}}`}} data-mood={{mood}} data-prop={{prop}} style={{style}} aria-hidden>
      <Pencil id={{id}} />
      <g className="cat-paw-l">
        <path d={{pawL}} fill="var(--pc-white)" />
        <path d={{pawLineL}} {{...line}} stroke="var(--pc-paw-line)" strokeWidth={{2.1}} filter={{`url(#${{id}})`}} />
        <path d={{toesL}} {{...line}} stroke="var(--pc-toe)" strokeWidth={{1.3}} />
      </g>
      <g className="cat-paw-r">
        <path d={{pawR}} fill="var(--pc-white)" />
        <path d={{pawLineR}} {{...line}} stroke="var(--pc-paw-line)" strokeWidth={{2.1}} filter={{`url(#${{id}})`}} />
        <path d={{toesR}} {{...line}} stroke="var(--pc-toe)" strokeWidth={{1.3}} />
      </g>
    </svg>
  );
}}
'''

OUT.write_text(tsx, encoding="utf-8")
print("wrote", OUT, len(tsx), "bytes")
