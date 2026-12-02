# Fare Vāna'a — données extraites

Source : https://www.farevanaa.pf/fra/dictionnaire (formulaire `F_dico`, POST).
Date d'extraction : 2026-12-01.

## Fichiers

- `dictionnaire.json` — dataset complet structuré (articles + sous-entrées, blocs de contenu, médias, étymologies, concordances).
- `dictionnaire_compact.json` — version allégée pour import (mêmes entrées, sans les blocs HTML détaillés ni les médias).
- `site_pages.json` — contenu des pages du site (accueil, présentation, membres, missions, informations, publications, contributions, liens, contact, arbre, dictionnaire).
- `scrape_farevanaa.py` — script de réextraction.

## Chiffres

- Entrées : 28179
- Articles complets : 17313
- Sous-entrées (gloss + lien vers l'article parent) : 10866
- Mots-vedettes uniques : 25709
- Définitions : 25614
- Exemples : 9483
- Sous-entrées incluses dans les articles : 11348

## Schéma d'une entrée

```json
{
  "id": 1,
  "headword": "fare",
  "entry_type": "article",
  "homograph": null,
  "part_of_speech": ["n.c."],
  "definitions": ["maison, case, domicile, demeure, bâtiment, construction."],
  "examples": [{"tahitian": "...", "french": "..."}],
  "synonyms": ["- Syn. ..."],
  "see_also": ["- Cf. ..."],
  "notes": ["(Davies)"],
  "subentries": [{"headword": "fare ahira'a", "translation": "‘nichoir...’"}],
  "text": "...",
  "is_full": true,
  "parent": null,
  "blocks": [{"type": "definition", "text": "...", "style": "..."}],
  "audio": [], "images": [], "etymology": [], "concordances": []
}
```

Pour une sous-entrée, `is_full` vaut `false`, `definitions` est vide, `gloss` contient la traduction courte et `parent` contient `{"id": "...", "headword": "..."}`.

## Remarques

- Le site plafonne certaines sections de résultats à 200 lignes. Le dataset a été constitué à partir de l'index français (non plafonné) et des articles parents récupérés par identifiant ; la couverture est donc très large, mais pas garantie à 100 %.

## Site de consultation (`site/`)

Interface web statique (HTML/CSS/JS, sans dépendance) pour consulter le dictionnaire :

- recherche tahitien → français (macrons et ʻeta facultatifs), avec des touches ʻ ā ē ī ō ū ;
- recherche français → tahitien dans les définitions, et recherche dans les phrases d'exemple ;
- filtres par nature grammaticale (n.c., v.t., adj.…, expressions) et « avec audio » ;
- parcours par lettre, listes par thème (pays, poissons, oiseaux, plantes…), mot au hasard ;
- favoris enregistrés dans le navigateur (`localStorage`) ;
- renvois Syn./Cf. cliquables, prononciations audio.

Les thèmes sont détectés automatiquement par `site/build.py` à partir de la première définition
de chaque article (règles `THEMES` et `PAYS`) : ils peuvent être incomplets.
Après une modification de `style.css` ou `app.js`, incrémenter `?v=` dans `index.html` pour
éviter que les navigateurs gardent l'ancienne version en cache.

```bash
python3 site/build.py                      # régénère site/data/dico.json depuis dictionnaire.json
cd site && python3 -m http.server 8765     # puis ouvrir http://localhost:8765
```

Le site doit être servi en HTTP (pas en `file://`) car il charge `data/dico.json` (6,6 Mo, ~1,8 Mo compressé).
