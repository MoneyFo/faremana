"use strict";

const $ = (id) => document.getElementById(id);
// Alphabet tahitien + k (emprunts) ; « # » regroupe les autres initiales (b, c, q…).
const LETTERS = ["'", "a", "e", "f", "h", "i", "k", "m", "n", "o", "p", "r", "t", "u", "v", "#"];
const PAGE = 100;
const THEMES = {
  pays: "Pays",
  poissons: "Poissons",
  oiseaux: "Oiseaux",
  plantes: "Plantes et arbres",
  mer: "Coquillages et animaux marins",
  insectes: "Insectes et petites bêtes",
  maladies: "Maladies",
  musique: "Instruments de musique",
};
const FAV_KEY = "dico-favoris";

let ENTRIES = [];         // entrées brutes
let byId = new Map();     // id -> entrée
let byNorm = new Map();   // forme normalisée -> [entrées]
let current = { base: [], list: [], shown: 0, query: "", mode: "tah", activeId: null, label: "" };

// --- Normalisation -------------------------------------------------------
// Même longueur que le texte d'origine (NFC) : sert aussi à retrouver la position d'un surlignage.
function normRaw(s) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[’‘ʻ`´]/g, "'").toLowerCase();
}
const norm = (s) => normRaw(s).trim();
const loose = (s) => s.replace(/'/g, "");
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Texte échappé, avec la première occurrence de q (accents ignorés) surlignée.
function hl(text, q) {
  if (!q) return esc(text);
  const k = normRaw(text).indexOf(norm(q));
  if (k < 0) return esc(text);
  const len = norm(q).length;
  return esc(text.slice(0, k)) + "<mark>" + esc(text.slice(k, k + len)) + "</mark>" + esc(text.slice(k + len));
}

// --- Chargement ----------------------------------------------------------
async function load() {
  const res = await fetch("data/dico.json");
  const data = await res.json();
  ENTRIES = data.entries;
  for (const e of ENTRIES) {
    e.n = norm(e.w);
    e.l = loose(e.n);
    e.full = !e.P;
    e.pos = new Set((e.b || []).filter((b) => b[0] === "p").map((b) => b[1]));
    byId.set(e.i, e);
    if (!byNorm.has(e.n)) byNorm.set(e.n, []);
    byNorm.get(e.n).push(e);
  }
  $("counts").textContent = `${ENTRIES.length.toLocaleString("fr")} entrées · extraction du ${data.meta.source.extracted_at}.`;
  $("loading").remove();
  updateFavLink();
  route();
}

// Texte français d'une entrée (définitions, traductions, gloses), calculé à la demande.
function frText(e) {
  if (e.f === undefined) {
    e.f = norm((e.b || []).filter((b) => "dtgr".includes(b[0])).map((b) => b[1]).join(" ¦ "));
  }
  return e.f;
}

// Exemples d'une entrée : [[tahitien, traduction|null]], calculés à la demande.
function examples(e) {
  if (e.x === undefined) {
    e.x = [];
    const b = e.b || [];
    for (let k = 0; k < b.length; k++) {
      if (b[k][0] !== "x") continue;
      const next = b[k + 1];
      const fr = next && (next[0] === "t" || next[0] === "r") && /^[‘“]/.test(next[1]) ? next[1] : null;
      e.x.push([b[k][1], fr]);
    }
  }
  return e.x;
}

function shortGloss(e) {
  const b = (e.b || []).find((b) => b[0] === "d" || b[0] === "g" || b[0] === "t" || b[0] === "r");
  return b ? b[1].replace(/^[‘“]|[’”]$/g, "") : "";
}

// --- Recherche -----------------------------------------------------------
function searchTah(q) {
  const n = norm(q), l = loose(n);
  if (!n) return [];
  const out = [];
  for (const e of ENTRIES) {
    let r = -1;
    if (e.n === n) r = 0;
    else if (e.l === l) r = 1;
    else if (e.n.startsWith(n)) r = 2;
    else if (e.l.startsWith(l)) r = 3;
    else if (l.length > 1 && e.l.includes(l)) r = 4;
    if (r >= 0) out.push([r, e]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1].l.length - b[1].l.length || b[1].full - a[1].full || a[1].i - b[1].i);
  return out.map((x) => x[1]);
}

function searchFra(q) {
  const n = norm(q);
  if (n.length < 2) return [];
  const word = new RegExp("(^|[^a-z0-9])" + reEsc(n) + "($|[^a-z0-9])");
  const out = [];
  for (const e of ENTRIES) {
    const t = frText(e);
    const pos = t.indexOf(n);
    if (pos < 0) continue;
    // terme = un des sens listés > mot entier > partie de mot ; articles avant expressions ; puis texte court
    let r = 2;
    if (word.test(t)) {
      const segs = t.split(/[,;.¦:‘’“”()]/).map((s) => s.trim());
      r = segs.includes(n) ? 0 : 1;
    }
    out.push([r * 2 + (e.full ? 0 : 1), t.length + pos * 2, e]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return out.map((x) => x[2]);
}

// Recherche dans les phrases d'exemple (tahitien et traduction française).
function searchEx(q) {
  const n = norm(q), l = loose(n);
  if (n.length < 2) return [];
  const word = new RegExp("(^|[^a-z0-9'])" + reEsc(n) + "($|[^a-z0-9'])");
  const out = [];
  for (const e of ENTRIES) {
    if (!e.b || !e.b.some((b) => b[0] === "x")) continue;
    let best = null;
    for (const [ta, fr] of examples(e)) {
      const nta = norm(ta), nfr = fr ? norm(fr) : "";
      let r = -1;
      if (word.test(nta)) r = 0;
      else if (nta.includes(n) || loose(nta).includes(l)) r = 1;
      else if (word.test(nfr)) r = 2;
      else if (nfr.includes(n)) r = 3;
      if (r >= 0 && (!best || r < best[0])) best = [r, ta, fr];
    }
    if (best) {
      e.snip = best[0] < 2 ? best[1] : best[2];
      out.push([best[0], e]);
    }
  }
  out.sort((a, b) => a[0] - b[0] || a[1].l.length - b[1].l.length);
  return out.map((x) => x[1]);
}

function browseLetter(letter) {
  if (letter === "'") return ENTRIES.filter((e) => e.n.startsWith("'"));
  const initial = (e) => e.n.replace(/^'+/, "").charAt(0);
  if (letter === "#") return ENTRIES.filter((e) => !LETTERS.includes(initial(e)));
  return ENTRIES.filter((e) => initial(e) === letter);
}

function letterLabel(l) {
  return l === "'" ? "ʻeta (')" : l === "#" ? "autres initiales" : l.toUpperCase();
}

// --- Favoris -------------------------------------------------------------
// Stockés par mot (et non seulement par identifiant) pour survivre à une réextraction.
function getFavs() {
  try { return JSON.parse(localStorage.getItem(FAV_KEY)) || []; } catch { return []; }
}
function saveFavs(f) { localStorage.setItem(FAV_KEY, JSON.stringify(f)); updateFavLink(); }
function favEntry(f) {
  const e = byId.get(f.i);
  if (e && e.w === f.w && (e.h || null) === (f.h || null)) return e;
  return (byNorm.get(norm(f.w)) || []).find((x) => (x.h || null) === (f.h || null)) || null;
}
function isFav(e) { return getFavs().some((f) => favEntry(f) === e); }
function toggleFav(e) {
  const favs = getFavs();
  const k = favs.findIndex((f) => favEntry(f) === e);
  if (k >= 0) favs.splice(k, 1); else favs.push({ i: e.i, w: e.w, h: e.h || null });
  saveFavs(favs);
}
function updateFavLink() {
  const a = $("favLink");
  if (a) a.textContent = `★ Favoris (${getFavs().length})`;
}

// --- Liste de résultats et filtres --------------------------------------
function passesFilters(e) {
  const pos = $("fPos").value;
  if ($("fAudio").checked && !e.a) return false;
  if (pos === "expr") return !e.full;
  if (pos && !e.pos.has(pos)) return false;
  return true;
}

function showList(list, label) {
  current.base = list;
  current.label = label;
  applyFilters();
}

function applyFilters() {
  const filtered = $("fPos").value || $("fAudio").checked;
  current.list = filtered ? current.base.filter(passesFilters) : current.base;
  current.shown = 0;
  $("results").innerHTML = "";
  let head = current.label;
  if (filtered && current.base.length) head += ` — ${current.list.length.toLocaleString("fr")} après filtre`;
  $("resultsHead").textContent = head;
  appendResults();
}

function appendResults() {
  const { list } = current;
  const slice = list.slice(current.shown, current.shown + PAGE);
  const q = current.query;
  const html = slice.map((e) => {
    let g = esc(shortGloss(e));
    if (current.mode === "fra" && q) {
      const src = (e.b || []).filter((b) => "dtgr".includes(b[0])).map((b) => b[1]).join(" · ");
      const k = norm(src).indexOf(norm(q));
      if (k >= 0) {
        const start = Math.max(0, k - 30);
        g = (start ? "…" : "") + hl(src.slice(start, k + q.length + 60), q);
      }
    } else if (current.mode === "ex" && q && e.snip) {
      const k = norm(e.snip).indexOf(norm(q));
      const start = Math.max(0, k - 30);
      g = (start ? "…" : "") + hl(e.snip.slice(start), q);
    }
    if (e.P) g = `<span class="from">expr. de ${esc(e.P)} ·</span> ${g}`;
    const on = e.i === current.activeId ? " class=\"on\"" : "";
    const sup = e.h ? `<sup>${esc(e.h)}</sup>` : "";
    return `<li><a href="#/mot/${e.i}"${on} data-id="${e.i}"><span class="w">${esc(e.w)}${sup}</span><span class="g">${g}</span></a></li>`;
  }).join("");
  $("results").insertAdjacentHTML("beforeend", html);
  current.shown += slice.length;
  $("more").hidden = current.shown >= list.length;
}

function markActive(id) {
  current.activeId = id;
  for (const a of document.querySelectorAll(".list a")) a.classList.toggle("on", +a.dataset.id === id);
}

function setNavActive(key) {
  for (const a of document.querySelectorAll(".letters a")) a.classList.toggle("on", a.dataset.nav === key);
}

// --- Article -------------------------------------------------------------
function linkWord(w) {
  const clean = w.replace(/[.;]+$/, "").trim();
  const hits = byNorm.get(norm(clean));
  if (!hits) return esc(w);
  const target = hits.find((h) => h.full) || hits[0];
  return `<a href="#/mot/${target.i}">${esc(w)}</a>`;
}

function renderRef(text) {
  const m = text.match(/^-\s*(Syn\.|Cf\.|Ant\.|Var\.)\s*(.*)$/);
  if (!m) return `<p class="ref">${esc(text)}</p>`;
  const label = m[1] === "Syn." ? "Synonymes" : m[1] === "Cf." ? "Voir aussi" : m[1];
  const items = m[2].split(/,\s*/).map(linkWord).join(", ");
  return `<p class="ref"><b>${label}</b>${items}</p>`;
}

function renderBlocks(blocks) {
  const q = current.mode === "ex" ? current.query : "";
  let html = "";
  let subs = "";
  const flushSubs = () => { if (subs) { html += `<div class="subs">${subs}</div>`; subs = ""; } };
  for (let k = 0; k < blocks.length; k++) {
    const [t, v] = blocks[k];
    const next = blocks[k + 1];
    const nextTr = next && (next[0] === "t" || next[0] === "r") && /^[‘“]/.test(next[1]) ? next[1] : null;
    if (t !== "u") flushSubs();
    switch (t) {
      case "p": html += `<div class="pos">${esc(v)}</div>`; break;
      case "s": html += `<span class="sense">${esc(v)}</span>`; break;
      case "d": html += `<p class="def">${esc(v)}</p>`; break;
      case "x":
        html += `<div class="ex"><div class="ta">${hl(v, q)}</div>${nextTr ? `<div class="fr">${hl(nextTr, q)}</div>` : ""}</div>`;
        if (nextTr) k++;
        break;
      case "u": {
        const hits = byNorm.get(norm(v));
        const own = hits && hits.find((h) => !h.full);
        const name = own ? `<a class="sw" href="#/mot/${own.i}">${esc(v)}</a>` : `<span class="sw">${esc(v)}</span>`;
        subs += `<div class="sub-e">${name}${nextTr ? ` <span class="st">${esc(nextTr)}</span>` : ""}</div>`;
        if (nextTr) k++;
        break;
      }
      case "y": case "c": html += renderRef(v); break;
      case "n": html += `<p class="note">${esc(v)}</p>`; break;
      case "g": html += `<p class="gloss">${esc(v)}</p>`; break;
      case "t": html += `<p class="txt fr">${esc(v)}</p>`; break;
      default: html += `<p class="txt">${esc(v)}</p>`;
    }
  }
  flushSubs();
  return html;
}

function favButton(e) {
  const on = isFav(e);
  return `<button class="fav${on ? " on" : ""}" data-id="${e.i}" aria-pressed="${on}">${on ? "★ Dans les favoris" : "☆ Ajouter aux favoris"}</button>`;
}

function showEntry(id) {
  const e = byId.get(id);
  const box = $("entry");
  if (!e) { box.innerHTML = `<p class="empty">Entrée introuvable.</p>`; return; }
  const homs = (byNorm.get(e.n) || []).filter((h) => h !== e);
  let html = `<h1>${esc(e.w)}${e.h ? `<sup>${esc(e.h)}</sup>` : ""}`;
  if (e.a) html += e.a.map((src, k) => `<button class="audio" data-src="${esc(src)}">▶ Écouter${e.a.length > 1 ? " " + (k + 1) : ""}</button>`).join("");
  html += favButton(e) + `</h1>`;
  if (e.T) html += `<div class="tags">${e.T.map((t) => `<a href="#/theme/${t}">${esc(THEMES[t] || t)}</a>`).join("")}</div>`;
  if (homs.length) {
    html += `<div class="homs">Autres entrées : ${homs.map((h) => `<a href="#/mot/${h.i}">${esc(h.w)}${h.h ? `<sup>${esc(h.h)}</sup>` : ""}${h.full ? "" : " (expression)"}</a>`).join("")}</div>`;
  }
  html += renderBlocks(e.b || []);
  if (e.P) {
    const hits = byNorm.get(norm(e.P)) || [];
    const p = hits.find((h) => h.full) || hits[0];
    html += `<div class="parent">Expression de l'article ${p ? `<a href="#/mot/${p.i}"><b>${esc(e.P)}</b></a>` : `<b>${esc(e.P)}</b>`}.</div>`;
  }
  box.innerHTML = html;
  document.title = `${e.w} – Dictionnaire tahitien`;
  markActive(id);
  const mark = box.querySelector(".ex mark");
  if (mark) mark.closest(".ex").scrollIntoView({ block: "center" });
  else if (window.matchMedia("(max-width: 760px)").matches) box.scrollIntoView({ behavior: "smooth" });
  else window.scrollTo(0, 0);
}

function themeChips() {
  const counts = {};
  for (const e of ENTRIES) for (const t of e.T || []) counts[t] = (counts[t] || 0) + 1;
  return `<div class="chips">${Object.entries(THEMES).map(([k, label]) =>
    `<a href="#/theme/${k}">${esc(label)} <span>${counts[k] || 0}</span></a>`).join("")}</div>`;
}

function showHome() {
  document.title = "Dictionnaire tahitien – français";
  const pick = () => ENTRIES[Math.floor(Math.random() * ENTRIES.length)];
  let r = pick();
  while (!r.full || !(r.b || []).some((b) => b[0] === "d")) r = pick();
  $("entry").innerHTML = `<div class="home">
    <h2>'Ia ora na !</h2>
    <p>Recherchez un mot tahitien, une traduction française ou une phrase d'exemple, ou parcourez le dictionnaire lettre par lettre.</p>
    <div class="stats">
      <div><b>${ENTRIES.filter((e) => e.full).length.toLocaleString("fr")}</b>articles</div>
      <div><b>${ENTRIES.filter((e) => !e.full).length.toLocaleString("fr")}</b>expressions</div>
      <div><b>${ENTRIES.filter((e) => e.a).length.toLocaleString("fr")}</b>prononciations</div>
    </div>
    <h3>Listes par thème</h3>
    ${themeChips()}
    <p class="note">Listes établies automatiquement à partir des définitions : elles peuvent être incomplètes.</p>
    <ul class="tips">
      <li>Les accents (macrons) et le ʻeta (<code>'</code>) sont facultatifs : <em>faaapu</em> trouve <em>fa'a'apu</em>.</li>
      <li>« Dans les exemples » cherche un mot dans les phrases d'exemple, en tahitien ou en français.</li>
      <li>Ajoutez des mots à vos favoris avec ☆ : ils restent enregistrés dans ce navigateur.</li>
      <li>Mot au hasard : <a href="#/mot/${r.i}">${esc(r.w)}</a> — ${esc(shortGloss(r))}</li>
    </ul></div>`;
}

function showFavPage() {
  const list = getFavs().map(favEntry).filter(Boolean);
  current.query = "";
  showList(list, list.length ? `${list.length} favori${list.length > 1 ? "s" : ""}` : "Aucun favori");
  setNavActive("fav");
  if (list.length) showEntry(list[0].i);
  else $("entry").innerHTML = `<div class="home"><h2>Favoris</h2><p>Vous n'avez pas encore de favori. Ouvrez un mot et cliquez sur « ☆ Ajouter aux favoris ».</p><p class="note">Les favoris sont enregistrés dans ce navigateur uniquement.</p></div>`;
}

function showThemesPage() {
  current.query = "";
  showList([], "Choisissez un thème.");
  setNavActive("themes");
  $("entry").innerHTML = `<div class="home"><h2>Listes par thème</h2>${themeChips()}<p class="note">Listes établies automatiquement à partir des définitions : elles peuvent être incomplètes ou contenir quelques erreurs.</p></div>`;
}

// --- Navigation ----------------------------------------------------------
function setMode(m) {
  current.mode = m;
  for (const r of document.querySelectorAll("input[name=mode]")) r.checked = r.value === m;
}

function runSearch(q, mode) {
  current.query = q;
  setMode(mode);
  const list = mode === "fra" ? searchFra(q) : mode === "ex" ? searchEx(q) : searchTah(q);
  const where = mode === "ex" ? " dans les exemples" : "";
  const label = list.length ? `${list.length.toLocaleString("fr")} résultat${list.length > 1 ? "s" : ""} pour « ${q} »${where}` : `Aucun résultat pour « ${q} »${where}`;
  showList(list, label);
  setNavActive(null);
  return list;
}

function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  let m;
  if ((m = h.match(/^\/mot\/(\d+)/))) {
    const id = +m[1];
    if (!current.base.length) {
      const e = byId.get(id);
      if (e) { $("q").value = e.w; runSearch(e.w, "tah"); }
    }
    showEntry(id);
  } else if ((m = h.match(/^\/(tah|fra|ex)\/(.+)$/))) {
    $("q").value = m[2];
    const list = runSearch(m[2], m[1]);
    if (current.list.length) showEntry(current.list[0].i);
    else $("entry").innerHTML = `<p class="empty">${list.length ? "Aucun résultat avec ces filtres." : "Aucun mot ne correspond. Essayez un autre type de recherche."}</p>`;
  } else if ((m = h.match(/^\/lettre\/(.)$/))) {
    const l = m[1];
    current.query = "";
    showList(browseLetter(l), `Lettre ${letterLabel(l)}`);
    setNavActive("l" + l);
    showHome();
  } else if ((m = h.match(/^\/theme\/(\w+)$/))) {
    const t = m[1];
    current.query = "";
    const list = ENTRIES.filter((e) => e.T && e.T.includes(t));
    showList(list, `${THEMES[t] || t} — ${list.length} mots`);
    setNavActive("themes");
    if (current.list.length) showEntry(current.list[0].i);
  } else if (h === "/favoris") {
    showFavPage();
  } else if (h === "/themes") {
    showThemesPage();
  } else {
    showList([], "Saisissez un mot ou choisissez une lettre.");
    setNavActive(null);
    showHome();
  }
}

// --- Événements ----------------------------------------------------------
$("letters").innerHTML = LETTERS.map((l) => `<a href="#/lettre/${encodeURIComponent(l)}" data-nav="l${esc(l)}" title="Lettre ${letterLabel(l)}">${l === "'" ? "ʻ" : l === "#" ? "…" : l.toUpperCase()}</a>`).join("") +
  `<span class="tools"><a href="#/themes" data-nav="themes">Thèmes</a><a href="#/favoris" data-nav="fav" id="favLink">★ Favoris</a><a href="#" id="random">Mot au hasard</a></span>`;

let timer;
$("q").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const q = $("q").value.trim();
    if (!q) return;
    runSearch(q, current.mode);
    history.replaceState(null, "", `#/${current.mode}/${encodeURIComponent(q)}`);
    if (current.list.length) showEntry(current.list[0].i);
  }, 180);
});
$("searchForm").addEventListener("submit", (ev) => { ev.preventDefault(); $("q").dispatchEvent(new Event("input")); });
for (const r of document.querySelectorAll("input[name=mode]")) {
  r.addEventListener("change", () => { current.mode = r.value; if ($("q").value.trim()) $("q").dispatchEvent(new Event("input")); $("q").focus(); });
}
$("keys").addEventListener("click", (ev) => {
  const b = ev.target.closest("button[data-k]");
  if (!b) return;
  const i = $("q"); const p = i.selectionStart ?? i.value.length;
  i.value = i.value.slice(0, p) + b.dataset.k + i.value.slice(i.selectionEnd ?? p);
  i.focus(); i.setSelectionRange(p + 1, p + 1);
  i.dispatchEvent(new Event("input"));
});
for (const id of ["fPos", "fAudio"]) {
  $(id).addEventListener("change", () => {
    applyFilters();
    if (current.list.length && !current.list.some((e) => e.i === current.activeId)) showEntry(current.list[0].i);
  });
}
$("more").addEventListener("click", appendResults);
$("random").addEventListener("click", (ev) => {
  ev.preventDefault();
  let r;
  do r = ENTRIES[Math.floor(Math.random() * ENTRIES.length)]; while (!r.full);
  location.hash = `#/mot/${r.i}`;
});
$("entry").addEventListener("click", (ev) => {
  const b = ev.target.closest(".audio");
  if (b) new Audio(b.dataset.src).play().catch(() => { b.textContent = "Audio indisponible"; });
  const f = ev.target.closest(".fav");
  if (f) {
    const e = byId.get(+f.dataset.id);
    toggleFav(e);
    f.outerHTML = favButton(e);
  }
});
window.addEventListener("hashchange", route);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "/" && document.activeElement !== $("q")) { ev.preventDefault(); $("q").focus(); $("q").select(); }
});

load().catch((err) => {
  $("entry").innerHTML = `<p class="empty">Impossible de charger <code>data/dico.json</code>. Lancez un serveur local (voir README) : ${esc(String(err))}</p>`;
});
