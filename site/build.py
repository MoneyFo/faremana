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


# --- Listes par thème ------------------------------------------------------
# Détection automatique à partir de la première définition d'un article :
# on ne retient que les définitions qui désignent la chose (« aigle (oiseau) »,
# « variété de poisson », « aiguillette, poisson carnassier »…).
_L = r"[^\W\d_]"
_ADJ = r"(?:petite?s? |grande?s? |grose?s? |jeunes? )?"


def _classifier(words):
    w = "(?:" + "|".join(words) + ")"
    return re.compile(
        rf"\({_ADJ}{w}(?!{_L})[^)]*\)"
        rf"|^{_ADJ}{w}(?!{_L})"
        rf"|^(?:[^.;:()]{{0,60}}[,;] )?(?:une? |l'|la |le )?(?:espèce|variété|sorte|genre|famille|nom) (?:de |d'){_ADJ}{w}(?!{_L})"
        rf"|^[^.;:()]{{1,40}}, {_ADJ}{w}(?!{_L})",
        re.I,
    )


THEMES = {
    "poissons": _classifier(["poissons?", "requins?", "thons?", "carangues?", "mérous?"]),
    "oiseaux": _classifier(["oiseaux?", "passereaux?"]),
    "plantes": _classifier(["plantes?", "arbres?", "arbustes?", "arbrisseaux?", "fougères?", "lianes?",
                            "herbes?", "graminées?", "orchidées?", "palmiers?"]),
    "mer": _classifier(["coquillages?", "crabes?", "crevettes?", "mollusques?", "oursins?", "langoustes?",
                        "bénitiers?", "coraux", "corail", "holothuries?", "méduses?", "gastéropodes?"]),
    "insectes": _classifier(["insectes?", "araignées?", "fourmis?", "mouches?", "papillons?", "moustiques?",
                             "coléoptères?", "chenilles?", "scarabées?", "libellules?"]),
    "maladies": _classifier(["maladies?", "inflammations?", "fièvres?"]),
    "musique": re.compile(r"instruments? de musique", re.I),
}
PAYS = re.compile(r"^(pays|état|royaume|république|principauté)\b", re.I)


def themes_of(blocks):
    defs = [t for c, t in blocks if c in ("d", "r")]
    if not defs:
        return []
    found = [k for k, rx in THEMES.items() if rx.search(defs[0])]
    is_np = any(c == "p" and t == "n.p." for c, t in blocks)
    if is_np and any(PAYS.search(d) for d in defs[:2]):
        found.insert(0, "pays")
    return found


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
        else:
            themes = themes_of(blocks)
            if themes:
                rec["T"] = themes
        out.append(rec)
    meta = {"source": data["source"], "counts": data["counts"]}
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"meta": meta, "entries": out}, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{OUT}: {len(out)} entrées, {os.path.getsize(OUT) / 1e6:.1f} Mo")


if __name__ == "__main__":
    main()
