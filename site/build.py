#!/usr/bin/env python3
"""Génère site/data/dico.json (format compact pour le site) à partir de dictionnaire.json.

Usage : python3 site/build.py
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "dictionnaire.json")
OUT = os.path.join(ROOT, "site", "data", "dico.json")

# Codes courts des types de blocs (ordre conservé pour l'affichage).
CODES = {
    "homograph": "h", "pos": "p", "sense": "s", "definition": "d", "translation": "t",
    "example": "x", "subentry": "u", "synonyms": "y", "see_also": "c", "note": "n",
    "text": "r", "gloss": "g",
}


def main():
    with open(SRC, encoding="utf-8") as fh:
        data = json.load(fh)
    out = []
    for e in data["entries"]:
        rec = {"i": e["id"], "w": e["headword"]}
        if e.get("homograph"):
            rec["h"] = e["homograph"]
        blocks = [[CODES.get(b["type"], "r"), b["text"]] for b in e["blocks"] if b["type"] != "homograph"]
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
