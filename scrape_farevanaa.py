#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Réextraction du dictionnaire en ligne de l'Académie tahitienne - Fare Vāna'a.

Le site expose un formulaire POST sur /fra/dictionnaire (formulaire F_dico).
La recherche `entree=.+` avec `perimetre=FRA` renvoie l'index français complet
(non plafonné), avec :
  - des articles complets (span.corps) ;
  - des sous-entrées courtes (gloss + lien vers l'article parent).

Les articles parents absents sont récupérés via le champ caché `sousentree`
(identifiant de l'article), puis fusionnés.

Usage :
    python3 scrape_farevanaa.py
    python3 scrape_farevanaa.py --out dictionnaire.json --raw

Dépend de `curl` (macOS/Linux). Aucune dépendance Python externe.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import subprocess
import sys
import time
import unicodedata
import urllib.parse

BASE = "https://www.farevanaa.pf"
DICO_URL = BASE + "/fra/dictionnaire"
UA = "Mozilla/5.0 (compatible; FareVanaaExtractor/1.0)"


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

def post_dictionary(fields: dict, timeout: int = 180) -> str:
    """POST vers le formulaire du dictionnaire et renvoie le HTML."""
    payload = urllib.parse.urlencode(fields)
    cmd = [
        "curl", "-sL", "--max-time", str(timeout), "-A", UA,
        "-X", "POST", DICO_URL, "--data-binary", payload,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"curl a échoué ({proc.returncode}): {proc.stderr[:300]}")
    return proc.stdout


def get_url(url: str, timeout: int = 60) -> str:
    cmd = ["curl", "-sL", "--max-time", str(timeout), "-A", UA, url]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"curl a échoué ({proc.returncode}): {proc.stderr[:300]}")
    return proc.stdout


# ---------------------------------------------------------------------------
# Nettoyage / parsing
# ---------------------------------------------------------------------------

def clean_inline(value: str) -> str:
    value = re.sub(r"<br\s*/?>", " ", value, flags=re.I)
    value = re.sub(r"</?(p|div|li|tr)>", " ", value, flags=re.I)
    value = re.sub(r"<[^>]+>", "", value)
    value = html.unescape(value).replace("\xa0", " ")
    return re.sub(r"\s+", " ", value).strip()


def clean_block(value: str) -> str:
    value = re.sub(r"<br\s*/?>", "\n", value, flags=re.I)
    value = re.sub(r"</?(p|div|li|tr)>", "\n", value, flags=re.I)
    value = re.sub(r"<[^>]+>", "", value)
    value = html.unescape(value).replace("\xa0", " ")
    lines = []
    for line in value.splitlines():
        line = re.sub(r"[ \t]+", " ", line).strip()
        if line:
            lines.append(line)
    return "\n".join(lines).strip()


def strip_marks(value: str) -> str:
    return re.sub(r"</?mark[^>]*>", "", value, flags=re.I)


def classify_block(cls: str, attrs: str, text: str) -> str:
    style = (attrs or "").replace(" ", "").lower()
    if cls == "hm":
        return "homograph"
    if cls == "sn":
        return "sense"
    if "color:#ff8c00" in style:
        return "pos"
    if "color:#04408c" in style:
        return "definition"
    if "text-transform:uppercase" in style:
        return "subentry"
    if "font-weight:bold" in style and "font-style:italic" in style:
        return "example"
    if "font-size:80%" in style or "font-size:60%" in style:
        return "note"
    if text.startswith("- Syn"):
        return "synonyms"
    if text.startswith("- Cf"):
        return "see_also"
    if text.startswith(("‘", "“", '"')):
        return "translation"
    if text.startswith("(") and text.endswith(")"):
        return "note"
    return "text"


def parse_blocks(corps_html: str) -> list[dict]:
    blocks = []
    for match in re.finditer(
        r'<div class="(hm|sn|phrase)"([^>]*)>([\s\S]*?)</div>',
        corps_html,
        flags=re.I,
    ):
        cls = match.group(1).lower()
        attrs = match.group(2) or ""
        text = clean_block(match.group(3))
        if not text:
            continue
        blocks.append({
            "type": classify_block(cls, attrs, text),
            "text": text,
            "style": attrs.strip(),
        })
    return blocks


def parse_page(raw: str) -> list[dict]:
    """Parse une page de résultats et renvoie les entrées (articles + sous-entrées)."""
    raw = strip_marks(raw)
    matches = list(re.finditer(r'<div class="entree">(.*?)</div>', raw, flags=re.I | re.S))
    entries = []

    for index, match in enumerate(matches):
        headword = clean_inline(match.group(1))
        if not headword:
            continue  # ligne éditoriale vide

        body = raw[match.end(): matches[index + 1].start() if index + 1 < len(matches) else len(raw)]
        if index + 1 == len(matches):
            body = body.split('<div id="footer"')[0]

        corps_match = re.search(r'<span class="corps">([\s\S]*?)</span>', body, flags=re.I)
        audio_ids = re.findall(r"audio(\d+)", body)
        audio_srcs = [html.unescape(x) for x in re.findall(r'<audio[^>]+src="([^"]+)"', body, flags=re.I)]
        image_ids = re.findall(r'id="image(\d+)"', body)
        etymology = [
            {"label": clean_inline(label), "url": url}
            for url, label in re.findall(
                r'<a[^>]+class="tf_ety"[^>]+href="([^"]+)"[^>]*>(.*?)</a>',
                body,
                flags=re.I | re.S,
            )
        ]
        concordances = [
            {"url": html.unescape(url), "label": clean_inline(label)}
            for url, label in re.findall(
                r'href="([^"]*occurrences\.php[^"]*)"[^>]*>(.*?)</a>',
                body,
                flags=re.I | re.S,
            )
        ]

        entry = {
            "headword": headword,
            "homograph": None,
            "part_of_speech": [],
            "definitions": [],
            "examples": [],
            "synonyms": [],
            "see_also": [],
            "notes": [],
            "subentries": [],
            "blocks": [],
            "text": "",
            "is_full": bool(corps_match),
            "parent": None,
            "gloss": None,
            "audio": [{"id": i, "src": s} for i, s in zip(audio_ids, audio_srcs)],
            "images": image_ids,
            "etymology": etymology,
            "concordances": concordances,
        }

        # Sous-entrée : gloss court + lien vers l'article parent.
        if not corps_match:
            parent_match = re.search(
                r'<a class="voirarticle"[^>]*onclick="[^"]*sousentree\'\)\.value=(\d+)[^"]*"[^>]*>(.*?)</a>',
                body,
                flags=re.I | re.S,
            )
            if parent_match:
                entry["parent"] = {
                    "id": parent_match.group(1),
                    "headword": clean_inline(parent_match.group(2)),
                }
            gloss_html = body.split('<a class="voirarticle"')[0]
            entry["gloss"] = clean_block(gloss_html)
            entry["text"] = entry["gloss"]
            entry["blocks"] = [{"type": "gloss", "text": entry["gloss"]}]
            entries.append(entry)
            continue

        # Article complet.
        corps = corps_match.group(1)
        blocks = parse_blocks(corps)
        entry["blocks"] = blocks
        entry["homograph"] = next((b["text"] for b in blocks if b["type"] == "homograph"), None)
        entry["part_of_speech"] = [b["text"] for b in blocks if b["type"] == "pos"]
        entry["definitions"] = [b["text"] for b in blocks if b["type"] == "definition"]
        entry["synonyms"] = [b["text"] for b in blocks if b["type"] == "synonyms"]
        entry["see_also"] = [b["text"] for b in blocks if b["type"] == "see_also"]
        entry["notes"] = [b["text"] for b in blocks if b["type"] == "note"]

        for pos, block in enumerate(blocks):
            if block["type"] == "example":
                french = None
                if pos + 1 < len(blocks) and blocks[pos + 1]["type"] in ("translation", "text"):
                    candidate = blocks[pos + 1]["text"]
                    if candidate.startswith(("‘", "“")):
                        french = candidate
                entry["examples"].append({"tahitian": block["text"], "french": french})
            elif block["type"] == "subentry":
                translation = None
                if pos + 1 < len(blocks) and blocks[pos + 1]["type"] in ("translation", "text"):
                    translation = blocks[pos + 1]["text"]
                entry["subentries"].append({"headword": block["text"], "translation": translation})

        entry["text"] = clean_block(corps)
        entries.append(entry)

    return entries


# ---------------------------------------------------------------------------
# Récupération des articles parents
# ---------------------------------------------------------------------------

def fetch_missing_parents(entries: list[dict], delay: float = 0.25, verbose: bool = True) -> int:
    """Récupère les articles parents absents et les ajoute à `entries`."""
    full_headwords = {e["headword"] for e in entries if e["is_full"]}
    missing = []
    for entry in entries:
        if (
            not entry["is_full"]
            and entry["parent"]
            and entry["parent"]["headword"] not in full_headwords
        ):
            missing.append(entry["parent"]["id"])
    parent_ids = sorted(set(missing))
    if verbose:
        print(f"Articles parents manquants : {len(parent_ids)}", file=sys.stderr)

    added = 0
    for number, parent_id in enumerate(parent_ids, 1):
        raw = post_dictionary({
            "entree": "x",
            "orthographe": "",
            "sousentree": parent_id,
            "perimetre": "TAH",
            "mode": "EXACT",
            "accents": "SANS",
        })
        for record in parse_page(raw):
            if not record["is_full"]:
                continue
            if any(
                e["is_full"]
                and e["headword"] == record["headword"]
                and e["text"] == record["text"]
                for e in entries
            ):
                continue
            entries.append(record)
            added += 1
        if verbose and number % 25 == 0:
            print(f"  {number}/{len(parent_ids)} parents traités, {added} ajoutés", file=sys.stderr)
        time.sleep(delay)
    return added


# ---------------------------------------------------------------------------
# Pages du site
# ---------------------------------------------------------------------------

def fetch_site_pages() -> dict:
    pages = {}
    for slug in [
        "accueil", "presentation", "dictionnaire", "membres", "missions",
        "informations", "publications", "contributions", "liens", "contact", "arbre",
    ]:
        try:
            raw = get_url(f"{BASE}/fra/{slug}")
        except Exception as exc:  # pragma: no cover
            pages[slug] = {"url": f"{BASE}/fra/{slug}", "error": str(exc)}
            continue
        text = re.sub(r"<script[\s\S]*?</script>", " ", raw, flags=re.I)
        text = re.sub(r"<style[\s\S]*?</style>", " ", text, flags=re.I)
        text = re.sub(r"<[^>]+>", "\n", text)
        text = html.unescape(text)
        lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
        lines = [line for line in lines if line]
        pages[slug] = {"url": f"{BASE}/fra/{slug}", "content": lines}
        time.sleep(0.2)
    return pages


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="Réextrait le dictionnaire Fare Vāna'a.")
    parser.add_argument("--out", default="dictionnaire_reextrait.json", help="fichier JSON de sortie")
    parser.add_argument("--raw", action="store_true", help="conserve le HTML brut de l'index")
    parser.add_argument("--pages", action="store_true", help="ajoute aussi les pages du site")
    parser.add_argument("--delay", type=float, default=0.25, help="pause entre les requêtes parents")
    args = parser.parse_args()

    print("Téléchargement de l'index du dictionnaire...", file=sys.stderr)
    raw = post_dictionary({
        "entree": ".+",
        "orthographe": "",
        "sousentree": "",
        "perimetre": "FRA",
        "mode": "CONTENANTMOT",
        "accents": "SANS",
    })
    if args.raw:
        with open("dictionnaire_index.html", "w", encoding="utf-8") as handle:
            handle.write(raw)

    print("Parsing des entrées...", file=sys.stderr)
    entries = parse_page(raw)
    print(f"  {len(entries)} entrées lues", file=sys.stderr)

    added = fetch_missing_parents(entries, delay=args.delay)
    print(f"  {added} articles parents ajoutés", file=sys.stderr)

    # Tri alphabétique (accents ignorés) et identifiants stables.
    def sort_key(entry: dict):
        normalized = unicodedata.normalize("NFKD", entry["headword"])
        normalized = "".join(c for c in normalized if not unicodedata.combining(c)).casefold()
        normalized = normalized.replace("’", "'").replace("‘", "'")
        return normalized, entry["headword"], entry.get("homograph") or ""

    entries.sort(key=sort_key)
    for index, entry in enumerate(entries, 1):
        entry["id"] = index
        entry["entry_type"] = "article" if entry["is_full"] else "subentry"
        if not entry["is_full"]:
            entry["parent_resolved"] = True

    result = {
        "schema_version": 1,
        "source": {
            "site": "Académie tahitienne - Fare Vāna'a",
            "url": DICO_URL,
            "form": {
                "action": "dictionnaire",
                "method": "POST",
                "fields": {
                    "entree": ".+",
                    "perimetre": "FRA",
                    "mode": "CONTENANTMOT",
                    "accents": "SANS",
                },
            },
            "extracted_at": time.strftime("%Y-%m-%d"),
        },
        "counts": {
            "entries": len(entries),
            "articles": sum(1 for e in entries if e["is_full"]),
            "subentries": sum(1 for e in entries if not e["is_full"]),
            "unique_headwords": len({e["headword"] for e in entries}),
        },
        "entries": entries,
    }
    if args.pages:
        print("Téléchargement des pages du site...", file=sys.stderr)
        result["site_pages"] = fetch_site_pages()

    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=1)
    print(f"Écrit : {args.out} ({os.path.getsize(args.out)} octets)", file=sys.stderr)


if __name__ == "__main__":
    main()
