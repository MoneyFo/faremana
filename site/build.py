#!/usr/bin/env python3
"""Génère site/data/dico.json (format compact pour le site) à partir de dictionnaire.json.

Usage : python3 site/build.py
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "dictionnaire.json")
OUT = os.path.join(ROOT, "site", "data", "dico.json")

# Codes courts des types de blocs (ordre conservé pour l'affichage).
CODES = {
    "homograph": "h", "pos": "p", "sense": "s", "definition": "d", "translation": "t",
    "example": "x", "subentry": "u", "synonyms": "y", "see_also": "c", "note": "n",
    "text": "r", "gloss": "g",
}


# Note de travail laissée dans la source (« Ligne à supprimer si non utile »).
EDITORIAL = re.compile(r"\(+Ligne à supprimer si non utile\)+\.?")


def main():
    with open(SRC, encoding="utf-8") as fh:
        data = json.load(fh)
    out = []
    seen = set()
    for e in data["entries"]:
        # Entrées en double (même mot, même homographe, même texte) : on garde la première.
        key = (e["headword"], e.get("homograph"), e["text"])
        if key in seen:
            continue
        seen.add(key)
        rec = {"i": e["id"], "w": e["headword"]}
        if e.get("homograph"):
            rec["h"] = e["homograph"]
        blocks = []
        for b in e["blocks"]:
            if b["type"] == "homograph":
                continue
            text = EDITORIAL.sub("", b["text"]).strip()
            if not text or text in ("- Syn.", "- Cf."):
                continue
            blocks.append([CODES.get(b["type"], "r"), text])
        if blocks:
            rec["b"] = blocks
        if e.get("audio"):
            rec["a"] = sorted({a["src"] for a in e["audio"]})
        if e.get("parent"):
            rec["P"] = e["parent"]["headword"]
        out.append(rec)
    meta = {"source": data["source"], "counts": data["counts"]}
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"meta": meta, "entries": out}, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{OUT}: {len(out)} entrées, {os.path.getsize(OUT) / 1e6:.1f} Mo")


if __name__ == "__main__":
    main()
