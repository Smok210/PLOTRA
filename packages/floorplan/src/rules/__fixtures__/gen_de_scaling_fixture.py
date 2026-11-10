"""Records outputs of the Python reference datapipeline/bkgh_data/de_scaling.py as a fixture for the TS port.

Run: datapipeline/.venv/bin/python -I <this> <project-dir> <out.json>
"""
import hashlib
import json
import sys
from pathlib import Path

proj = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(proj / "datapipeline"))
from bkgh_data import de_scaling as DS  # noqa: E402
from bkgh_data.report import programme, programme_min_area  # noqa: E402

rules = json.loads((proj / "research" / "rules.json").read_text(encoding="utf-8"))
pri_path = proj / "research" / "derived" / "priors.json"
pri_buf = pri_path.read_bytes()
pri = json.loads(pri_buf)

TYPES = ["WOHNEN", "WOHNKUECHE", "ESSEN", "KUECHE", "KOCHNISCHE", "SCHLAFEN", "ZIMMER", "DIELE", "FLUR", "BAD", "WC",
         "ABSTELL"]


def eff_min(mode):
    out = {}
    for t in TYPES:
        s = rules["roomTypes"][t]
        v = s["minArea"]
        if mode != "standard" and s.get("minAreaBF") is not None:
            v = s["minAreaBF"]
        out[t] = float(v)
    return out


# WoFlV targets per profile (see src/rules/priors.ts: min(defaultTarget + R-bonus, funding cap))
WOFLV = {
    "SN/SN/standard": {"1": 42, "2": 56, "3": 72, "4": 85, "5": 95},
    "BY/BY/standard": {"1": 40, "2": 55, "3": 72, "4": 85, "5": 95},
    "SN/free/standard": {"1": 42, "2": 56, "3": 72, "4": 85, "5": 95},
    "SN/SN/BF": {"1": 42, "2": 56, "3": 72, "4": 85, "5": 95},
    "BY/BY/R": {"1": 55, "2": 70, "3": 87, "4": 100, "5": 110},
}


def ser(res):
    return {
        "netDeM2": res.net_de_m2, "remainderM2": res.remainder_m2, "sumM2": res.sum_m2, "overshootM2": res.overshoot_m2,
        "remainderNonPositive": res.remainder_non_positive,
        "rooms": {k: {"stage": r.stage, "count": r.count, "targetM2": r.target_m2, "capM2": r.cap_m2, "weight": r.weight,
                      "minBinding": r.min_binding} for k, r in sorted(res.rooms.items())},
    }


cases = []
for prof, wt in WOFLV.items():
    mode = prof.split("/")[2]
    mins_base = eff_min(mode)
    for z in "12345":
        prog = programme(rules, int(z))
        mins = programme_min_area(rules, int(z), mins_base)
        res = DS.scale_from_priors(pri, int(z), prog, float(wt[z]), mins)
        cases.append({"profile": prof, "zi": int(z), "programme": prog, "woflvTargetM2": float(wt[z]), "minArea": mins,
                      "out": ser(res)})

# synthetic cases of datapipeline/tests/test_priors.py (independent of priors.json)
MIN = {"SCHLAFEN": 14.0, "ZIMMER": 10.0, "WOHNEN": 14.0, "KUECHE": 6.0, "DIELE": 3.0, "FLUR": 0.0, "BAD": 3.8,
       "WC": 2.0, "ABSTELL": 1.0}
PROG3 = {"SCHLAFEN": 1, "ZIMMER": 1, "WOHNEN": 1, "KUECHE": 1, "DIELE": 1, "BAD": 1, "ABSTELL": 1}
P50 = {"SCHLAFEN": 15.0, "ZIMMER": 12.0}
P90 = {"SCHLAFEN": 18.0, "ZIMMER": 15.0}
SH = {"WOHNEN": 0.30, "KUECHE": 0.10, "DIELE": 0.10, "BAD": 0.06, "ABSTELL": 0.04}
synth = []
for name, args in [
    ("hand", (3, DS.net_de(72.0, 8.0), PROG3, P50, SH, MIN, P90)),
    ("small", (3, 60.0, PROG3, P50, SH, MIN)),
    ("minBinds", (3, 70.0, PROG3, {"SCHLAFEN": 12.0, "ZIMMER": 9.0}, SH, MIN)),
    ("noAbstell", (3, 70.0, {k: v for k, v in PROG3.items() if k != "ABSTELL"}, P50, SH, MIN)),
    ("tight", (3, 40.0, PROG3, P50, SH, MIN)),
    ("negative", (3, 25.0, PROG3, P50, SH, MIN)),
    ("twoRooms", (4, 85.0, dict(PROG3, ZIMMER=2, BAD=2), P50, SH, MIN)),
]:
    zi, net, prog, p50, sh, mn = args[:6]
    p90 = args[6] if len(args) > 6 else {}
    synth.append({"name": name, "zi": zi, "netDeM2": net, "programme": prog, "areaP50": p50, "areaP90": p90,
                  "remainderShareP50": sh, "minArea": mn, "out": ser(DS.scale_two_step(*args))})

out = {
    "schema": "bkgh-de-scaling-fixture/1",
    "generatedBy": "datapipeline/bkgh_data/de_scaling.py (scale_from_priors, scale_two_step) via "
                   "datapipeline/.venv/bin/python -I; programme/minima wie bkgh_data/report.py",
    "note_de": "Referenzwerte der Python-Fassung für den Kreuztest der TS-Fassung (src/core/deScaling.ts). Bei neuem "
               "priors.json neu erzeugen (priorsSha256 vergleicht der Test).",
    "priorsSha256": hashlib.sha256(pri_buf).hexdigest(),
    "rulesVersion": rules["meta"]["version"],
    "cases": cases,
    "synthetic": synth,
}
Path(sys.argv[2]).write_text(json.dumps(out, indent=1, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"{len(cases)} cases, {len(synth)} synthetic")
