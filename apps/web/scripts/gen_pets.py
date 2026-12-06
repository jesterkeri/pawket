"""Generate Pawket's companions: src/components/brand/pets.ts (every animal's own parts) and
src/components/brand/PeekingCat.tsx (the shared drawing every animal uses).

Joshua, 6 Dec: people choose how their Pawket looks. 5 cats (tuxedo by default, British Shorthair,
Serval, Maine Coon, white Persian), 5 dogs (Samoyed, Husky, Golden Retriever, Corgi, Border Collie)
and 2 rabbits (Holland Lop, Dutch).

Same drawing language as the tuxedo tom (round soft head, big glinting eyes, blush, paws on the card
rim, every edge a hand-wobbled fur line under a pencil filter). Every animal shares the eyes, lids,
happy eyes, yawn, props and paws, so every mood and emote works for all of them; an animal only
brings its ears, face, markings, nose and colours. Only the top of the head shows above the card
(the card hides everything below y 112), so breeds are told apart by ears, forehead and colour.

Run from apps/web:  python3 scripts/gen_pets.py
"""

import json
import math
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "src/components/brand"
STEP = 0.9  # spacing of the points along a fur line (as the original tuxedo drawing)
# Caracal's squiggly pencil line: a clearly visible wobble on every outline
SQUIGGLE = {"amp": 1.35, "wave": 3.9}


def cubic(p0, p1, p2, p3, t):
    u = 1 - t
    return (
        u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
        u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1],
    )


def sample(segments, step=STEP):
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
        taper = 1.0 if closed else min(1.0, i / 6, (n - 1 - i) / 6)
        out.append((p[0] + nx * off * taper, p[1] + ny * off * taper))
    d = "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in out)
    return d + (" Z" if closed else "")


def strand(x0, y0, x1, y1, bend, seed):
    mx, my = (x0 + x1) / 2 + bend, (y0 + y1) / 2
    return fur([((x0, y0), (mx, my), (mx, my), (x1, y1))], amp=0.45, wave=3.2, seed=seed)


def plain(segments):
    d = f"M{segments[0][0][0]:.1f} {segments[0][0][1]:.1f}"
    for _, c1, c2, p in segments:
        d += f" C{c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p[0]:.1f} {p[1]:.1f}"
    return d + " Z"


def mirror(segments):
    return [tuple((150 - x, y) for x, y in seg) for seg in segments]


def mirror_strand(args):
    x0, y0, x1, y1, bend, seed = args
    return (150 - x0, y0, 150 - x1, y1, -bend, seed + 100)


# ------------------------------------------------------------------ ears (left side; right is mirrored)
# each: outline, inner (or None), how much of the outline is drawn as a fur line, floof strands
EARS = {
    "cat": dict(
        outer=[((24, 90), (22, 68), (24, 48), (31, 27)), ((31, 27), (44, 35), (57, 47), (66, 64)), ((66, 64), (50, 70), (36, 80), (24, 90))],
        inner=[((33, 80), (32, 66), (33, 52), (37, 40)), ((37, 40), (46, 46), (53, 54), (58, 64)), ((58, 64), (48, 68), (40, 73), (33, 80))],
        floof=[(38, 78, 42, 60, 3, 21), (43, 76, 47, 62, 2.5, 22), (48, 74, 50, 64, 2, 23)],
    ),
    "small_round": dict(
        outer=[((19, 98), (14, 82), (16, 62), (28, 50)), ((28, 50), (40, 47), (51, 55), (58, 70)), ((58, 70), (44, 76), (30, 88), (19, 98))],
        inner=[((26, 90), (23, 78), (25, 64), (31, 57)), ((31, 57), (39, 56), (46, 62), (51, 70)), ((51, 70), (41, 75), (32, 82), (26, 90))],
        floof=[(33, 84, 34, 68, 2, 24), (39, 81, 41, 70, 2, 25)],
    ),
    "tiny_round": dict(
        outer=[((28, 98), (27, 86), (30, 72), (39, 64)), ((39, 64), (48, 62), (55, 68), (60, 77)), ((60, 77), (48, 82), (37, 89), (28, 98))],
        inner=[((34, 91), (34, 82), (37, 73), (42, 69)), ((42, 69), (48, 69), (52, 73), (55, 78)), ((55, 78), (46, 82), (40, 86), (34, 91))],
        floof=[(42, 86, 44, 75, 1.5, 26)],
    ),
    "serval": dict(
        outer=[((20, 92), (12, 64), (14, 28), (33, 5)), ((33, 5), (47, 18), (60, 42), (66, 66)), ((66, 66), (50, 72), (32, 82), (20, 92))],
        inner=[((28, 82), (22, 60), (24, 33), (35, 18)), ((35, 18), (45, 29), (54, 46), (58, 64)), ((58, 64), (46, 68), (36, 74), (28, 82))],
        floof=[(36, 76, 38, 52, 3, 27), (42, 74, 44, 50, 2, 28), (48, 72, 50, 54, 2, 29)],
    ),
    "tufted": dict(
        outer=[((22, 92), (18, 66), (20, 40), (28, 18)), ((28, 18), (44, 30), (58, 46), (66, 64)), ((66, 64), (50, 70), (34, 80), (22, 92))],
        inner=[((31, 82), (28, 64), (29, 46), (33, 32)), ((33, 32), (44, 40), (52, 50), (58, 63)), ((58, 63), (48, 68), (38, 74), (31, 82))],
        floof=[(34, 82, 37, 42, 5, 30), (40, 80, 43, 44, 4, 31), (46, 78, 49, 50, 3, 32), (51, 74, 54, 58, 2, 35)],
        # lynx tuft: a dark two-pointed flame growing straight out of the ear tip
        tip=[((24, 27), (23, 17), (21, 8), (20, -1)), ((20, -1), (25, 5), (27, 10), (28, 15)), ((28, 15), (30, 8), (33, 3), (36, -2)), ((36, -2), (35, 9), (34, 18), (33, 27)), ((33, 27), (30, 26), (27, 26), (24, 27))],
    ),
    "prick": dict(
        outer=[((24, 90), (26, 62), (28, 40), (34, 20)), ((34, 20), (48, 34), (58, 48), (64, 64)), ((64, 64), (50, 70), (36, 80), (24, 90))],
        inner=[((32, 80), (33, 62), (35, 46), (38, 33)), ((38, 33), (47, 42), (53, 52), (57, 63)), ((57, 63), (47, 68), (39, 73), (32, 80))],
        floof=[(38, 76, 41, 56, 2.5, 35), (44, 74, 47, 58, 2, 36)],
    ),
    "prick_small": dict(
        outer=[((26, 90), (26, 68), (28, 50), (36, 34)), ((36, 34), (48, 42), (56, 52), (62, 64)), ((62, 64), (48, 70), (36, 80), (26, 90))],
        inner=[((33, 82), (33, 68), (35, 56), (39, 45)), ((39, 45), (47, 50), (52, 56), (56, 64)), ((56, 64), (46, 69), (39, 75), (33, 82))],
        floof=[(39, 78, 42, 62, 2, 37), (44, 76, 47, 64, 2, 38)],
    ),
    "corgi": dict(
        outer=[((22, 92), (12, 60), (12, 26), (20, 6)), ((20, 6), (40, 18), (58, 40), (66, 64)), ((66, 64), (50, 70), (34, 80), (22, 92))],
        inner=[((30, 82), (22, 58), (22, 32), (26, 18)), ((26, 18), (40, 28), (52, 46), (58, 63)), ((58, 63), (48, 68), (38, 74), (30, 82))],
        floof=[(36, 78, 37, 48, 3, 39), (42, 76, 44, 52, 2.5, 40)],
    ),
    "semi": dict(  # border collie: the ear stands to a rounded peak, then folds forward with the tip toward the eye
        outer=[((24, 92), (20, 70), (22, 52), (32, 40)), ((32, 40), (40, 33), (52, 35), (60, 46)), ((60, 46), (62, 54), (63, 60), (64, 66)), ((64, 66), (50, 72), (36, 82), (24, 92))],
        inner=[((32, 84), (31, 74), (33, 65), (38, 60)), ((38, 60), (46, 61), (53, 63), (58, 67)), ((58, 67), (48, 71), (40, 77), (32, 84))],
        tip=[((32, 42), (41, 45), (52, 45), (60, 47)), ((60, 47), (58, 56), (53, 64), (48, 71)), ((48, 71), (43, 68), (37, 58), (33, 48)), ((33, 48), (32.5, 46), (32, 44), (32, 42))],
        crease=[((33, 43), (41, 46.5), (51, 46.5), (59, 48))],
        floof=[],
        line_parts=3,
    ),
    "rabbit_up": dict(
        outer=[((38, 82), (28, 52), (28, 2), (45, -14)), ((45, -14), (62, -8), (67, 30), (64, 76)), ((64, 76), (56, 80), (47, 82), (38, 82))],
        inner=[((44, 70), (37, 48), (37, 8), (47, -3)), ((47, -3), (57, 3), (59, 32), (58, 68)), ((58, 68), (54, 70), (49, 71), (44, 70))],
        floof=[],
        line_parts=2,
    ),
    "rabbit_lop": dict(  # the lop's crown: ears rise into a dome on top of the head, then hang long past the cheeks
        outer=[((57, 62), (50, 42), (30, 40), (18, 54)), ((18, 54), (6, 72), (3, 104), (9, 126)), ((9, 126), (15, 140), (30, 140), (35, 126)), ((35, 126), (36, 104), (42, 82), (57, 62))],
        inner=None,
        floof=[],
        line_parts=4,
        front=True,
    ),
    "floppy": dict(  # golden retriever: drop ears set at the sides of a broad head, hanging close to the cheeks
        outer=[((34, 66), (24, 68), (16, 78), (14, 92)), ((14, 92), (13, 106), (18, 117), (27, 122)), ((27, 122), (33, 112), (38, 96), (42, 82)), ((42, 82), (43, 74), (40, 67), (34, 66))],
        inner=None,
        # feathering: longer, lighter fur along the ear's lower edge
        floof=[(15, 100, 9, 110, -2, 96), (17, 110, 12, 120, -2, 97), (22, 118, 19, 128, -1, 98), (28, 121, 28, 130, 1, 99)],
        line_parts=4,
        front=True,
    ),
}

CAT_NOSE = "M71 107 Q75 104.6 79 107 Q77 110.6 75 111 Q73 110.6 71 107 Z"
DOG_NOSE = "M66.5 105 Q75 100.5 83.5 105 Q82.5 111.5 75 113.5 Q67.5 111.5 66.5 105 Z"
RABBIT_NOSE = "M72 106.5 Q75 105 78 106.5 Q76.5 109.3 75 109.8 Q73.5 109.3 72 106.5 Z"

FACE = ellipse(75, 110, 57, 49)
WHISKERS = " ".join(
    [
        fur([((52, 110), (40, 106), (30, 106), (20, 108))], amp=0.35, wave=4, seed=31),
        fur([((52, 113), (40, 113), (30, 115), (21, 118))], amp=0.35, wave=4, seed=32),
        fur([((98, 110), (110, 106), (120, 106), (130, 108))], amp=0.35, wave=4, seed=33),
        fur([((98, 113), (110, 113), (120, 115), (129, 118))], amp=0.35, wave=4, seed=34),
    ]
)


def blob(points, seed, amp=0.55, wave=4.5):
    """A closed marking from a list of cubic segments, with a soft fur edge."""
    return fur(points, amp=amp, wave=wave, seed=seed, closed=True)


def spot(cx, cy, rx, ry, seed):
    return blob(ellipse(cx, cy, rx, ry), seed, amp=0.35, wave=3)


def stroke(points, seed, amp=0.5):
    return fur(points, amp=amp, wave=4, seed=seed)


# markings, on the visible top of the face
TUX_BLAZE = blob([((75, 56), (78, 68), (82, 80), (88, 90)), ((88, 90), (95, 100), (94, 114), (75, 117)), ((75, 117), (56, 114), (55, 100), (62, 90)), ((62, 90), (68, 80), (72, 68), (75, 56))], 11, amp=0.6)
TUX_CHIN = blob(ellipse(75, 124, 34, 17), 13, amp=0.6)
NARROW_BLAZE = blob([((75, 60), (77, 72), (79, 84), (82, 94)), ((82, 94), (90, 104), (90, 116), (75, 118)), ((75, 118), (60, 116), (60, 104), (68, 94)), ((68, 94), (71, 84), (73, 72), (75, 60))], 14, amp=0.5)
MUZZLE = blob(ellipse(75, 120, 30, 15), 15, amp=0.5)
HUSKY_CAP = blob(
    [((18, 106), (16, 74), (40, 60), (75, 60)), ((75, 60), (110, 60), (134, 74), (132, 106)), ((132, 106), (122, 98), (112, 90), (102, 88)), ((102, 88), (92, 86), (84, 88), (80, 93)), ((80, 93), (78, 96), (76, 98), (75, 99)), ((75, 99), (74, 98), (72, 96), (70, 93)), ((70, 93), (66, 88), (58, 86), (48, 88)), ((48, 88), (38, 90), (28, 98), (18, 106))],
    16,
    amp=0.6,
)
HUSKY_MASK = blob(
    [((20, 120), (22, 105), (27, 97), (34, 93)), ((34, 93), (38, 84), (50, 79), (62, 84)), ((62, 84), (67, 86), (70, 92), (72, 98)),
     ((72, 98), (73, 101), (74, 103), (75, 104)), ((75, 104), (76, 103), (77, 101), (78, 98)), ((78, 98), (80, 92), (83, 86), (88, 84)),
     ((88, 84), (100, 79), (112, 84), (116, 93)), ((116, 93), (123, 97), (128, 105), (130, 120)), ((130, 120), (110, 126), (40, 126), (20, 120))],
    19,
    amp=0.55,
)
DUTCH_BLAZE = blob([((75, 60), (80, 74), (86, 90), (92, 104)), ((92, 104), (97, 114), (89, 123), (75, 123)), ((75, 123), (61, 123), (53, 114), (58, 104)), ((58, 104), (64, 90), (70, 74), (75, 60))], 17, amp=0.5)
TABBY_M = stroke([((58, 82), (60, 76), (62, 72), (64, 69)), ((64, 69), (66, 72), (68, 76), (70, 79)), ((70, 79), (72, 74), (74, 69), (75, 65)), ((75, 65), (76, 69), (78, 74), (80, 79)), ((80, 79), (82, 76), (84, 72), (86, 69)), ((86, 69), (88, 72), (90, 76), (92, 82))], 41)
TABBY_CROWN = " ".join([
    stroke([((66, 68), (65, 63), (64, 59), (63, 54))], 93), stroke([((75, 64), (75, 59), (75, 55), (75, 50))], 94), stroke([((84, 68), (85, 63), (86, 59), (87, 54))], 95),
])
TABBY_SIDES = " ".join([
    stroke([((30, 96), (26, 94), (24, 92), (22, 90))], 42), stroke([((32, 102), (27, 101), (24, 100), (21, 99))], 43),
    stroke([((120, 96), (124, 94), (126, 92), (128, 90))], 44), stroke([((118, 102), (123, 101), (126, 100), (129, 99))], 45),
])
SERVAL_STRIPES = " ".join([
    stroke([((64, 82), (63, 76), (63, 70), (64, 64))], 46), stroke([((70, 80), (69.5, 73), (70, 67), (71, 61))], 47),
    stroke([((79.5, 79), (80, 73), (80.5, 68), (80, 62))], 48), stroke([((86, 83), (87, 77), (86.5, 71), (85.5, 65))], 92),
])
SERVAL_TEARS = " ".join([stroke([((47, 104), (45, 108), (44, 111), (43, 114))], 49), stroke([((103, 104), (105, 108), (106, 111), (107, 114))], 50)])
SERVAL_SPOTS = " ".join([spot(56, 76, 3.2, 4.2, 51), spot(94, 76, 3.2, 4.2, 52), spot(47, 86, 2.6, 3.2, 53), spot(103, 86, 2.6, 3.2, 54), spot(62, 66, 2.2, 2.8, 55), spot(88, 66, 2.2, 2.8, 56), spot(34, 98, 2.4, 3, 57), spot(116, 98, 2.4, 3, 58)])
COON_RUFF = " ".join([
    strand(22, 98, 4, 90, -3, 81), strand(20, 106, 1, 104, 2, 82), strand(21, 114, 3, 118, -2, 83), strand(26, 92, 12, 80, 3, 84),
    strand(128, 98, 146, 90, 3, 85), strand(130, 106, 149, 104, -2, 86), strand(129, 114, 147, 118, 2, 87), strand(124, 92, 138, 80, -3, 88),
    strand(62, 64, 58, 54, -2, 89), strand(75, 61, 75, 50, 1.5, 90), strand(88, 64, 92, 54, 2, 91),
])
FLUFF_TOP = " ".join([strand(60, 66, 57, 58, -2, 61), strand(68, 63, 67, 55, -1.5, 62), strand(75, 62, 75, 53, 1, 63), strand(82, 63, 83, 55, 1.5, 64), strand(90, 66, 93, 58, 2, 65)])
FLUFF_SIDES = " ".join([strand(22, 104, 14, 100, -2, 66), strand(21, 112, 13, 110, 2, 67), strand(128, 104, 136, 100, 2, 68), strand(129, 112, 137, 110, -2, 69)])


def shift(segs, dx):
    return [tuple((x + dx, y) for x, y in seg) for seg in segs]


def ears(kind, seed, dx=0):
    e = dict(EARS[kind])
    if dx:
        for k in ("outer", "inner", "inner2", "tip", "crease"):
            if e.get(k):
                e[k] = shift(e[k], dx)
        e["floof"] = [(x0 + dx, y0, x1 + dx, y1, b, sd) for x0, y0, x1, y1, b, sd in e["floof"]]
    outL, outR = e["outer"], mirror(e["outer"])
    parts = e.get("line_parts", 2)
    out = {
        "earL": plain(outL),
        "earR": plain(outR),
        "earLineL": fur(outL[:parts], seed=seed, **SQUIGGLE),
        "earLineR": fur(outR[:parts], seed=seed + 2, **SQUIGGLE),
        "innerL": (plain(e["inner"]) + (" " + plain(e["inner2"]) if e.get("inner2") else "")) if e["inner"] else "",
        "innerR": (plain(mirror(e["inner"])) + (" " + plain(mirror(e["inner2"])) if e.get("inner2") else "")) if e["inner"] else "",
        "floofL": " ".join(strand(*f) for f in e["floof"]),
        "floofR": " ".join(strand(*mirror_strand(f)) for f in e["floof"]),
        "earsFront": bool(e.get("front")),
        "tipL": plain(e["tip"]) if e.get("tip") else "",
        "tipR": plain(mirror(e["tip"])) if e.get("tip") else "",
        "tipLineL": fur(e["crease"], amp=0.45, wave=6.5, seed=seed + 5) if e.get("crease") else "",
        "tipLineR": fur(mirror(e["crease"]), amp=0.45, wave=6.5, seed=seed + 6) if e.get("crease") else "",
    }
    return out


def mane(cx=75, cy=110, rx=66, ry=54, spikes=26, seed=120):
    """A shaggy mane behind the head: a ring of fur tufts, longest at the cheeks."""
    rnd = random.Random(seed)
    pts = []
    n = spikes * 2
    for i in range(n):
        a = 2 * math.pi * i / n
        side = abs(math.cos(a))  # 1 at the cheeks, 0 at the top and bottom
        low = max(0.0, math.sin(a) + 0.35)  # 0 over the top of the head, more toward the cheeks and below
        spike = min(1.0, low) * (0.35 + 0.65 * side)
        r = (0.9 + 0.2 * spike) * (1.0 if i % 2 == 0 else 1 - 0.16 * spike) * (1 + rnd.uniform(-0.03, 0.03) * spike)
        pts.append((cx + rx * r * math.cos(a), cy + ry * r * math.sin(a)))
    segs = [(pts[i], pts[i], pts[(i + 1) % n], pts[(i + 1) % n]) for i in range(n)]
    return {"back": plain(segs), "backLine": fur(segs, amp=0.9, wave=3.4, seed=seed, closed=True)}


def wedge(w=47, top=62, chin_w=28, chin_y=136):
    """A slimmer, tapered face (Joshua, 6 Dec: "some have slim faces"): w = half-width at the brow."""
    L, R = 75 - w, 75 + w
    return [
        ((75, top), (75 + w * 0.55, top), (R - 2, top + 9), (R, top + 28)),
        ((R, top + 28), (R + 1, top + 44), (75 + chin_w + 10, chin_y - 16), (75 + chin_w, chin_y - 8)),
        ((75 + chin_w, chin_y - 8), (75 + chin_w * 0.5, chin_y), (75 - chin_w * 0.5, chin_y), (75 - chin_w, chin_y - 8)),
        ((75 - chin_w, chin_y - 8), (75 - chin_w - 10, chin_y - 16), (L - 1, top + 44), (L, top + 28)),
        ((L, top + 28), (L + 2, top + 9), (75 - w * 0.55, top), (75, top)),
    ]


def face(rx=57, ry=49, amp=SQUIGGLE["amp"], wave=SQUIGGLE["wave"], seed=7, cy=110, shape=None):
    seg = shape or ellipse(75, cy, rx, ry)
    return {"face": plain(seg), "faceLine": fur(seg, amp=amp, wave=wave, seed=seed, closed=True)}


# ------------------------------------------------------------------ the twelve
# vars: CSS custom properties set on the drawing (unset = the tuxedo tokens in globals.css).
#   --pc-fur face, --pc-mark light markings, --pc-dark dark markings, --pc-ear inner ear, --pc-eye iris,
#   --pc-nose, --pc-lid closed-eye lines, --pc-floof ear strands, --pc-paw paws, --pc-whisker
LIGHT_LID = "#4a3f3a"
PETS = []


def weather_fit(kind, dx, face_top):
    """Snow on this animal's own ear tips and crown; the umbrella clears its tallest point."""
    e = EARS[kind]
    outer = [tuple((x + dx, y) for x, y in seg) for seg in e["outer"]]
    pts = sample(outer)
    tx, ty = min(pts, key=lambda q: q[1])
    high = ty
    if e.get("tip"):
        high = min(high, min(q[1] for q in sample([tuple((x + dx, y) for x, y in seg) for seg in e["tip"]])))
    inward = 1 if tx < 75 else -1
    snow = [[round(tx + 1 * inward, 1), round(ty + 5, 1), 3.6], [round(tx + 6 * inward, 1), round(ty + 12, 1), 2.6]]
    snow += [[round(150 - x, 1), y, r] for x, y, r in snow]
    snow += [[66, round(face_top - 1, 1), 3], [75, round(face_top - 4, 1), 3.8], [84, round(face_top - 1, 1), 2.8]]
    return {"snow": snow, "umbrellaDy": round(min(0.0, high - 27), 1)}


def pet(pid, name, kind, breed, vars, ear_kind, marks=(), lines=(), nose=CAT_NOSE, whiskers=True, face_args=None, seed=3, back=None, eye_style="round", ear_dx=0):
    d = {"id": pid, "name": name, "kind": kind, "breed": breed, "vars": vars, "nose": nose, "whiskers": WHISKERS if whiskers else ""}
    d.update(back or {"back": "", "backLine": ""})
    d["eyeStyle"] = eye_style
    d.update(ears(ear_kind, seed, ear_dx))
    fa = face_args or {}
    shape = fa.get("shape") or ellipse(75, fa.get("cy", 110), fa.get("rx", 57), fa.get("ry", 49))
    d.update(weather_fit(ear_kind, ear_dx, min(q[1] for q in sample(shape))))
    d.update(face(**(face_args or {})))
    d["marks"] = [{"d": m, "fill": f} for m, f in marks]
    d["lines"] = [{"d": l, "stroke": s, "width": w} for l, s, w in lines]
    PETS.append(d)


pet("tuxedo", "Tuxedo", "cat", "Tuxedo cat", {}, "cat", marks=[(TUX_BLAZE, "mark"), (TUX_CHIN, "mark")])
pet("british", "British Shorthair", "cat", "British Shorthair",
    {"--pc-fur": "#8d97a8", "--pc-mark": "#a3acbb", "--pc-ear": "#c9a7ad", "--pc-eye": "#e3892b", "--pc-nose": "#6f7787", "--pc-lid": "#3d4350", "--pc-floof": "#c3cad6", "--pc-paw": "#9aa3b3", "--pc-whisker": "rgb(255 255 255 / 0.65)"},
    "small_round", marks=[(MUZZLE, "mark")], face_args={"rx": 65, "ry": 50}, seed=4)
pet("serval", "Serval", "cat", "Serval",
    {"--pc-fur": "#d8a560", "--pc-mark": "#f4e6cc", "--pc-dark": "#2a1d12", "--pc-ear": "#fbf7ef", "--pc-eye": "#d4b13a", "--pc-nose": "#b5705a", "--pc-lid": "#3a2a1a", "--pc-floof": "#ffffff", "--pc-paw": "#e2b574", "--pc-whisker": "rgb(255 255 255 / 0.8)"},
    "serval", marks=[(MUZZLE, "mark"), (SERVAL_SPOTS, "dark")], lines=[(SERVAL_STRIPES, "dark", 1.8), (SERVAL_TEARS, "dark", 2)],
    face_args={"shape": wedge(w=43, top=60, chin_w=22)}, seed=5, ear_dx=10)
pet("mainecoon", "Maine Coon", "cat", "Silver tabby Maine Coon",
    {"--pc-fur": "#8e9298", "--pc-mark": "#eef0f2", "--pc-dark": "#2c2f34", "--pc-ear": "#dcb3ae", "--pc-eye": "#7fae3a", "--pc-nose": "#b97a74", "--pc-lid": "#eef0f2", "--pc-floof": "#f3f4f6", "--pc-paw": "#e2e4e7", "--pc-whisker": "rgb(255 255 255 / 0.85)"},
    "tufted", marks=[(MUZZLE, "mark")], lines=[(TABBY_M, "dark", 2.6), (TABBY_CROWN, "dark", 2.3), (TABBY_SIDES, "dark", 2.3)],
    face_args={"shape": wedge(w=52, top=60, chin_w=34, chin_y=140)}, seed=6, back=mane(), eye_style="aura", ear_dx=4)
pet("persian", "Persian", "cat", "White Persian",
    {"--pc-fur": "#f7f4ef", "--pc-ear": "#f0b8b4", "--pc-eye": "#4f9be6", "--pc-nose": "#e9a3a0", "--pc-lid": LIGHT_LID, "--pc-floof": "#d9d2c8", "--pc-paw": "#fbf9f5", "--pc-whisker": "rgb(150 140 130 / 0.55)", "--pc-dark": "#d9d2c8"},
    "small_round", lines=[(FLUFF_SIDES, "dark", 1.5)], face_args={"rx": 62, "ry": 51, "amp": 1.9, "wave": 5.5}, seed=7)
pet("samoyed", "Samoyed", "dog", "Samoyed",
    {"--pc-fur": "#fbfaf6", "--pc-ear": "#f1d3cf", "--pc-eye": "#3b2a20", "--pc-nose": "#1d1b1c", "--pc-lid": LIGHT_LID, "--pc-floof": "#e1ddd4", "--pc-paw": "#fdfcf9", "--pc-dark": "#dcd6cb"},
    "prick_small", nose=DOG_NOSE, whiskers=False, lines=[(FLUFF_SIDES, "dark", 1.6)], face_args={"rx": 60, "ry": 50, "amp": 2.0, "wave": 5.5}, seed=8)
pet("husky", "Husky", "dog", "Siberian Husky",
    {"--pc-fur": "#464b54", "--pc-mark": "#f5f5f2", "--pc-ear": "#f3f1ee", "--pc-eye": "#86c4f0", "--pc-nose": "#1b1b1d", "--pc-lid": LIGHT_LID, "--pc-paw": "#f7f7f4", "--pc-floof": "#f3f1ee"},
    "prick", nose=DOG_NOSE, whiskers=False, marks=[(HUSKY_MASK, "mark")],
    face_args={"shape": wedge(w=50, top=61, chin_w=26)}, seed=9, ear_dx=5)
pet("golden", "Golden Retriever", "dog", "Golden Retriever",
    {"--pc-fur": "#e3ab5a", "--pc-dark": "#c98b3c", "--pc-eye": "#5e3517", "--pc-nose": "#211815", "--pc-lid": "#4a2c14", "--pc-paw": "#efc37e", "--pc-mark": "#f3d6a0", "--pc-floof": "#f3d6a0"},
    "floppy", nose=DOG_NOSE, whiskers=False, marks=[(MUZZLE, "mark")], face_args={"rx": 61, "ry": 54}, seed=10)
pet("corgi", "Corgi", "dog", "Pembroke Welsh Corgi",
    {"--pc-fur": "#da8a3e", "--pc-mark": "#fbf6ee", "--pc-ear": "#f3d6bd", "--pc-eye": "#4a2a14", "--pc-nose": "#1d1716", "--pc-lid": "#fbf6ee", "--pc-floof": "#fbf6ee", "--pc-paw": "#fbf6ee"},
    "corgi", nose=DOG_NOSE, whiskers=False, marks=[(NARROW_BLAZE, "mark"), (MUZZLE, "mark")],
    face_args={"shape": wedge(w=48, top=62, chin_w=22)}, seed=11, ear_dx=7)
pet("collie", "Border Collie", "dog", "Border Collie",
    {"--pc-fur": "#1c1c1f", "--pc-mark": "#ffffff", "--pc-dark": "#5a5a62", "--pc-ear": "#d8a3a0", "--pc-eye": "#7a4a22", "--pc-nose": "#121213", "--pc-paw": "#ffffff"},
    "semi", nose=DOG_NOSE, whiskers=False, marks=[(NARROW_BLAZE, "mark"), (MUZZLE, "mark")],
    face_args={"shape": wedge(w=49, top=61, chin_w=26)}, seed=12, ear_dx=6)
pet("lop", "Holland Lop", "rabbit", "Holland Lop rabbit",
    {"--pc-fur": "#f2e3cc", "--pc-dark": "#dcbd94", "--pc-eye": "#3a2418", "--pc-nose": "#e59a9a", "--pc-lid": "#5a4030", "--pc-paw": "#f3e1c6", "--pc-whisker": "rgb(120 90 60 / 0.5)"},
    "rabbit_lop", nose=RABBIT_NOSE, seed=13)
pet("dutch", "Dutch Rabbit", "rabbit", "Dutch rabbit",
    {"--pc-fur": "#1f1f23", "--pc-mark": "#ffffff", "--pc-dark": "#1f1f23", "--pc-ear": "#e9aeb0", "--pc-eye": "#5a3a26", "--pc-nose": "#e9a3a0", "--pc-lid": "#ffffff", "--pc-paw": "#ffffff", "--pc-whisker": "rgb(200 200 210 / 0.7)"},
    "rabbit_up", nose=RABBIT_NOSE, marks=[(DUTCH_BLAZE, "mark")], seed=14)

# the rabbit's long ears are dark; the lop's ears are a shade deeper than its face
for p in PETS:
    p["earFill"] = "dark" if p["id"] in ("dutch", "lop", "golden") else "fur"

ts = (
    "// GENERATED by scripts/gen_pets.py. Edit the script, not this file.\n"
    "// Pawket's companions (Joshua, 6 Dec): 5 cats, 5 dogs, 2 rabbits. Each brings its own ears, face,\n"
    "// markings, nose and colours; PeekingCat.tsx draws the shared eyes, lids, props and paws for all.\n\n"
    'export type PetKind = "cat" | "dog" | "rabbit";\n'
    "export type PetDrawing = {\n"
    "  id: string; name: string; kind: PetKind; breed: string; vars: Record<string, string>;\n"
    "  earL: string; earR: string; earLineL: string; earLineR: string; innerL: string; innerR: string;\n"
    '  floofL: string; floofR: string; earsFront: boolean; earFill: "fur" | "dark"; tipL: string; tipR: string; tipLineL: string; tipLineR: string; back: string; backLine: string; eyeStyle: "round" | "aura"; snow: number[][]; umbrellaDy: number;\n'
    "  face: string; faceLine: string; nose: string; whiskers: string;\n"
    '  marks: { d: string; fill: "mark" | "dark" }[];\n'
    '  lines: { d: string; stroke: "dark" | "mark" | "fur"; width: number }[];\n'
    "};\n\n"
    f"export const PET_IDS = {json.dumps([p['id'] for p in PETS])} as const;\n"
    "export type PetId = (typeof PET_IDS)[number];\n\n"
    "export const PETS: Record<PetId, PetDrawing> = "
    + json.dumps({p["id"]: p for p in PETS}, separators=(",", ":"))
    + ";\n"
)
(ROOT / "pets.ts").write_text(ts, encoding="utf-8")
print("wrote pets.ts", len(ts), "bytes")

# ------------------------------------------------------------------ PeekingCat.tsx: the shared drawing
PAW_L = ellipse(38, 12, 12.5, 8.6)
PAW_R = ellipse(112, 12, 12.5, 8.6)
consts = {
    "pawL": plain(PAW_L),
    "pawR": plain(PAW_R),
    "pawLineL": fur(PAW_L, amp=0.95, wave=3.3, seed=41, closed=True),
    "pawLineR": fur(PAW_R, amp=0.95, wave=3.3, seed=43, closed=True),
    "toesL": "M34 5 L34 9.8 M42 5 L42 9.8",
    "toesR": "M108 5 L108 9.8 M116 5 L116 9.8",
}
const_src = "\n".join(f'const {k} = "{v}";' for k, v in consts.items())

tsx = (Path(__file__).resolve().parent / "PeekingCat.template.txt").read_text(encoding="utf-8").replace("/*__CONSTS__*/", const_src)
(ROOT / "PeekingCat.tsx").write_text(tsx, encoding="utf-8")
print("wrote PeekingCat.tsx", len(tsx), "bytes")
