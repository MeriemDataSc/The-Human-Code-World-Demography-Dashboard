/* ==========================================================================
   Le code humain — logique du tableau de bord
   ========================================================================== */
"use strict";

// ---------------------------------------------------------------- palette
// Ordre catégoriel validé (contraste et daltonisme) — couleur attachée à l'entité.
const SLOT = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];
const INK = "#1b1b19", INK2 = "#4a4843", INK3 = "#7c786f", RULE = "#d8d1c2", RULE2 = "#e7e1d4", PAPER = "#f6f3ec", CARD = "#fbfaf6";
const MUTED = "#c9c2b3";
const SEQ = ["#e3eefb", "#b7d3f6", "#86b6ef", "#5598e7", "#2a78d6", "#1c5cab", "#104281", "#0d366b"];
const DIV = ["#a32c2b", "#e34948", "#f2a39b", "#f0efec", "#9ec5f4", "#2a78d6", "#184f95"];
const VERDICT_COLOR = { Robuste: "#1f7a4d", "Modéré": "#b07d0a", Fragile: "#a8402c" };
const CAUSE_COLOR = {
  "Maladies non transmissibles": SLOT[0],
  "Transmissibles, maternelles, périnatales & nutritionnelles": SLOT[1],
  "Traumatismes": SLOT[2],
};
const CAUSE_SHORT_FR = {
  "Maladies non transmissibles": "Non transmissibles",
  "Transmissibles, maternelles, périnatales & nutritionnelles": "Transmissibles & périnatales",
  "Traumatismes": "Traumatismes",
};
const CAUSE_SHORT = new Proxy({}, { get: (_, k) => (CAUSE_SHORT_FR[k] ? term(CAUSE_SHORT_FR[k]) : undefined) });
const CAUSE_ORDER = ["Transmissibles, maternelles, périnatales & nutritionnelles", "Maladies non transmissibles", "Traumatismes"];
const SANS = '"IBM Plex Sans", "IBM Plex Sans Arabic", "Helvetica Neue", Arial, sans-serif';
const SERIF = LANG === "ar" ? '"Noto Naskh Arabic", "IBM Plex Sans Arabic", serif' : '"Source Serif 4", Georgia, serif';
const MONO = '"IBM Plex Mono", Menlo, monospace';

let META = null;
const STATE = { focus: "FRA", comp: "NER" };
const NAMES = {};
const REG = (r) => term(r);
const REGION_COLOR = {};
const listeners = [];
const charts = {};

// ---------------------------------------------------------------- utilitaires
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const cache = new Map();
async function api(url, opts) {
  if (!opts && cache.has(url)) return cache.get(url);
  const p = fetch(url, opts).then(async r => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok && !j.error) j.error = `Erreur ${r.status}`;
    return j;
  });
  if (!opts) cache.set(url, p);
  return p;
}
const nf = (d) => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
function fmt(v, f = "1") {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  if (f === "big") {
    const a = Math.abs(v);
    if (a >= 1e9) return nf(2).format(v / 1e9) + " " + t("num.bn");
    if (a >= 1e6) return nf(1).format(v / 1e6) + " " + t("num.m");
    if (a >= 1e4) return nf(0).format(v / 1e3) + " " + t("num.k");
    return nf(0).format(v);
  }
  return nf(+f).format(v);
}
const ind = (k) => {
  const b = META.indicators[k] || { label: k, unit: "", fmt: "2", src: "" };
  const tr = IND_T[LANG]?.[k];
  return tr ? { ...b, label: tr[0], unit: tr[1], src: srcT(b.src) } : { ...b, src: srcT(b.src) };
};
const fmtVar = (k, v) => fmt(v, ind(k).fmt);
const stars = (p) => (p < 0.01 ? "***" : p < 0.05 ? "**" : p < 0.1 ? "*" : "");
const name = (c) => NAMES[c] || c;

function chart(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  if (!charts[id]) {
    charts[id] = echarts.init(el, null, { renderer: "canvas" });
    // suit la taille réelle du conteneur (pages masquées, figure plein écran…)
    if (window.ResizeObserver) new ResizeObserver(() => charts[id].resize()).observe(el);
  }
  return charts[id];
}
window.addEventListener("resize", () => Object.values(charts).forEach(c => c.resize()));

const AXIS = {
  axisLine: { lineStyle: { color: RULE } }, axisTick: { show: false },
  axisLabel: { color: INK3, fontFamily: SANS, fontSize: 11 },
  splitLine: { lineStyle: { color: RULE2 } },
  nameTextStyle: { color: INK3, fontFamily: SANS, fontSize: 11 },
};
const TOOLTIP = {
  backgroundColor: CARD, borderColor: RULE, borderWidth: 1, padding: [8, 10],
  textStyle: { color: INK, fontFamily: SANS, fontSize: 12 }, extraCssText: "box-shadow:none;border-radius:2px;",
};
const LEGEND = { textStyle: { color: INK2, fontFamily: SANS, fontSize: 12 }, icon: "rect", itemWidth: 12, itemHeight: 3, itemGap: 14 };
const base = (o) => Object.assign({ animationDuration: 400, animationDurationUpdate: 350, textStyle: { fontFamily: SANS }, tooltip: TOOLTIP }, o);
const projectionArea = (from = META.last_obs + 1, to) => ({
  silent: true, itemStyle: { color: "rgba(124,120,111,0.08)" },
  label: { show: true, position: "insideTopLeft", color: INK3, fontSize: 11, fontFamily: SANS, formatter: t("projections") },
  data: [[{ xAxis: from }, { xAxis: to ?? "max" }]],
});

// lecteur temporel (lecture / pause + curseur)
// pauses : { année: durée en ms } — pendant la lecture, le chrono s'arrête sur cette année puis reprend
function player(elId, years, initial, onChange, speed = 380, pauses = {}) {
  const el = document.getElementById(elId);
  el.innerHTML = `<button aria-label="${t("play")}"><svg viewBox="0 0 12 12"><path d="M2 1l9 5-9 5z"/></svg></button>
    <input type="range" min="0" max="${years.length - 1}" step="1" aria-label="${t("year")}">
    <span class="yr"></span>`;
  const [btn, range, lab] = [el.children[0], el.children[1], el.children[2]];
  let timer = null, hold = null;
  const set = (i) => {
    range.value = i; const y = years[i];
    lab.innerHTML = y + (y > META.last_obs ? `<div style="font:11px var(--sans);color:var(--ink-3)">${t("projection")}</div>` : "");
    onChange(y);
  };
  const stop = () => { clearInterval(timer); clearTimeout(hold); timer = null; hold = null; el.classList.remove("holding"); btn.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 1l9 5-9 5z"/></svg>'; };
  const run = () => {
    timer = setInterval(() => {
      const i = +range.value + 1;
      if (i >= years.length) return stop();
      set(i);
      const ms = pauses[years[i]];
      if (ms) {   // arrêt marqué sur l'année, puis reprise automatique
        clearInterval(timer);
        el.classList.add("holding");
        hold = setTimeout(() => { hold = null; el.classList.remove("holding"); run(); }, ms);
      }
    }, speed);
  };
  btn.onclick = () => {
    if (timer || hold) return stop();
    btn.innerHTML = '<svg viewBox="0 0 12 12"><rect x="2" y="1" width="3" height="10"/><rect x="7" y="1" width="3" height="10"/></svg>';
    if (+range.value >= years.length - 1) range.value = 0;
    run();
  };
  range.oninput = () => { stop(); set(+range.value); };
  set(Math.max(0, years.indexOf(initial) >= 0 ? years.indexOf(initial) : years.length - 1));
  return { get year() { return years[+range.value]; }, set: (y) => set(years.indexOf(y)) };
}

function segmented(id, onChange) {
  const el = document.getElementById(id);
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    $$("button", el).forEach(x => x.classList.toggle("on", x === b));
    onChange(b.dataset.v);
  });
  return () => $("button.on", el).dataset.v;
}

function fillSelect(sel, items, value) {
  sel.innerHTML = items.map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
  if (value !== undefined) sel.value = value;
}

// sélecteur de pays sous forme de puces (couleur stable par pays)
function chipSet(chipsId, addId, initial, onChange) {
  const slotOf = {}; let next = 0;
  const codes = [];
  const color = (c) => (c === STATE.focus ? INK : SLOT[slotOf[c]]);
  const assign = (c) => { if (slotOf[c] === undefined) { slotOf[c] = next % SLOT.length; next++; } };
  const render = () => {
    $("#" + chipsId).innerHTML = codes.map(c =>
      `<span class="chip"><i style="background:${color(c)}"></i>${name(c)}<button data-c="${c}" aria-label="${t("remove")}">×</button></span>`).join("");
    onChange(codes.slice(), color);
  };
  $("#" + chipsId).addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const i = codes.indexOf(b.dataset.c); if (i >= 0 && codes.length > 1) codes.splice(i, 1); render();
  });
  const add = $("#" + addId);
  fillSelect(add, [["", t("add_country")], ...COUNTRY_OPTS], "");
  add.onchange = () => { const c = add.value; add.value = ""; if (c && !codes.includes(c) && codes.length < 8) { assign(c); codes.push(c); render(); } };
  initial.forEach(c => { if (!codes.includes(c)) { assign(c); codes.push(c); } });
  render();
  return {
    ensure(c) { if (!codes.includes(c)) { assign(c); codes.unshift(c); if (codes.length > 8) codes.pop(); } render(); },
  };
}

function onFocusChange(fn) { listeners.push(fn); }

// ---------------------------------------------------------------- démarrage
let COUNTRY_OPTS = [];
async function boot() {
  applyStatic();
  langMenu();
  let restore = null;
  try { restore = JSON.parse(sessionStorage.getItem("restore") || "null"); sessionStorage.removeItem("restore"); } catch (e) { /* */ }
  if (restore) { STATE.focus = restore.focus || STATE.focus; STATE.comp = restore.comp || STATE.comp; }
  META = await api("/api/meta");
  let dn = null;
  try { dn = new Intl.DisplayNames([LANG], { type: "region" }); } catch (e) { /* navigateur ancien */ }
  META.countries.forEach(c => {
    let nm = LANG === "en" ? c.name_en : c.name;
    // noms localisés via le navigateur (CLDR) ; en français on garde les noms éditoriaux définis côté serveur
    if (dn && c.iso2 && (LANG !== "fr" || c.name === c.name_en)) {
      const v = dn.of(c.iso2); if (v && v !== c.iso2) nm = v;
    }
    NAMES[c.code] = nm;
  });
  NAMES.WLD = term("Monde");
  META.regions.forEach((r, i) => (REGION_COLOR[r] = SLOT[i % SLOT.length]));
  const coll = new Intl.Collator(LOCALE);
  COUNTRY_OPTS = META.countries.map(c => [c.code, NAMES[c.code]]).sort((a, b) => coll.compare(a[1], b[1]));
  fillSelect($("#focus"), COUNTRY_OPTS, STATE.focus);
  fillSelect($("#comp"), COUNTRY_OPTS, STATE.comp);
  document.body.classList.remove("i18n-pending");
  $("#focus").onchange = (e) => { STATE.focus = e.target.value; e.target.blur(); listeners.forEach(f => f()); };
  $("#comp").onchange = (e) => { STATE.comp = e.target.value; e.target.blur(); listeners.forEach(f => f()); };
  $$(".nav li a").forEach(a => a.addEventListener("click", () => { a.blur(); document.body.classList.remove("nav-near"); }));

  initPages(!restore);   // après un changement de langue : pas d'écran-titre, on reste sur la même page
  if (restore && restore.y) setTimeout(() => scrollTo({ top: restore.y, behavior: "instant" }), 60);
  navSpy();
  const tasks = [kpis, mapFig, worldFig, bubblesFig, causesGroupsFig, causesCountryFig, imrFig, eduFig,
    pyramidFig, depFig, crossoverFig, agingFig, europeFig, dividendFig, windowsFig, treemapFig,
    armyFig, scienceFig, migrationFig, storyModels, labFig, profileFig];
  for (const task of tasks) { task().catch(err => console.error(task.name, err)); }
}

function langMenu() {
  const box = $("#lang"), btn = $("#lang-btn");
  $$(".lang-menu button").forEach(b => b.classList.toggle("cur", b.dataset.lang === LANG));
  btn.onclick = (e) => { e.stopPropagation(); const o = box.classList.toggle("open"); btn.setAttribute("aria-expanded", o); };
  document.addEventListener("click", () => { box.classList.remove("open"); btn.setAttribute("aria-expanded", false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") box.classList.remove("open"); });
  $$(".lang-menu button").forEach(b => (b.onclick = () => { if (b.dataset.lang !== LANG) setLang(b.dataset.lang); }));
}

// ---------------------------------------------------------------- une partie = une page
// Chaque chapitre s'affiche seul. Au changement de partie, un écran-titre (numéro + titre)
// occupe l'écran pendant INTRO_MS, puis s'efface pour laisser place aux graphiques.
const PAGES = ["couverture", "prologue", "ch1", "ch2", "ch3", "lab", "synthese"];
const INTRO_MS = 5000;
let CUR_PAGE = null, introTimer = null;

function pageFromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  return PAGES.includes(h) ? h : "couverture";   // sans #ancre : page de couverture
}

function showPage(id, withIntro = true) {
  if (id === CUR_PAGE) { scrollTo({ top: 0, behavior: "instant" }); if (STEP.sec) setStep(0); return; }
  CUR_PAGE = id;
  PAGES.forEach(p => document.getElementById(p).classList.toggle("page-hidden", p !== id));
  document.body.classList.toggle("on-cover", id === "couverture");
  $$(".nav li a").forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + id));
  scrollTo({ top: 0, behavior: "instant" });
  // les graphiques créés pendant que la page était masquée ont une taille nulle : on les redimensionne
  requestAnimationFrame(() => {
    Object.values(charts).forEach(c => c.resize());
    if (id === "lab" && STORY) drawChain();
  });
  if (withIntro && id !== "couverture") playIntro(document.getElementById(id));
  else hideIntro();
  initSteps(document.getElementById(id));   // après playIntro : le rétrécissement attend la fin de l'écran-titre
}

function playIntro(sec) {
  const card = $("#intro-card");
  clearTimeout(introTimer);
  const num = $(".chapter-num", sec);
  $(".intro-n", card).textContent = num.firstChild.textContent.trim();
  $(".intro-k", card).textContent = $("small", num).textContent;
  // Titre en deux niveaux pour être saisi d'un coup d'œil :
  // avant le « : » = idée-force (grand, gras) ; après = sens / explication (plus petit, plus clair)
  // Synthèse : titre fixe « Fiche pays : de la santé à la puissance » (la fiche compare deux pays)
  const raw = sec.id === "synthese" ? t("syn.intro") : $("h2", sec).textContent;
  const title = raw.trim(), ti = $(".intro-t", card), cut = title.indexOf(":");
  ti.textContent = "";
  if (cut > 0) {
    const deck = title.slice(cut + 1).trim();
    const d = document.createElement("span");
    d.className = "intro-d";
    d.textContent = deck.charAt(0).toLocaleUpperCase(LOCALE) + deck.slice(1);
    ti.append(title.slice(0, cut).trim(), d);
  } else ti.textContent = title;
  card.classList.remove("show", "leaving");
  const isPrologue = sec.id === "prologue";
  card.classList.toggle("with-kpis", isPrologue);
  card.classList.remove("near");
  void card.offsetWidth;             // relance les animations CSS
  card.classList.add("show");
  document.body.classList.add("intro-on");
  // Prologue : l'écran reste affiché (chiffres clés à lire) jusqu'au clic sur la flèche ;
  // autres parties : disparition automatique après INTRO_MS
  if (!isPrologue) introTimer = setTimeout(hideIntro, INTRO_MS);
}

function hideIntro() {
  const card = $("#intro-card");
  if (!card.classList.contains("show")) return;
  clearTimeout(introTimer);
  card.classList.add("leaving");
  setTimeout(() => { card.classList.remove("show", "leaving"); document.body.classList.remove("intro-on"); if (STEP.sec) scrollTo({ top: 0, behavior: "instant" }); armReveal(); }, 600);
}

function initPages(withIntro) {
  // retour depuis la page suivante : on arrive sur la dernière diapo, sans rejouer l'écran-titre
  addEventListener("hashchange", () => { const back = STEP.goLast; showPage(pageFromHash(), !back); STEP.goLast = false; });
  const card = $("#intro-card");
  card.addEventListener("click", (e) => { if (!card.classList.contains("with-kpis")) hideIntro(); });
  $("#intro-next").addEventListener("click", (e) => { e.stopPropagation(); hideIntro(); });
  // la flèche apparaît quand la souris s'approche du coin inférieur droit (gauche en arabe)
  card.addEventListener("mousemove", (e) => {
    const r = card.getBoundingClientRect();
    const dx = document.dir === "rtl" ? e.clientX - r.left : r.right - e.clientX;
    card.classList.toggle("near", dx < 320 && r.bottom - e.clientY < 260);
  });
  card.addEventListener("mouseleave", () => card.classList.remove("near"));
  addEventListener("keydown", (e) => { if (e.key === "Escape") hideIntro(); });
  initModelButtons();
  $("#step-next").addEventListener("click", nextStep);
  $("#step-prev").addEventListener("click", prevStep);
  // Flèches du clavier : → diapo suivante, ← diapo précédente (inversé en arabe), partout dans le dashboard
  addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const fwd = document.dir === "rtl" ? "ArrowLeft" : "ArrowRight", back = document.dir === "rtl" ? "ArrowRight" : "ArrowLeft";
    const isFwd = e.key === fwd || e.key === "PageDown", isBack = e.key === back || e.key === "PageUp";
    if (!isFwd && !isBack) return;
    const el = document.activeElement, tag = el?.tagName;
    // les champs où l'on tape du texte ou des nombres (période du laboratoire) gardent leurs flèches
    if (tag === "TEXTAREA" || (tag === "INPUT" && !["range", "checkbox", "button"].includes(el.type))) return;
    if (tag === "SELECT" || tag === "INPUT") el.blur();   // liste ou curseur sélectionné : la flèche sert à naviguer
    e.preventDefault();
    if (CUR_PAGE === "couverture") { if (isFwd) location.hash = "prologue"; return; }
    if (document.body.classList.contains("intro-on")) { isFwd ? hideIntro() : prevStep(); return; }
    if (!STEP.sec) { if (isBack) prevStep(); else { const k = PAGES.indexOf(CUR_PAGE); if (k < PAGES.length - 1) location.hash = PAGES[k + 1]; } return; }
    isFwd ? nextStep() : prevStep();
  });
  // après un choix dans une liste ou un curseur, rendre la main au clavier pour la navigation
  document.addEventListener("change", (e) => { if (e.target.matches("select, input[type=range]")) e.target.blur(); });
  addEventListener("mousemove", (e) => {
    // barre de navigation : visible quand la souris est à moins de 70 px du haut (ou sur la barre)
    const nav = $("#nav");
    const onNav = nav.contains(e.target) || $("#lang").classList.contains("open");
    document.body.classList.toggle("nav-near", e.clientY < 70 || (onNav && e.clientY < nav.offsetHeight + 160));
    const dx = document.dir === "rtl" ? e.clientX : innerWidth - e.clientX;
    document.body.classList.toggle("near-corner", dx < 320 && innerHeight - e.clientY < 240);
    const dxl = document.dir === "rtl" ? innerWidth - e.clientX : e.clientX;   // coin inférieur gauche (droit en arabe)
    document.body.classList.toggle("near-left", dxl < 320 && innerHeight - e.clientY < 240);
  }, { passive: true });
  showPage(pageFromHash(), withIntro);
}

// ---------------------------------------------------------------- étapes (diaporama) dans une partie
// Une partie peut contenir des .step : une seule est affichée à la fois, en plein écran.
// La flèche en bas à droite (ou →, PageDown) passe à l'étape suivante ; après la dernière, à la partie suivante.
// Une .step-reveal affiche d'abord sa figure en plein écran puis, après STEP_REVEAL_MS, la rétrécit
// pour faire apparaître l'encadré du modèle en dessous.
const STEP_REVEAL_MS = 4000;
const STEP = { sec: null, i: 0, timer: null };
const stepsOf = (sec) => (sec ? $$(".step", sec) : []);

function initSteps(sec) {
  STEP.sec = stepsOf(sec).length ? sec : null;
  if (!STEP.sec) STEP.i = 0;
  document.body.classList.toggle("has-steps", !!STEP.sec);
  // page sans diapos (Synthèse) : seule la flèche « retour » est proposée
  document.body.classList.toggle("has-prev", !STEP.sec && !!sec && sec.id !== "couverture");
  if (STEP.sec) setStep(STEP.goLast ? stepsOf(sec).length - 1 : 0);
}

function setStep(i) {
  const steps = stepsOf(STEP.sec);
  if (!steps.length) return;
  STEP.i = Math.max(0, Math.min(i, steps.length - 1));
  clearTimeout(STEP.timer);
  steps.forEach((s, k) => s.classList.toggle("on", k === STEP.i));
  // en changeant de diapo, les figures reprennent leur taille réelle (encadrés du modèle refermés)
  steps.forEach(s => [s, ...$$(".step-reveal", s)].forEach(x => x.classList.contains("step-reveal") && setModelBtn(x, false)));
  $("#step-count").textContent = `${STEP.i + 1} / ${steps.length}`;
  scrollTo({ top: 0, behavior: "instant" });
  if (!document.body.classList.contains("intro-on")) armReveal();
}

// Le rétrécissement des figures n'est plus automatique : il est déclenché par le bouton
// « Modèle économétrique » (voir initModelButtons).
function armReveal() { clearTimeout(STEP.timer); }

function setModelBtn(box, open) {
  box.classList.toggle("revealed", open);
  const b = $(".btn-model", box);
  if (b) b.textContent = t(open ? "model.hide" : "model.show");
}

function initModelButtons() {
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".btn-model"); if (!b) return;
    const box = b.closest(".step-reveal");
    setModelBtn(box, !box.classList.contains("revealed"));
    b.blur();
  });
}

function nextStep() {
  const n = stepsOf(STEP.sec).length;
  if (STEP.i < n - 1) return setStep(STEP.i + 1);
  const k = PAGES.indexOf(CUR_PAGE);
  if (k >= 0 && k < PAGES.length - 1) location.hash = PAGES[k + 1];
}

// Diapo précédente ; depuis la première diapo d'une partie : dernière diapo de la partie précédente
function prevStep() {
  if (STEP.i > 0) return setStep(STEP.i - 1);
  const k = PAGES.indexOf(CUR_PAGE);
  if (k > 0) { STEP.goLast = PAGES[k - 1] !== "couverture"; location.hash = PAGES[k - 1]; }
}

function navSpy() {
  const prog = $("#progress");
  const onScroll = () => {
    const h = document.documentElement.scrollHeight - innerHeight;
    prog.style.width = (h > 0 ? (scrollY / h) * 100 : 0) + "%";
  };
  addEventListener("scroll", onScroll, { passive: true }); onScroll();
}

// ================================================================ PROLOGUE
async function kpis() {
  const k = await api("/api/kpis");
  const el = $("#kpis");
  const item = (lab, val, unit, ctx) => `<div class="kpi"><div class="lab">${lab}</div><div class="val">${val}<small>${unit}</small></div><div class="ctx">${ctx}</div></div>`;
  el.innerHTML =
    item(t("kpi.pop"), fmt(k.pop_2024 / 1e9, 2), t("num.bn"), t("kpi.pop.ctx", { a: fmt(k.pop_1950 / 1e9, 1), b: fmt(k.peak_pop / 1e9, 1), y: k.peak_year })) +
    item(t("kpi.tfr"), fmt(k.tfr_2023, 2), "", `<span class="dn">${t("kpi.tfr.ctx", { a: fmt(k.tfr_1960, 1) })}</span>`) +
    item(t("kpi.le"), fmt(k.le_2023, 1), t("years_unit"), t("kpi.le.ctx", { a: fmt(k.le_1950, 1), b: fmt(k.le_2023 - k.le_1950, 0) })) +
    item(t("kpi.med"), fmt(k.median_2023, 1), t("years_unit"), t("kpi.med.ctx", { a: fmt(k.median_1960, 1) })) +
    item(t("kpi.p65"), fmt(k.p65_2023, 1), "%", `<span class="up">${t("kpi.p65.ctx", { a: fmt(k.p65_2050, 1) })}</span>`);
}

let MAP_READY = null;
function loadWorld() {
  if (!MAP_READY) MAP_READY = fetch("/static/geo/world.geo.json").then(r => r.json()).then(g => echarts.registerMap("world", g));
  return MAP_READY;
}

// Carte du monde entière, sans déformation : la plus grande taille qui tient dans le cadre
// (rapport largeur/hauteur de la projection ≈ 1,94), légende de couleurs comprise en bas.
const MAP_RATIO = 1.94;
function mapFit(c) {
  if (c.getHeight() < 60 || c.getWidth() < 60) return { layoutCenter: ["50%", "50%"], layoutSize: "90%" };   // graphique encore masqué
  const W = c.getWidth(), H = c.getHeight() - 46;
  return { layoutCenter: ["50%", `${((H / 2 + 6) / c.getHeight()) * 100}%`], layoutSize: Math.max(10, Math.floor(Math.min(W * 0.99, H * MAP_RATIO))) };
}
function keepMapFit(c) {
  if (window.ResizeObserver) new ResizeObserver(() => { if (c.getOption()?.series?.length) c.setOption({ series: [mapFit(c)] }); }).observe(c.getDom());
}
function mapOption(d, opts = {}) {
  const meta = ind(d.var);
  const diverging = !!meta.div;
  let visualMap;
  if (diverging) {
    const m = opts.divMax ?? Math.max(Math.abs(d.domain[0]), Math.abs(d.domain[1]));
    visualMap = { type: "continuous", min: -m, max: m, inRange: { color: DIV }, calculable: false };
  } else {
    visualMap = { type: "continuous", min: d.domain[0], max: d.domain[1], inRange: { color: SEQ } };
  }
  Object.assign(visualMap, {
    orient: "horizontal", left: 8, bottom: 6, itemWidth: 10, itemHeight: 180, text: [fmt(visualMap.max, meta.fmt === "big" ? "big" : 1), fmt(visualMap.min, meta.fmt === "big" ? "big" : 1)],
    textStyle: { color: INK3, fontSize: 11 }, formatter: (v) => fmtVar(d.var, v),
  });
  return base({
    tooltip: { ...TOOLTIP, formatter: (p) => p.data ? `<b>${name(p.data.name)}</b><br>${meta.label} : ${fmtVar(d.var, p.data.value)} ${meta.unit}` : `${name(p.name)} : ${t("no_data")}` },
    visualMap,
    series: [{
      type: "map", map: "world", nameProperty: "iso", roam: false,
      ...(opts.fit || { zoom: 1.12, top: 10, bottom: 40 }),
      itemStyle: { areaColor: "#e8e3d8", borderColor: PAPER, borderWidth: 0.6 },
      emphasis: { label: { show: false }, itemStyle: { areaColor: "#f1c27d" } },
      select: { disabled: true },
      data: d.values.map(v => ({
        name: v.code, value: v.value,
        itemStyle: v.code === STATE.focus ? { borderColor: INK, borderWidth: 1.6 } : undefined,
      })),
    }],
  });
}

async function mapFig() {
  await loadWorld();
  const sel = $("#map-var");
  fillSelect(sel, META.map_vars.map(v => [v, ind(v).label]), "tfr");
  const c = chart("map");
  keepMapFit(c);
  let pl = null;
  const draw = async (year) => {
    const v = sel.value;
    const d = await api(`/api/map?var=${v}&year=${year}`);
    c.setOption(mapOption(d, { fit: mapFit(c) }), true);   // carte entière, non déformée
    const meta = ind(v);
    $("#map-title").textContent = t("f01.title_dyn", { label: meta.label, year });
    $("#map-sub").textContent = t("f01.sub_dyn", { unit: meta.unit }) + (year > META.last_obs ? t("f01.projected") : "");
    $("#map-source").innerHTML = `<b>${t("source")}</b> ${meta.src}.`;
    const sorted = d.values.filter(x => x.value !== null).sort((a, b) => b.value - a.value);
    const rankOf = sorted.findIndex(x => x.code === STATE.focus);
    const li = (x, i) => `<li class="${x.code === STATE.focus ? "me" : ""}"><span class="i">${i + 1}</span><span>${name(x.code)}</span><span class="v">${fmtVar(v, x.value)}</span></li>`;
    const n = sorted.length;
    $("#map-rank").innerHTML = `<h4>${t("rank.top")}</h4><ol>${sorted.slice(0, 8).map(li).join("")}</ol>
      <h4>${t("rank.bottom")}</h4><ol>${sorted.slice(-8).map((x, i) => li(x, n - 8 + i)).join("")}</ol>
      ${rankOf >= 0 ? `<h4>${t("rank.focus")}</h4><ol>${li(sorted[rankOf], rankOf)}</ol><div style="color:var(--ink-3);font-size:12px">${t("rank.of", { r: rankOf + 1, n })}</div>` : ""}`;
  };
  const setup = async () => {
    const d = await api(`/api/map?var=${sel.value}&year=2023`);
    const yrs = d.years.filter(y => y >= 1960);
    const init = yrs.includes(2023) ? 2023 : yrs.filter(y => y <= 2023).pop() ?? yrs[yrs.length - 1];
    pl = player("map-player", yrs, yrs[0], draw, 300);   // chrono au début de la période
  };
  sel.onchange = setup;
  onFocusChange(() => pl && draw(pl.year));
  await setup();
}

// Figure 0.2 — course des régions (barres classées chaque année) + carte synchronisée :
// le point pulsant marque le centre de population de la région n°1 ; sa trace garde ses positions passées.
async function worldFig() {
  const d = await api("/api/gravity");
  const years = Object.keys(d.years).map(Number).sort((a, b) => a - b);
  const regs = [...META.regions];
  const cb = chart("world"), cm = chart("world-map");
  const codeReg = Object.fromEntries(META.countries.map(c => [c.code, c.region]));
  const rowsOf = (y) => regs.map(r => { const v = d.years[y][r] || [0, 0, 0]; return { r, pop: v[0] / 1e9, lon: v[1], lat: v[2] }; });
  const leaderOf = (y) => rowsOf(y).reduce((a, b) => (b.pop > a.pop ? b : a));
  // année depuis laquelle chaque leader est en tête, et trace du centre du leader
  const lead = {}; let since = years[0], prev = null;
  years.forEach(y => { const L = leaderOf(y); if (prev && L.r !== prev) since = y; lead[y] = { ...L, since }; prev = L.r; });
  const fit = () => mapFit(cm);
  if (window.ResizeObserver) new ResizeObserver(() => {
    if (cm.getWidth() < 60) return;
    if (mapFresh && mapYear != null) drawMap(mapYear); else if (cm.getOption()?.geo) cm.setOption({ geo: fit() });
  }).observe(cm.getDom());

  let first = true;   // remplacement complet au premier dessin, puis fusion (animations fluides)
  const draw = (y) => {
    const rows = rowsOf(y), L = lead[y], fresh = first; first = false;
    cb.setOption(base({
      animationDuration: 0, animationDurationUpdate: 260, animationEasing: "linear", animationEasingUpdate: "linear",
      grid: { left: 8, right: 64, top: 6, bottom: 26, containLabel: true },
      tooltip: { ...TOOLTIP, formatter: (p) => `<b>${REG(regs[p.dataIndex])}</b> · ${y}<br>${fmt(p.value, 2)} ${t("num.bn")}` },
      xAxis: { ...AXIS, type: "value", min: 0, max: 3.6, interval: 1, axisLabel: { ...AXIS.axisLabel, showMaxLabel: false, formatter: (v) => fmt(v, 0) + " " + t("num.bn") } },
      yAxis: { ...AXIS, type: "category", inverse: true, data: regs.map(REG), animationDuration: 300, animationDurationUpdate: 300,
        axisLabel: { ...AXIS.axisLabel, fontSize: 12, color: INK2 }, axisTick: { show: false }, axisLine: { show: false } },
      series: [{
        type: "bar", realtimeSort: true, barWidth: "62%", itemStyle: { borderRadius: [0, 3, 3, 0] },
        label: { show: true, position: "right", valueAnimation: true, color: INK, fontWeight: 600, fontSize: 12, formatter: (p) => fmt(p.value, 2) },
        data: rows.map(x => ({ value: Math.round(x.pop * 1000) / 1000, itemStyle: { color: REGION_COLOR[x.r], opacity: x.r === L.r ? 1 : 0.8 } })),
      }],
    }), fresh);

    $("#world-lead").innerHTML = `<span class="wl-k">${t("f02.lead")}</span> <b style="color:${REGION_COLOR[L.r]}">${REG(L.r)}</b> · ${fmt(L.pop, 2)} ${t("num.bn")} <span class="wl-s">${t("f02.since", { y: L.since })}</span>`;
    drawMap(y);
  };

  // carte : dessinée seulement quand son cadre est visible (ECharts ne sait pas placer une carte dans un cadre vide)
  let mapYear = null, mapFresh = true;
  const drawMap = (y) => {
    mapYear = y;
    if (cm.getWidth() < 60 || cm.getHeight() < 60) return;
    const L = lead[y], fresh = mapFresh; mapFresh = false;
    // trace : centre du leader pour chaque année jusqu'à y (les sauts deviennent des arcs pointillés)
    const pts = years.filter(k => k <= y).map(k => [lead[k].lon, lead[k].lat]);
    const segs = [];
    for (let i = 1; i < pts.length; i++) if (pts[i][0] !== pts[i - 1][0] || pts[i][1] !== pts[i - 1][1]) segs.push({ coords: [pts[i - 1], pts[i]] });
    cm.setOption({
      tooltip: { ...TOOLTIP, formatter: (p) => p.seriesType === "effectScatter" ? `<b>${REG(L.r)}</b><br>${fmt(L.pop, 2)} ${t("num.bn")}` : name(p.name) || "" },
      geo: {
        map: "world", nameProperty: "iso", roam: false, silent: false, ...fit(),
        itemStyle: { areaColor: RULE2, borderColor: PAPER, borderWidth: 0.4 }, emphasis: { disabled: true },
        regions: Object.entries(codeReg).map(([code, r]) => ({ name: code,
          itemStyle: { areaColor: REGION_COLOR[r] || RULE2, opacity: r === L.r ? 0.9 : 0.22 } })),
      },
      series: [
        { type: "lines", coordinateSystem: "geo", z: 3, silent: true,
          lineStyle: { color: INK, width: 1.6, type: "dashed", curveness: 0.3, opacity: 0.75 },
          effect: { show: true, period: 2.4, symbol: "arrow", symbolSize: 7, color: INK, trailLength: 0 }, data: segs },
        { type: "effectScatter", coordinateSystem: "geo", z: 4, ...PULSE, symbolSize: 13,
          itemStyle: { color: INK, borderColor: PAPER, borderWidth: 2 },
          label: { show: true, position: L.lon > 60 ? "left" : "right", distance: 8, color: INK, fontWeight: 600, fontSize: 12, backgroundColor: "rgba(246,243,236,.85)", padding: [3, 6],
            formatter: () => `${t("f02.lead")} · ${REG(L.r)}` },
          data: [[L.lon, L.lat]] },
      ],
    }, fresh);
  };
  player("world-player", years, years[0], draw, 140);   // chrono au début, comme les autres figures
}

// ================================================================ CHAPITRE 1
async function bubblesFig() {
  const c = chart("bubbles");
  const sx = $("#bub-x"), sy = $("#bub-y");
  fillSelect(sx, [["gdp_pc", t("f11.x.gdp")], ["health_exp_gdp", `${ind("health_exp_gdp").label} (${ind("health_exp_gdp").unit})`], ["urban_pct", `${ind("urban_pct").label} (%)`]], "gdp_pc");
  fillSelect(sy, ["life_exp", "tfr", "imr", "median_age"].map(v => [v, ind(v).label]), "life_exp");
  let data = null, pl = null, lastYear = null;
  const draw = (year) => {
    const fr = data.frames[year]; if (!fr) return;
    if (year === lastYear) $("#bub-model").classList.add("ready");   // fin du chrono : bouton « Modèle économétrique »
    const logx = data.x === "gdp_pc";
    const maxPop = 1.45e9;
    const size = (p) => Math.max(4, Math.sqrt(p / maxPop) * 70);
    const byReg = {};
    fr.forEach(r => (byReg[r[5]] ??= []).push(r));
    const focus = fr.find(r => r[3] === STATE.focus);
    const comp = fr.find(r => r[3] === STATE.comp);
    const highlight = [focus, comp].filter(Boolean);
    c.setOption(base({
      animationDurationUpdate: 300, animationEasingUpdate: "linear",
      legend: { ...LEGEND, icon: "circle", itemWidth: 9, itemHeight: 9, top: 0, data: META.regions, formatter: REG },
      grid: { left: 60, right: 24, top: 48, bottom: 48 },
      graphic: [{ type: "text", right: 30, bottom: 64, style: { text: String(year), font: `300 92px ${SERIF}`, fill: "rgba(27,27,25,0.08)" }, silent: true }],
      tooltip: { ...TOOLTIP, formatter: (p) => { const r = p.data.raw; return `<b>${name(r[3])}</b> · ${year}<br>${ind(data.x).label} : ${fmtVar(data.x, r[0])}<br>${ind(data.y).label} : ${fmtVar(data.y, r[1])}<br>${t("population")} : ${fmt(r[2], "big")}`; } },
      xAxis: { ...AXIS, type: logx ? "log" : "value", name: `${ind(data.x).label} (${ind(data.x).unit})`, nameLocation: "middle", nameGap: 30,
        min: logx ? 500 : data.xrange[0] * 0.95, max: logx ? 150000 : data.xrange[1] * 1.03, splitLine: { lineStyle: { color: RULE2 } },
        axisLabel: { ...AXIS.axisLabel, formatter: (v) => fmt(v, logx ? "big" : "0") } },
      yAxis: { ...AXIS, type: "value", name: `${ind(data.y).label} (${ind(data.y).unit})`, nameLocation: "middle", nameGap: 40, min: Math.floor(data.yrange[0]), max: Math.ceil(data.yrange[1]), scale: true },
      series: [
        ...META.regions.map(r => ({
          name: r, type: "scatter", itemStyle: { color: REGION_COLOR[r], opacity: 0.78, borderColor: PAPER, borderWidth: 1 },
          emphasis: { focus: "series" },
          data: (byReg[r] || []).map(x => ({ value: [x[0], x[1]], symbolSize: size(x[2]), raw: x, name: x[3] })),
        })),
        {
          name: "_hl", type: "effectScatter", ...PULSE, z: 10, silent: false, itemStyle: { color: "transparent", borderColor: INK, borderWidth: 2 },
          label: { show: true, position: "right", formatter: (p) => name(p.data.raw[3]), color: INK, fontWeight: 600, fontSize: 12 },
          data: highlight.map(x => ({ value: [x[0], x[1]], symbolSize: size(x[2]) + 4, raw: x })),
        },
      ],
    }), false);
  };
  const setup = async () => {
    data = await api(`/api/bubbles?x=${sx.value}&y=${sy.value}`);
    c.clear();
    const yrs = Object.keys(data.frames).map(Number).filter(y => y <= META.last_obs);
    lastYear = yrs[yrs.length - 1];
    pl = player("bub-player", yrs, yrs[0], draw, 420);   // chrono au début de la période
  };
  sx.onchange = sy.onchange = setup;
  onFocusChange(() => pl && draw(pl.year));
  await setup();
}

async function causesGroupsFig() {
  const d = await api("/api/causes/groups");
  const c = chart("causes-groups");
  const order = ["Faible revenu", "Revenu intermédiaire inf.", "Revenu intermédiaire sup.", "Revenu élevé", "Monde"];
  const n = order.length, w = 100 / n;
  const grids = order.map((_, i) => ({ left: `${i * w + 3.2}%`, width: `${w - 4.2}%`, top: 54, bottom: 30 }));
  const series = [];
  order.forEach((g, i) => {
    CAUSE_ORDER.forEach(cause => {
      series.push({
        name: CAUSE_SHORT[cause], type: "bar", stack: "s" + i, xAxisIndex: i, yAxisIndex: i, barWidth: "62%",
        itemStyle: { color: CAUSE_COLOR[cause], borderColor: PAPER, borderWidth: 1 },
        data: (d.groups[g]?.[cause] || []).map(p => p[1]),
      });
    });
  });
  c.setOption(base({
    legend: { ...LEGEND, top: 0, data: CAUSE_ORDER.map(k => CAUSE_SHORT[k]) },
    title: order.map((g, i) => ({ text: term(g), left: `${i * w + 3.2}%`, top: 30, textStyle: { fontSize: 12, fontWeight: 600, color: INK, fontFamily: SANS } })),
    grid: grids,
    tooltip: { ...TOOLTIP, trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(0,0,0,0.04)" } }, valueFormatter: (v) => fmt(v, 1) + " %" },
    xAxis: order.map((_, i) => ({ ...AXIS, type: "category", gridIndex: i, data: d.years, axisLabel: { ...AXIS.axisLabel, interval: 0, fontSize: 10, rotate: 0, formatter: (v) => (["2000", "2023"].includes(String(v)) ? v : "") } })),
    yAxis: order.map((_, i) => ({ ...AXIS, type: "value", gridIndex: i, max: 100, interval: 25, axisLabel: { ...AXIS.axisLabel, show: i === 0, formatter: "{value} %" } })),
    series,
  }));
}

async function causesCountryFig() {
  const ySel = $("#cause-year");
  fillSelect(ySel, [2023, 2021, 2020, 2019, 2015, 2010, 2000].map(y => [y, y]), 2023);
  const getMode = segmented("cause-mode", () => draw());
  const ages = ["0-4", "5-14", "15-29", "30-49", "50-59", "60-69", "70+"];
  const draw = async () => {
    const y = ySel.value, mode = getMode();
    const [a, b] = await Promise.all([api(`/api/causes/country?code=${STATE.focus}&year=${y}`), api(`/api/causes/country?code=${STATE.comp}&year=${y}`)]);
    const key = mode === "rate" ? "rate_by_age" : "by_age";
    const stackMax = (d) => d.error ? 0 : Math.max(...ages.map((_, i) => CAUSE_ORDER.reduce((s, k) => s + (d[key]?.[k]?.[i] || 0), 0)));
    const ymax = Math.max(stackMax(a), stackMax(b)) * 1.05;
    [[a, "age-focus", STATE.focus], [b, "age-comp", STATE.comp]].forEach(([d, id, code], j) => {
      const c = chart(id);
      if (d.error || !d[key]) { c.clear(); c.setOption({ title: { text: t("f13.nowho", { c: name(code) }), textStyle: { fontSize: 13, color: INK3, fontFamily: SANS } } }); return; }
      c.setOption(base({
        title: { text: name(code), subtext: t("f13.deaths_in", { n: fmt(d.total_deaths, "big"), y }), left: 0, top: 0, textStyle: { fontFamily: SERIF, fontSize: 16, color: INK }, subtextStyle: { color: INK3, fontSize: 11 } },
        grid: { left: 48, right: 8, top: 74, bottom: 26 },
        tooltip: { show: false },   // figure 1.3 : pas d'infobulle au survol
        xAxis: { ...AXIS, type: "category", data: ages, name: t("f13.age"), nameLocation: "end" },
        yAxis: { ...AXIS, type: "value", max: Math.ceil(ymax), axisLabel: { ...AXIS.axisLabel, showMaxLabel: false, formatter: (v) => fmt(v, "big") } },
        series: CAUSE_ORDER.map(k => ({
          name: CAUSE_SHORT[k], type: "bar", stack: "a", barWidth: "64%", itemStyle: { color: CAUSE_COLOR[k], borderColor: PAPER, borderWidth: 1 },
          data: d[key][k] || [],
        })),
      }), true);
    });
    // légende commune aux deux graphiques, en ligne sous les graphiques
    $("#age-legend").innerHTML = CAUSE_ORDER.map(k => `<span><i style="background:${CAUSE_COLOR[k]}"></i>${CAUSE_SHORT[k]}</span>`).join("");
    // treemap
    const tc = chart("cause-tree");
    $("#tree-title").textContent = t("f14.title_dyn", { c: name(STATE.focus), y });
    if (a.error) { tc.clear(); return; }
    tc.setOption(base({
      tooltip: { ...TOOLTIP, formatter: (p) => `<b>${term(p.name)}</b><br>${fmt(p.value, "big")} ${t("f14.deaths")} (${fmt(p.value / a.total_deaths * 100, 1)} %)` },
      series: [{
        type: "treemap", roam: false, nodeClick: false, breadcrumb: { show: false }, top: 0, left: 0, right: 0, bottom: 0,
        upperLabel: { show: true, height: 26, color: INK, fontSize: 14, fontWeight: 700, padding: [0, 2], formatter: (p) => CAUSE_SHORT[p.name] || p.name },
        label: { position: ["50%", "50%"], align: "center", verticalAlign: "middle", color: "#fff", textShadowColor: "rgba(0,0,0,0.55)", textShadowBlur: 3, overflow: "truncate", ellipsis: "…",
          formatter: (p) => { const nm = (LANG === "fr" && TREE_SHORT[p.name]) || term(p.name); const lines = nm.length > 12 ? nm.split(/\s+/) : [nm]; return lines.map(l => `{n|${l}}`).join("\n") + `\n{p|${fmt(p.value / a.total_deaths * 100, 1)} %}`; },
          rich: { n: { fontSize: 14, fontWeight: 600, color: "#fff", lineHeight: 19 }, p: { fontSize: 20, fontWeight: 700, color: "#fff", lineHeight: 26 } } },
        itemStyle: { borderColor: PAPER, borderWidth: 1, gapWidth: 1 },
        levels: [{ itemStyle: { borderWidth: 0, gapWidth: 3 } }, { itemStyle: { gapWidth: 2, borderColor: PAPER }, colorAlpha: [0.78, 1] }],
        data: a.tree.map(g => ({ ...g, itemStyle: { color: CAUSE_COLOR[g.name] },
          children: (g.children || []).map(c => {
            const sh = c.value / a.total_deaths * 100;
            if (sh < 3) return { ...c, label: { show: false } };   // petites cases : détail au survol
            if (sh >= 15) return { ...c, label: { rich: { n: { fontSize: 19, fontWeight: 600, color: "#fff", lineHeight: 24 }, p: { fontSize: 30, fontWeight: 700, color: "#fff", lineHeight: 36 } } } };
            return c;
          }) })),
      }],
    }), true);
  };
  ySel.onchange = draw;
  onFocusChange(draw);
  await draw();
}

// Libellés courts des causes dans les cases de la figure 1.4 (le survol garde le nom complet)
const TREE_SHORT = {
  "Maladies cardiovasculaires": "Maladies cardio-vasculaires",
  "Maladies respiratoires chroniques": "Respiratoires chroniques",
  "Maladies génito-urinaires": "Génito-urinaires",
  "Troubles endocriniens, sanguins, immunitaires": "Endocriniens",
  "Troubles mentaux & addictions": "Mental & addictions",
  "Maladies infectieuses & parasitaires": "Infectieuses",
  "Traumatismes non intentionnels": "Accidents",
  "Traumatismes intentionnels (violences, conflits)": "Violences",
  "Carences nutritionnelles": "Nutrition",
  "Maladies musculo-squelettiques": "Musculo-squelettiques",
  "Affections neurologiques": "Neurologiques",
  "Infections respiratoires": "Infections respiratoires",
};

// Pays suivi / comparé : leur cercle « pulse » (onde rouge foncé) pour attirer l'œil
const PULSE = { showEffectOn: "render", rippleEffect: { brushType: "stroke", scale: 3.4, period: 2.2, number: 3, color: "#8f2d1c" } };

// nuage de points bivarié générique
async function scatterFig({ id, srcId, x, y, year, logx = false, logy = false, xLabel, yLabel, interp }) {
  const d = await api(`/api/scatter?x=${x}&y=${y}&year=${year}&logx=${+logx}&logy=${+logy}`);
  const c = chart(id);
  const byReg = {};
  d.points.forEach(p => (byReg[p.region] ??= []).push(p));
  const hl = d.points.filter(p => p.code === STATE.focus || p.code === STATE.comp);
  c.setOption(base({
    legend: { ...LEGEND, icon: "circle", itemWidth: 8, itemHeight: 8, itemGap: 10, top: 0, textStyle: { ...LEGEND.textStyle, fontSize: 11 }, data: META.regions, formatter: REG },
    grid: { left: 56, right: 20, top: 66, bottom: 46 },
    tooltip: { ...TOOLTIP, formatter: (p) => p.data?.p ? `<b>${name(p.data.p.code)}</b> (${p.data.p.year})<br>${ind(x).label} : ${fmtVar(x, p.data.p.x)}<br>${ind(y).label} : ${fmtVar(y, p.data.p.y)}` : t("ols_line") },
    xAxis: { ...AXIS, type: logx ? "log" : "value", scale: !logx, name: xLabel || `${ind(x).label} (${ind(x).unit})`, nameLocation: "middle", nameGap: 30, axisLabel: { ...AXIS.axisLabel, formatter: (v) => fmt(v, "big") } },
    yAxis: { ...AXIS, type: logy ? "log" : "value", scale: !logy, name: yLabel || `${ind(y).label} (${ind(y).unit})`, nameLocation: "middle", nameGap: 40, axisLabel: { ...AXIS.axisLabel, formatter: (v) => fmt(v, "big") } },
    series: [
      ...META.regions.map(r => ({
        name: r, type: "scatter", symbolSize: 7, itemStyle: { color: REGION_COLOR[r], opacity: 0.8, borderColor: PAPER, borderWidth: 0.8 },
        data: (byReg[r] || []).map(p => ({ value: [p.x, p.y], p })),
      })),
      d.fit ? { name: t("fit"), type: "line", symbol: "none", silent: true, z: 5, lineStyle: { color: INK, width: 1.5 }, data: d.fit.line } : null,
      { name: "_hl", type: "effectScatter", ...PULSE, symbolSize: 11, z: 10, itemStyle: { color: "transparent", borderColor: INK, borderWidth: 2 },
        label: { show: true, position: "right", formatter: (p) => name(p.data.p.code), color: INK, fontWeight: 600, fontSize: 12 },
        data: hl.map(p => ({ value: [p.x, p.y], p })) },
    ].filter(Boolean),
  }), true);
  if (srcId && d.fit) {
    $("#" + srcId).innerHTML = `<b>${t("source")}</b> ${[...new Set([ind(x).src, ind(y).src])].join(" ; ")}. ` +
      t("scatter.src", { y: year, n: d.fit.n, r: fmt(d.fit.r, 2), r2: fmt(d.fit.r2, 2), p: d.fit.p < 0.001 ? "< " + fmt(0.001, 3) : "= " + fmt(d.fit.p, 3) }) +
      (interp ? ` ${interp(d.fit)}` : "");
  }
  return d;
}

async function imrFig() {
  const s = $("#imr-year");
  fillSelect(s, [2023, 2010, 2000, 1990, 1980, 1970].map(y => [y, y]), 2023);
  const draw = () => scatterFig({
    id: "imr-tfr", srcId: "imr-tfr-src", x: "imr", y: "tfr", year: s.value, logx: true,
    interp: (f) => t("f15.interp", { b: fmt(Math.abs(f.slope * Math.log(2)), 2) }),
  });
  s.onchange = draw; onFocusChange(draw); await draw();
}

async function eduFig() {
  const s = $("#edu-year"), v = $("#edu-var");
  const vars = ["tert_edu_gdp", "edu_exp_pub", "tert_enrol_f", "sec_enrol_f", "flfp"].filter(k => META.indicators[k]);
  fillSelect(v, vars.map(k => [k, ind(k).label]), vars[0]);
  fillSelect(s, [2022, 2020, 2015, 2010, 2005].map(y => [y, y]), 2022);
  const draw = () => {
    $("#edu-sub").textContent = t("f16.sub_dyn", { label: ind(v.value).label, unit: ind(v.value).unit });
    return scatterFig({ id: "edu-tfr", srcId: "edu-tfr-src", x: v.value, y: "tfr", year: s.value,
      interp: (f) => t("f16.interp", { b: fmt(f.slope, 2) }) });
  };
  s.onchange = v.onchange = draw; onFocusChange(draw); await draw();
}

// ================================================================ CHAPITRE 2
async function pyramidFig() {
  let data = null, med = {}, p65 = {}, pl = null;
  const load = async () => {
    const codes = `${STATE.focus},${STATE.comp}`;
    [data] = await Promise.all([api(`/api/pyramid?codes=${codes}`)]);
    const [m, s] = await Promise.all([api(`/api/series?var=median_age&codes=${codes}`), api(`/api/series?var=dep_old&codes=${codes}`)]);
    med = {}; p65 = {};
    m.series.forEach(se => (med[se.code] = Object.fromEntries(se.data)));
    s.series.forEach(se => (p65[se.code] = Object.fromEntries(se.data)));
  };
  const draw = (year) => {
    const codes = [STATE.focus, STATE.comp];
    let mx = 0;
    codes.forEach(c => { const f = data.data[c]?.[year]; if (f) mx = Math.max(mx, ...f.male, ...f.female); });
    mx = Math.ceil(mx * 1.05);
    codes.forEach((code, j) => {
      const c = chart(j ? "pyr-b" : "pyr-a");
      const f = data.data[code]?.[year];
      if (!f) { c.clear(); return; }
      c.setOption(base({
        animationDurationUpdate: 250,
        title: { text: name(code), subtext: t("f21.subtitle", { y: year, pop: fmt(f.total, "big"), m: fmt(med[code]?.[year], 1), d: fmt(p65[code]?.[year], 0) }),
          left: 0, top: 0, textStyle: { fontFamily: SERIF, fontSize: 17, color: INK }, subtextStyle: { color: INK3, fontSize: 11.5 } },
        legend: j === 0 ? { ...LEGEND, right: 0, top: 4, data: [t("men"), t("women")] } : undefined,
        grid: { left: 44, right: 12, top: 62, bottom: 26 },
        tooltip: { ...TOOLTIP, trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(0,0,0,0.04)" } },
          formatter: (ps) => `<b>${t("age_years", { a: ps[0].axisValue })}</b><br>` + ps.map(p => `${p.marker}${p.seriesName} : ${fmt(Math.abs(p.value), 2)} %`).join("<br>") },
        xAxis: { ...AXIS, type: "value", min: -mx, max: mx, axisLabel: { ...AXIS.axisLabel, formatter: (v) => Math.abs(v) + " %" } },
        yAxis: { ...AXIS, type: "category", data: data.labels, axisLabel: { ...AXIS.axisLabel, interval: 1 } },
        series: [
          { name: t("men"), type: "bar", stack: "p", barWidth: "86%", itemStyle: { color: SLOT[0] }, data: f.male.map(v => -v) },
          { name: t("women"), type: "bar", stack: "p", itemStyle: { color: SLOT[1] }, data: f.female },
        ],
      }), false);
    });
  };
  const setup = async () => {
    await load();
    const yrs = Object.keys(data.data[STATE.focus] || data.data[STATE.comp] || {}).map(Number);
    const y = pl ? pl.year : 2023;
    pl = player("pyr-player", yrs, yrs.includes(y) ? y : 2023, draw, 220);
  };
  onFocusChange(setup);
  await setup();
}

async function multiLine(id, varName, codes, colorOf, opts = {}) {
  const d = await api(`/api/series?var=${varName}&codes=${codes.join(",")}&from=${opts.from || 1960}&to=${opts.to || 2050}`);
  const c = chart(id);
  c.setOption(base({
    grid: { left: 48, right: 110, top: 18, bottom: 30 },
    tooltip: { ...TOOLTIP, trigger: "axis", axisPointer: { type: "line", lineStyle: { color: INK3 } }, valueFormatter: (v) => fmtVar(varName, v) },
    xAxis: { ...AXIS, type: "value", min: opts.from || 1960, max: opts.to || 2050, interval: 10, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, formatter: (v) => v } },
    yAxis: { ...AXIS, type: "value", scale: !!opts.scale, name: opts.yName, nameTextStyle: { ...AXIS.nameTextStyle, align: "left" } },
    series: d.series.map((s, k) => {
      const col = colorOf(s.code);
      const isF = s.code === STATE.focus;
      let mp;
      if (opts.peak && s.data.length) {
        const pk = s.data.reduce((a, b) => (b[1] > a[1] ? b : a));
        mp = { symbol: "circle", symbolSize: 8, itemStyle: { color: col, borderColor: PAPER, borderWidth: 2 }, label: { show: false }, data: [{ coord: pk, value: pk[0] }],
          tooltip: { formatter: () => t("f31.peak", { c: name(s.code), y: pk[0], v: fmt(pk[1], 1) }) } };
      }
      return {
        name: name(s.code), type: "line", symbol: "none", z: isF ? 5 : 3, data: s.data,
        lineStyle: { width: isF ? 2.6 : 1.8, color: col }, itemStyle: { color: col },
        endLabel: { show: true, formatter: name(s.code), color: INK2, fontSize: 11.5, fontWeight: isF ? 600 : 400, fontFamily: SANS },
        labelLayout: { moveOverlap: "shiftY" }, emphasis: { focus: "series" },
        markArea: k === 0 ? projectionArea(META.last_obs + 1, opts.to || 2050) : undefined,
        markLine: k === 0 && opts.refLine ? { silent: true, symbol: "none", lineStyle: { color: INK3, type: "solid", width: 1 }, label: { formatter: opts.refLine[1], color: INK3, fontSize: 11, position: "insideStartTop" }, data: [{ yAxis: opts.refLine[0] }] } : undefined,
        markPoint: mp,
      };
    }),
  }), true);
}

async function depFig() {
  const cs = chipSet("dep-chips", "dep-add", [STATE.focus, STATE.comp, "JPN", "KOR", "ITA", "DEU", "CHN", "USA"], (codes, color) =>
    multiLine("dep", "dep_old", codes, color, { yName: t("f22.y") }));
  onFocusChange(() => cs.ensure(STATE.focus));
}

async function crossoverFig() {
  const d = await api("/api/crossover");
  const c = chart("crossover");
  const regs = META.regions;
  const draw = () => {
    const rows = d.rows.filter(r => r.year && r.year <= 2050);
    const jitter = (code) => { let h = 0; for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) % 1000; return (h / 1000 - 0.5) * 0.6; };
    const pts = rows.map(r => ({ value: [r.year, regs.indexOf(r.region) + jitter(r.code)], r }));
    const hl = pts.filter(p => p.r.code === STATE.focus || p.r.code === STATE.comp);
    c.setOption(base({
      grid: { left: 160, right: 18, top: 10, bottom: 30 },
      tooltip: { ...TOOLTIP, formatter: (p) => `<b>${name(p.data.r.code)}</b><br>${t("f23.tip", { y: p.data.r.year })}` },
      xAxis: { ...AXIS, type: "value", min: 1960, max: 2050, interval: 10, axisLabel: { ...AXIS.axisLabel, formatter: (v) => v } },
      yAxis: { ...AXIS, type: "value", min: -0.5, max: regs.length - 0.5, inverse: true, splitLine: { show: false }, axisLabel: { show: false }, axisLine: { show: false } },
      series: [
        { type: "scatter", symbolSize: 8, itemStyle: { color: (p) => REGION_COLOR[p.data.r.region], opacity: 0.7, borderColor: PAPER, borderWidth: 1 }, data: pts,
          markArea: projectionArea(META.last_obs + 1, 2050) },
        { type: "effectScatter", ...PULSE, symbolSize: 12, z: 5, itemStyle: { color: "transparent", borderColor: INK, borderWidth: 2 },
          label: { show: true, position: "top", formatter: (p) => `${name(p.data.r.code)} ${p.data.r.year}`, color: INK, fontWeight: 600, fontSize: 11 }, data: hl },
      ],
    }), true);
    placeLabels();
  };
  // noms des régions positionnés en pixels : à recalculer quand le graphique change de taille
  const placeLabels = () => c.setOption({ graphic: regs.map((r, i) => ({ type: "text", left: 4, top: c.convertToPixel({ yAxisIndex: 0 }, i) - 8,
      style: { text: REG(r), fill: INK2, font: `11.5px ${SANS}`, width: 150, overflow: "break" } })) });
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(placeLabels)).observe(c.getDom());
  onFocusChange(draw); draw();
}

async function agingFig() {
  const d = await api("/api/aging_index");
  const c = chart("aging");
  const keys = [...META.regions, "Monde"];
  c.setOption(base({
    grid: { left: 44, right: 180, top: 14, bottom: 30 },
    tooltip: { ...TOOLTIP, trigger: "axis", valueFormatter: (v) => fmt(v, 0) + " " + t("f24.unit") },
    xAxis: { ...AXIS, type: "value", min: 1960, max: 2050, interval: 10, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, formatter: (v) => v } },
    yAxis: { ...AXIS, type: "value" },
    series: keys.filter(k => d.series[k]).map((k, i) => ({
      name: REG(k), type: "line", symbol: "none", data: d.series[k].filter(p => p[0] <= 2050),
      lineStyle: { width: k === "Monde" ? 2.8 : 1.6, color: k === "Monde" ? INK : REGION_COLOR[k] }, itemStyle: { color: k === "Monde" ? INK : REGION_COLOR[k] },
      endLabel: { show: true, formatter: REG(k), color: INK2, fontSize: 11, fontWeight: k === "Monde" ? 600 : 400 }, labelLayout: { moveOverlap: "shiftY" },
      emphasis: { focus: "series" },
      markArea: i === 0 ? projectionArea(META.last_obs + 1, 2050) : undefined,
      markLine: i === 0 ? { silent: true, symbol: "none", lineStyle: { color: INK3, type: "solid" }, label: { formatter: t("f24.ref"), color: INK3, fontSize: 11, position: "insideStartTop" }, data: [{ yAxis: 100 }] } : undefined,
    })),
  }));
}

async function europeFig() {
  const d = await api("/api/europe");
  const c = chart("europe");
  const draw = () => {
    const traj = d.traj[STATE.focus];
    const labelled = new Set(["LTU", STATE.focus, STATE.comp, ...[...d.last].sort((a, b) => b.y - a.y).slice(0, 3).map(r => r.code), ...[...d.last].sort((a, b) => a.y - b.y).slice(0, 2).map(r => r.code)]);
    c.setOption(base({
      grid: { left: 50, right: 24, top: 18, bottom: 46 },
      tooltip: { ...TOOLTIP, formatter: (p) => p.data?.r ? `<b>${name(p.data.r.code)}</b> (${p.data.r.year})<br>${t("f25.tip", { x: fmt(p.data.r.x, 1), y: fmt(p.data.r.y, 2) })}` : p.seriesName },
      xAxis: { ...AXIS, type: "value", scale: true, name: t("f25.x"), nameLocation: "middle", nameGap: 30 },
      yAxis: { ...AXIS, type: "value", name: t("f25.y"), nameLocation: "middle", nameGap: 36 },
      series: [
        { name: t("f25.countries"), type: "scatter", symbolSize: 9, itemStyle: { color: SLOT[0], opacity: 0.85, borderColor: PAPER, borderWidth: 1 },
          label: { show: true, position: "right", fontSize: 11, color: INK2, formatter: (p) => labelled.has(p.data.r.code) && !(traj && p.data.r.code === STATE.focus) ? name(p.data.r.code) : "" },
          data: d.last.map(r => ({ value: [r.x, r.y], r })) },
        d.fit ? { name: t("f25.fit"), type: "line", symbol: "none", silent: true, lineStyle: { color: INK3, width: 1.2 }, data: d.fit.line } : null,
        { name: "_hl", type: "effectScatter", ...PULSE, symbolSize: 13, z: 7, itemStyle: { color: "transparent", borderColor: INK, borderWidth: 2 },
          data: d.last.filter(r => r.code === STATE.focus || r.code === STATE.comp).map(r => ({ value: [r.x, r.y], r })) },
        traj ? { name: t("f25.traj", { c: name(STATE.focus) }), type: "line", z: 6, symbol: "circle", symbolSize: 5, lineStyle: { color: INK, width: 2 }, itemStyle: { color: INK },
          endLabel: { show: true, formatter: name(STATE.focus) + " 2022", color: INK, fontWeight: 600, fontSize: 11 },
          data: traj.map(p => ({ value: [p[0], p[1]], r: { name: name(STATE.focus), x: p[0], y: p[1], year: p[2], code: STATE.focus } })) } : null,
      ].filter(Boolean),
      graphic: traj ? [] : [{ type: "text", right: 30, top: 20, style: { text: t("f25.out", { c: name(STATE.focus) }), fill: INK3, font: `12px ${SANS}` } }],
    }), true);
  };
  onFocusChange(draw); draw();
}

// ================================================================ CHAPITRE 3
async function dividendFig() {
  const cs = chipSet("div-chips", "div-add", [STATE.focus, "KOR", "CHN", "IND", "NGA", "JPN", "BRA"], (codes, color) =>
    multiLine("dividend", "pop_1564_pct", codes, color, { peak: true, scale: true, yName: t("f31.y") }));
  onFocusChange(() => cs.ensure(STATE.focus));
}

async function windowsFig() {
  const d = await api("/api/windows");
  const c = chart("windows");
  const rows = d.rows.filter(r => r.start).reverse();
  const status = (r) => (r.end < META.last_obs ? t("f32.closed") : r.start > META.last_obs ? t("f32.future") : t("f32.open"));
  const SC = { [t("f32.closed")]: MUTED, [t("f32.open")]: SLOT[2], [t("f32.future")]: SLOT[1] };
  const series = Object.keys(SC).map(s => ({
    name: s, type: "custom", itemStyle: { color: SC[s] }, renderItem: (params, api_) => {
      const y = api_.coord([0, api_.value(0)])[1];
      const x0 = api_.coord([api_.value(1), 0])[0], x1 = api_.coord([api_.value(2) + 1, 0])[0];
      const h = api_.size([0, 1])[1] * 0.56;
      const peak = api_.coord([api_.value(3), 0])[0];
      return { type: "group", children: [
        { type: "rect", shape: { x: x0, y: y - h / 2, width: Math.max(2, x1 - x0), height: h, r: [0, api_.value(4) ? 0 : 2, api_.value(4) ? 0 : 2, 0] }, style: { fill: SC[s] } },
        { type: "rect", shape: { x: peak - 1, y: y - h / 2 - 2, width: 2, height: h + 4 }, style: { fill: INK } },
      ] };
    },
    encode: { x: [1, 2], y: 0 },
    data: rows.map((r, i) => status(r) === s ? [i, r.start, r.end, r.peak_year, r.open_end ? 1 : 0, r] : null).filter(Boolean),
  }));
  c.setOption(base({
    legend: { ...LEGEND, top: 0, data: Object.keys(SC) },
    grid: { left: 110, right: 14, top: 34, bottom: 28 },
    tooltip: { ...TOOLTIP, formatter: (p) => { const r = p.data[5]; return `<b>${name(r.code)}</b><br>` + t("f32.tip", { a: r.start === 1960 ? t("f32.before") : r.start, b: r.open_end ? t("f32.after") : r.end, p: r.peak_year, v: fmt(r.peak_share, 1) }); } },
    xAxis: { ...AXIS, type: "value", min: 1960, max: 2051, interval: 10, axisLabel: { ...AXIS.axisLabel, formatter: (v) => (v <= 2050 ? v : "") } },
    yAxis: { ...AXIS, type: "category", data: rows.map(r => r.code), splitLine: { show: false },
      axisLabel: { ...AXIS.axisLabel, fontSize: 11, formatter: (v) => (v === STATE.focus ? `{b|${name(v)}}` : name(v)), rich: { b: { fontWeight: 700, color: INK } } } },
    series: [...series, { type: "line", data: [], markLine: { silent: true, symbol: "none", lineStyle: { color: INK, width: 1 }, label: { formatter: t("today"), color: INK, fontSize: 11 }, data: [{ xAxis: META.last_obs }] } }],
  }));
  const nNone = d.rows.filter(r => !r.start).length;
  $("#windows-src").innerHTML = `<b>${t("source")}</b> ` + t("f32.src", { n: nNone });
}

// Figure 3.3 — « l'escalier » : les pays sont rangés en 5 groupes de même taille selon leur
// population de 15-64 ans ; pour chaque groupe, la barre donne la médiane (forces armées à gauche,
// publications à droite) et chaque point est un pays. Pays suivi / comparé : cercles pulsants nommés.
async function treemapFig() {
  const ca = chart("stair-army"), cp = chart("stair-pubs");
  let y = "2023", d = null;
  const QCOL = { army: "#b5523b", pubs: "#3b6fa8" };
  // position horizontale « dispersée » mais stable de chaque pays dans sa colonne
  const jit = (code) => { let h = 0; for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) % 997; return (h / 997 - 0.5) * 0.62; };
  const qLab = (i) => (i === 0 ? t("f33.q1") : i === 4 ? t("f33.q5") : "Q" + (i + 1));
  const unit = (k) => (k === "army" ? t("f33.soldiers") : t("f33.articles"));
  const num = (v) => (v >= 1e6 ? fmt(v / 1e6, 1) + " M" : v >= 1e4 ? fmt(v / 1e3, 0) + " k" : fmt(v, 0));
  const opt = (k, title, rho) => {
    const rows = d.rows, hl = rows.filter(r => r.code === STATE.focus || r.code === STATE.comp);
    const minV = Math.max(1, Math.min(...rows.map(r => r[k])) * 0.7), maxV = Math.max(...rows.map(r => r[k])) * 1.6;
    return base({
      title: [{ text: title, left: 0, top: 0, textStyle: { fontFamily: SERIF, fontSize: 15, color: INK } },
              { text: t("f33.rho", { r: fmt(rho, 2) }), right: 0, top: 2, textStyle: { fontFamily: SANS, fontSize: 12, color: INK3, fontWeight: 400 } }],
      grid: { left: 52, right: 10, top: 40, bottom: 44 },
      tooltip: { ...TOOLTIP, trigger: "item", formatter: (p) => {
        if (p.seriesName === "_med") { const g = d.groups[p.data[0]]; return t("f33.grp", { q: g.q + 1, a: fmt(g.pop_min / 1e6, 1), b: fmt(g.pop_max / 1e6, 0), m: num(g[k]) + " " + unit(k) }); }
        const r = p.data.r; return `<b>${name(r.code)}</b><br>${fmt(r.pop / 1e6, 1)} ${t("f33.pop15")}<br>${num(r[k])} ${unit(k)}`; } },
      // axe numérique (positions des points dispersés) + axe de catégories superposé pour les libellés des groupes
      xAxis: [
        { type: "value", min: -0.5, max: 4.5, show: false },
        { type: "category", position: "bottom", data: [0, 1, 2, 3, 4].map(i => qLab(i).replace(" ", "\n")), axisTick: { show: false },
          axisLine: { lineStyle: { color: RULE } }, axisLabel: { color: INK2, fontSize: 11, lineHeight: 13, interval: 0 } },
      ],
      yAxis: { type: "log", min: minV, max: maxV, logBase: 10, splitLine: { lineStyle: { color: RULE2 } }, axisLine: { show: false },
        axisLabel: { color: INK3, fontSize: 11, showMinLabel: false, showMaxLabel: false, formatter: (v) => num(v) } },
      series: [
        { name: "_med", type: "bar", barWidth: "62%", z: 1,
          data: d.groups.map(g => ({ value: [g.q, g[k]], itemStyle: { color: QCOL[k], opacity: 0.22 + g.q * 0.13, borderRadius: [2, 2, 0, 0] } })),
          markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: QCOL[k], width: 2.5, type: "solid" },
            data: d.groups.map(g => [{ coord: [g.q - 0.31, g[k]] }, { coord: [g.q + 0.31, g[k]] }]) } },
        { name: "_pays", type: "scatter", z: 3, symbolSize: 6, itemStyle: { color: INK, opacity: 0.5 },
          emphasis: { scale: 1.8, itemStyle: { opacity: 1 } },
          data: rows.map(r => ({ value: [r.q + jit(r.code), r[k]], r })) },
        { name: "_hl", type: "effectScatter", ...PULSE, z: 5, symbolSize: 11,
          itemStyle: { color: "#8f2d1c", borderColor: PAPER, borderWidth: 1.5 },
          label: { show: true, position: "right", distance: 6, color: INK, fontWeight: 600, fontSize: 12,
            backgroundColor: "rgba(246,243,236,.85)", padding: [2, 5], formatter: (p) => name(p.data.r.code) },
          data: hl.map(r => ({ value: [r.q + jit(r.code), r[k]], r })) },
      ],
    });
  };
  const draw = async () => {
    d = await api(`/api/size_power?year=${y}`);
    ca.setOption(opt("army", t("f33.army"), d.rho.armed_forces), true);
    cp.setOption(opt("pubs", t("f33.pubs"), d.rho.publications), true);
    const f = d.rows.find(r => r.code === STATE.focus), c2 = d.rows.find(r => r.code === STATE.comp);
    const line = (r) => r ? `<b>${name(r.code)}</b> : ${r.q === 0 || r.q === 4 ? qLab(r.q).toLowerCase() : qLab(r.q)} (${fmt(r.pop / 1e6, 1)} ${t("f33.pop15")})` : "";
    $("#stair-info").innerHTML = [line(f), line(c2)].filter(Boolean).join(" · ");
    $("#tm-src").innerHTML = `<b>${t("source")}</b> ${t("f33.src2", { n: d.n })}`;
  };
  segmented("tm-year", (x) => { y = x; draw(); });
  onFocusChange(draw);
  await draw();
}

async function armyFig() {
  const s = $("#army-year");
  fillSelect(s, [2020, 2015, 2010, 2000, 1990].map(y => [y, y]), 2020);
  const draw = () => scatterFig({ id: "army", srcId: "army-src", x: "pop_2044", y: "armed_forces", year: s.value, logx: true, logy: true,
    xLabel: ind("pop_2044").label, yLabel: ind("armed_forces").label,
    interp: (f) => t("f34.interp", { b: fmt((Math.pow(1.1, f.slope) - 1) * 100, 1) }) });
  s.onchange = draw; onFocusChange(draw); await draw();
}

async function scienceFig() {
  const s = $("#sci-year");
  fillSelect(s, [2022, 2020, 2015, 2010, 2000].map(y => [y, y]), 2022);
  const draw = () => scatterFig({ id: "science", srcId: "sci-src", x: "pop_2044", y: "publications", year: s.value, logx: true, logy: true,
    xLabel: ind("pop_2044").label, yLabel: ind("publications").label,
    interp: (f) => t("f35.interp", { b: fmt(f.slope, 2) }) });
  s.onchange = draw; onFocusChange(draw); await draw();
}

async function migrationFig() {
  await loadWorld();
  const cm = chart("mig-map"), cb = chart("mig-bars");
  keepMapFit(cm);
  const yrs = []; for (let y = 1990; y <= META.last_obs; y++) yrs.push(y);
  const draw = async (year) => {
    const [m, b] = await Promise.all([api(`/api/map?var=net_mig_rate&year=${year}`), api(`/api/migration?year=${year}`)]);
    cm.setOption(mapOption(m, { divMax: 10, fit: mapFit(cm) }), true);   // carte entière, non déformée
    const bars = [...b.bars].sort((x, y) => x.net - y.net);
    cb.setOption(base({
      grid: { left: 118, right: 30, top: 8, bottom: 26 },
      tooltip: { ...TOOLTIP, formatter: (p) => `<b>${name(p.data.raw.code)}</b><br>${t("f36.tip", { n: fmt(p.data.raw.net, "big"), r: fmt(p.data.raw.rate, 1) })}` },
      xAxis: { ...AXIS, type: "value", axisLabel: { ...AXIS.axisLabel, formatter: (v) => fmt(v, "big") } },
      yAxis: { ...AXIS, type: "category", data: bars.map(r => name(r.code)), axisLabel: { ...AXIS.axisLabel, fontSize: 11 }, splitLine: { show: false } },
      series: [{ type: "bar", barWidth: "62%", data: bars.map(r => ({ value: r.net, raw: r, itemStyle: { color: r.net >= 0 ? SLOT[0] : SLOT[7], borderRadius: r.net >= 0 ? [0, 2, 2, 0] : [2, 0, 0, 2] } })) }],
    }), true);
  };
  player("mig-player", yrs, yrs[0], draw, 320, { 2013: 15000 });   // chrono au début ; arrêt de 15 s sur 2013 (crise syrienne)
}

// ================================================================ MODÈLES
const INTERP = (id, b) => {
  const tpl = INTERP_T[LANG]?.[id] ?? INTERP_T.fr[id];
  if (!tpl) return "";
  const vals = { m1: fmt(b, 2), m2: fmt(b * Math.log(2), 2), m2b: fmt(b, 2), m3: fmt(b, 2), m4: fmt(b, 3) };
  return tpl.replace("{b}", vals[id] ?? fmt(b, 2)).replace("{e}", fmt((Math.pow(1.1, b) - 1) * 100, 1));
};
let STORY = null;
const FE_LAB = new Proxy({}, { get: (_, k) => t("fe_lab." + k) });
const specT = (s) => t("spec." + s);
const verdictT = (v) => t("verdict." + v);

function robChart(el, rob, compact) {
  const c = echarts.init(el);
  if (window.ResizeObserver) new ResizeObserver(() => c.resize()).observe(el);
  const ok = rob.filter(r => r.coef !== undefined);
  c.setOption(base({
    animation: false,
    grid: compact ? { left: 4, right: 4, top: 4, bottom: 4, containLabel: false } : { left: 200, right: 20, top: 10, bottom: 30 },
    tooltip: { ...TOOLTIP, formatter: (p) => { const r = ok[p.dataIndex]; return r ? `<b>${specT(r.spec)}</b><br>` + t("rob.tip", { b: fmt(r.coef, 3), lo: fmt(r.lo, 3), hi: fmt(r.hi, 3), p: fmt(r.p, 3), n: r.n }) : ""; } },
    xAxis: { ...AXIS, type: "value", scale: true, show: !compact, splitLine: { show: !compact, lineStyle: { color: RULE2 } } },
    yAxis: { ...AXIS, type: "category", inverse: true, data: ok.map(r => specT(r.spec)), show: !compact, splitLine: { show: false } },
    series: [
      { type: "custom", renderItem: (params, a) => {
        const lo = a.coord([a.value(1), a.value(0)]), hi = a.coord([a.value(2), a.value(0)]);
        return { type: "line", shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style: { stroke: INK3, lineWidth: 1.5 } };
      }, encode: { x: [1, 2], y: 0 }, data: ok.map((r, i) => [i, r.lo, r.hi]) },
      { type: "scatter", symbolSize: compact ? 7 : 9, data: ok.map((r, i) => ({ value: [r.coef, i], itemStyle: { color: r.p < 0.1 ? INK : CARD, borderColor: INK, borderWidth: 1.5 } })),
        markLine: { silent: true, symbol: "none", lineStyle: { color: "#a8402c", width: 1 }, label: { show: false }, data: [{ xAxis: 0 }] } },
    ],
  }));
  return c;
}

async function storyModels() {
  const d = await api("/api/story_models");
  STORY = Object.fromEntries(d.models.map(m => [m.id, m]));
  $$(".model-note").forEach(el => {
    const m = STORY[el.dataset.model]; if (!m) return;
    const v = m.verdict;
    const [title, question] = modelT(m.id);
    el.innerHTML = `<div>
      <div class="k">${t("note.k")} · ${title}<span class="badge ${v.label}">${verdictT(v.label)}</span></div>
      <div class="q">${question}</div>
      <p>${INTERP(m.id, m.coef.coef)} <span style="color:var(--ink-3)">${t("note.meta", { b: fmt(m.coef.coef, 3), st: stars(m.coef.p), p: fmt(m.coef.p, 3), fe: FE_LAB[m.spec.fe], per: m.spec.period > 1 ? t("note.per5") : "", n: m.n, g: m.groups, y0: m.spec.years[0], y1: m.spec.years[1], h: v.hits, t: v.total })}</span>
      <a class="go" href="#lab" data-open="${m.id}">${t("note.open")}</a></p></div>
      <div><div class="k" style="margin-bottom:4px">${t("note.rob")}</div><div class="mini"></div></div>`;
    robChart($(".mini", el), m.robustness, true);
  });
  document.addEventListener("click", (e) => { const a = e.target.closest("[data-open]"); if (a) loadPreset(a.dataset.open); });
  drawChain();
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(drawChain)).observe($("#chain"));
}

function drawChain() {
  const svg = $("#chain");
  // en plein écran, le schéma s'étire en hauteur (écarts verticaux ×ky, jusqu'à ×1,7)
  const ky = Math.min(1.7, Math.max(1, (svg.clientHeight || 360) / 360));
  const W = svg.clientWidth || 1180, H = Math.round(360 * ky);
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const col = (i) => 20 + i * (W - 200) / 3;
  const row = (y) => Math.round(y * ky);
  const N = {
    sante: [col(0), row(50)], imr: [col(0), row(150)], edu: [col(0), row(250)], le: [col(1), row(50)], tfr: [col(1), row(200)],
    old: [col(2), row(50)], wa: [col(2), row(170)], young: [col(2), row(290)], ltc: [col(3), row(50)], gdp: [col(3), row(150)], army: [col(3), row(240)], sci: [col(3), row(320)],
  };
  Object.keys(N).forEach(k => N[k].push(t("chain." + k)));
  const BW = 168, BH = 34;
  const E = [
    ["sante", "le", "m1"], ["imr", "tfr", "m2"], ["edu", "tfr", "m2b"], ["le", "old", null], ["tfr", "old", null], ["tfr", "wa", null], ["tfr", "young", null],
    ["old", "ltc", "m4"], ["wa", "gdp", "m3"], ["young", "army", "m6"], ["young", "sci", "m5"],
  ];
  let s = `<defs>${["Robuste", "Modéré", "Fragile", "meca"].map(k => `<marker id="ar-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${VERDICT_COLOR[k] || MUTED}"/></marker>`).join("")}</defs>`;
  E.forEach(([a, b, m]) => {
    const A = N[a], B = N[b];
    const x1 = A[0] + BW, y1 = A[1], x2 = B[0] - 4, y2 = B[1];
    const mm = m && STORY?.[m];
    const k = mm ? mm.verdict.label : "meca";
    const colr = VERDICT_COLOR[k] || MUTED;
    const w = mm ? (k === "Robuste" ? 3 : k === "Modéré" ? 2 : 1.3) : 1.2;
    const mx = (x1 + x2) / 2;
    s += `<g class="edge" ${m ? `data-open="${m}"` : ""}><path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${colr}" stroke-width="${w}" ${mm ? "" : 'stroke-dasharray="4 4"'} marker-end="url(#ar-${k})"/>`;
    if (mm) s += `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="transparent" stroke-width="14"/><text x="${mx}" y="${(y1 + y2) / 2 - 6}" text-anchor="middle" font-size="11.5" fill="${colr}" font-weight="600" paint-order="stroke" stroke="${PAPER}" stroke-width="4">β = ${fmt(mm.coef.coef, 2)}${stars(mm.coef.p)} · ${verdictT(k)}</text>`;
    s += `</g>`;
  });
  Object.values(N).forEach(([x, y, lab]) => {
    s += `<g><rect x="${x}" y="${y - BH / 2}" width="${BW}" height="${BH}" fill="${CARD}" stroke="${INK}" stroke-width="1"/><text x="${x + BW / 2}" y="${y + 4}" text-anchor="middle" font-size="12.5" fill="${INK}">${lab}</text></g>`;
  });
  const lg = ["Robuste", "Modéré", "Fragile", "meca"].map(k => [k, t("chain.l." + k)]);
  lg.forEach(([k, l], i) => { s += `<g transform="translate(${20 + i * 190},${H - 6})"><line x1="0" y1="-4" x2="22" y2="-4" stroke="${VERDICT_COLOR[k] || MUTED}" stroke-width="2.5" ${k === "meca" ? 'stroke-dasharray="4 4"' : ""}/><text x="28" y="0" font-size="11" fill="${INK3}">${l}</text></g>`; });
  svg.innerHTML = s;
}
addEventListener("resize", () => STORY && drawChain());

// ================================================================ LABORATOIRE
const LAB_VARS = ["life_exp", "tfr", "imr", "log_imr", "health_exp_gdp", "edu_exp_pub", "tert_edu_gdp", "log_gdp_pc", "gdp_pc_growth",
  "urban_pct", "median_age", "pop_65_pct", "pop_1564_pct", "pop_2044_pct", "dep_old", "wa_gap", "net_mig_rate", "rd_gdp", "researchers_pm",
  "log_publications", "log_pop_2044", "log_armed", "armed_per_1000", "ltc_gdp", "pop65_eu", "tert_enrol_f", "sec_enrol_f", "flfp", "mil_exp_gdp"];

function loadPreset(id) {
  const m = META.models.find(x => x.id === id); if (!m) return;
  $("#lab-y").value = m.y;
  $$("#lab-xs input").forEach(i => (i.checked = m.xs.includes(i.value)));
  syncFocus(m.focus);
  $("#lab-fe").value = m.fe; $("#lab-period").value = m.period; $("#lab-lag").value = m.lag;
  $("#lab-y0").value = m.years[0]; $("#lab-y1").value = m.years[1];
  runLab();
}
function syncFocus(pref) {
  const xs = $$("#lab-xs input:checked").map(i => i.value);
  fillSelect($("#lab-focus"), xs.map(x => [x, ind(x).label]), xs.includes(pref) ? pref : xs[0]);
}

async function labFig() {
  const vars = LAB_VARS.filter(v => META.indicators[v]);
  fillSelect($("#lab-y"), vars.map(v => [v, ind(v).label]), "tfr");
  $("#lab-xs").innerHTML = vars.map(v => `<label><input type="checkbox" value="${v}">${ind(v).label}</label>`).join("");
  $("#lab-xs").addEventListener("change", () => syncFocus($("#lab-focus").value));
  $("#presets").innerHTML = `<span style="font-size:12px;color:var(--ink-3);align-self:center">${t("lab.presets")}</span>` + META.models.map(m => `<button data-open="${m.id}">${modelT(m.id)[0]}</button>`).join("");
  // « Estimer » (dans « Plus de spécifications ») : on remonte aux résultats, juste sous les modèles du récit
  $("#lab-run").onclick = () => { $("#presets").scrollIntoView({ behavior: "smooth", block: "start" }); runLab(); };
  loadPreset("m2");
}

async function runLab() {
  const q = {
    y: $("#lab-y").value, xs: $$("#lab-xs input:checked").map(i => i.value), focus: $("#lab-focus").value,
    fe: $("#lab-fe").value, period: +$("#lab-period").value, lag: +$("#lab-lag").value, years: [+$("#lab-y0").value, +$("#lab-y1").value],
  };
  const out = $("#lab-verdict");
  if (!q.xs.length) { out.innerHTML = `<span class="error">${t("err.no_x")}</span>`; return; }
  out.parentElement.classList.add("loading");
  const r = await api("/api/model", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(q) });
  out.parentElement.classList.remove("loading");
  if (r.error) { out.innerHTML = `<span class="error">${I18N.fr["err." + r.error] ? t("err." + r.error, { n: r.n }) : t("err.generic")}</span>`; $("#lab-table").innerHTML = ""; return; }
  const fc = r.coefs.find(c => c.var === r.focus);
  const sig = fc.p < 0.1;
  out.innerHTML = t("lab.verdict", { s: sig ? t("lab.sig") : t("lab.nosig"), x: ind(r.focus).label, y: ind(r.y).label, b: fmt(fc.coef, 3), st: stars(fc.p), lo: fmt(fc.lo, 3), hi: fmt(fc.hi, 3) }) +
    ` <span class="badge ${r.verdict.label}">${verdictT(r.verdict.label)}</span> <span style="font-size:13px;color:var(--ink-3)">${t("lab.concord", { h: r.verdict.hits, t: r.verdict.total })}</span>`;
  const row = (c) => `<tr class="${c.var === r.focus ? "focus" : ""}"><td>${c.var === "Constante" ? t("lab.const") : ind(c.var).label}</td><td>${fmt(c.coef, 4)}<sup>${stars(c.p)}</sup></td><td>${fmt(c.se, 4)}</td><td>${fmt(c.t, 2)}</td><td>${c.p < 0.001 ? "<" + fmt(0.001, 3) : fmt(c.p, 3)}</td><td>${c.vif ? fmt(c.vif, 1) : ""}</td></tr>`;
  $("#lab-table").innerHTML = `<thead><tr>${t("lab.th").map(h => `<th>${h}</th>`).join("")}</tr></thead>
    <tbody>${r.coefs.map(row).join("")}</tbody>
    <tfoot><tr><td colspan="6">${t("lab.foot", { y: ind(r.y).label, fe: FE_LAB[r.fe], per: r.period > 1 ? t("lab.per5") : "", lag: r.lag ? t("lab.lagged", { l: r.lag }) : "", n: r.n, g: r.groups, y0: r.years[0], y1: r.years[1], w: r.fe === "none" ? "" : t("lab.within"), r2: fmt(r.r2, 3) })}</td></tr></tfoot>`;

  const rob = chart("lab-rob"); rob.dispose(); delete charts["lab-rob"];
  charts["lab-rob"] = robChart($("#lab-rob"), r.robustness, false);

  const p = chart("lab-partial");
  const xs = r.partial.map(d => d.x);
  const xr = [Math.min(...xs), Math.max(...xs)];
  p.setOption(base({
    grid: { left: 54, right: 16, top: 12, bottom: 44 },
    tooltip: { ...TOOLTIP, formatter: (q) => q.data?.d ? `<b>${name(q.data.d.code)}</b> · ${q.data.d.year}<br>${t("lab.xres")} : ${fmt(q.data.d.x, 3)}<br>${t("lab.yres")} : ${fmt(q.data.d.y, 3)}` : t("lab.slope") },
    xAxis: { ...AXIS, type: "value", scale: true, name: `${ind(r.focus).label} ${t("lab.residual")}`, nameLocation: "middle", nameGap: 28 },
    yAxis: { ...AXIS, type: "value", scale: true, name: `${ind(r.y).label} ${t("lab.residual")}`, nameLocation: "middle", nameGap: 38 },
    series: [
      { type: "scatter", symbolSize: 4, itemStyle: { color: SLOT[0], opacity: 0.45 }, data: r.partial.map(d => ({ value: [d.x, d.y], d, itemStyle: d.code === STATE.focus ? { color: INK, opacity: 1 } : undefined, symbolSize: d.code === STATE.focus ? 7 : 4 })) },
      { type: "line", symbol: "none", silent: true, lineStyle: { color: INK, width: 2 }, data: [[xr[0], xr[0] * r.focus_slope], [xr[1], xr[1] * r.focus_slope]] },
    ],
  }), true);

  const e = chart("lab-resid");
  e.setOption(base({
    grid: { left: 54, right: 16, top: 12, bottom: 44 },
    tooltip: { show: false },
    xAxis: { ...AXIS, type: "value", scale: true, name: t("lab.fitted"), nameLocation: "middle", nameGap: 28 },
    yAxis: { ...AXIS, type: "value", scale: true, name: t("lab.residuals"), nameLocation: "middle", nameGap: 38 },
    series: [{ type: "scatter", symbolSize: 4, itemStyle: { color: INK3, opacity: 0.4 }, data: r.resid.map(d => [d.x, d.y]),
      markLine: { silent: true, symbol: "none", lineStyle: { color: "#a8402c" }, label: { show: false }, data: [{ yAxis: 0 }] } }],
  }), true);
}

// ================================================================ SYNTHÈSE
const LOGVARS = new Set(["gdp_pc", "researchers_pm", "armed_per_1000", "imr"]);
let PROFILE_COL = [INK, "#8f2d1c"];
async function profileFig() {
  const c = chart("profile");
  const draw = async () => {
    const d = await api(`/api/profile?code=${STATE.focus}`);
    $("#profile-title").textContent = t("syn.h2_dyn", { c: name(STATE.focus) });
    // couleurs = couleur de la région de chaque pays (même code que le reste du dashboard) ;
    // si les deux pays sont de la même région, le pays comparé passe en rouge foncé
    const regOf = (code) => (META.countries.find(c => c.code === code) || {}).region;
    const fCol = REGION_COLOR[regOf(STATE.focus)] || INK;
    let cCol = REGION_COLOR[regOf(STATE.comp)] || "#8f2d1c";
    if (cCol === fCol) cCol = "#8f2d1c";
    PROFILE_COL = [fCol, cCol];
    const rows = d.rows;
    const tf = (v, x) => (LOGVARS.has(v) ? Math.log(Math.max(x, 1e-3)) : x);
    // abscisse = centile du pays parmi tous les pays (0 = valeur la plus faible, 100 = la plus élevée),
    // lu sur la règle graduée sous le graphique
    const scale = rows.map(r => {
      const vals = r.all.map(a => a[0]).filter(Number.isFinite).sort((a, b) => a - b), n = vals.length;
      const below = (x) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] < x) lo = m + 1; else hi = m; } return lo; };
      const atOrBelow = (x) => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (vals[m] <= x) lo = m + 1; else hi = m; } return lo; };
      return (x) => (n > 1 ? ((below(x) + atOrBelow(x)) / 2 - 0.5) / (n - 1) * 100 : 50);
    });
    const jitter = (code) => { let h = 7; for (const ch of code) h = (h * 33 + ch.charCodeAt(0)) % 997; return (h / 997 - 0.5) * 0.5; };
    const pts = [], me = [], cmp = [], med = [];
    rows.forEach((r, i) => {
      r.all.forEach(([x, code]) => { if (code !== STATE.focus && code !== STATE.comp) pts.push({ value: [scale[i](x), i + jitter(code)], info: [r.var, x, code] }); });
      med.push([[scale[i](r.median), i - 0.35], [scale[i](r.median), i + 0.35]]);
      // pays comparé : sa valeur figure dans la distribution de tous les pays ; centile calculé de la même façon que pour le pays suivi
      const cv = r.all.find(a => a[1] === STATE.comp);
      r.cpct = cv ? Math.max(1, (r.all.filter(a => a[0] < cv[0]).length / r.all.length) * 100) : null;
      const fx = r.value !== null ? scale[i](r.value) : null, cx = cv ? scale[i](cv[0]) : null;
      // étiquettes de part et d'autre pour qu'elles ne se chevauchent pas
      const fRight = cx === null || fx === null || fx >= cx;
      // près des bords, l'étiquette passe toujours vers l'intérieur
      const side = (x, right) => (x > 88 ? "left" : x < 8 ? "right" : right ? "right" : "left");
      if (r.value !== null) me.push({ value: [fx, i], info: [r.var, r.value, STATE.focus, r.pct, r.year], label: { position: side(fx, fRight) } });
      if (cv) cmp.push({ value: [cx, i], info: [r.var, cv[0], STATE.comp, r.cpct, r.year], label: { position: side(cx, !fRight) } });
    });
    c.setOption(base({
      grid: { left: 290, right: 40, top: 44, bottom: 78 },
      legend: { show: true, top: 4, right: 40, itemGap: 22, itemWidth: 12, itemHeight: 12, textStyle: { color: INK2, fontSize: 13 },
        data: [{ name: name(STATE.focus), icon: "circle" }, { name: name(STATE.comp), icon: "circle" }, { name: t("f51.others"), icon: "circle" }], selectedMode: false },
      tooltip: { ...TOOLTIP, formatter: (p) => { const [v, x, code, pct, yr] = p.data.info || []; return v ? `<b>${name(code)}</b><br>${ind(v).label} : ${fmtVar(v, x)} ${ind(v).unit}${pct !== undefined ? `<br>${t("f51.tip", { p: fmt(pct, 0), y: yr })}` : ""}` : ""; } },
      xAxis: { ...AXIS, type: "value", min: 0, max: 100, axisLine: { show: false }, axisTick: { show: false }, axisLabel: { show: false }, splitLine: { show: false } },
      yAxis: { ...AXIS, type: "value", min: -0.5, max: rows.length - 0.5, inverse: true, splitLine: { show: false }, axisLabel: { show: false } },
      series: [
        { name: t("f51.others"), type: "scatter", symbolSize: 5, silent: false, itemStyle: { color: MUTED, opacity: 0.8 }, data: pts },
        ...med.map(seg => ({ type: "line", symbol: "none", silent: true, lineStyle: { color: INK3, width: 1.5 }, data: seg })),
        { name: name(STATE.focus), type: "effectScatter", ...PULSE, rippleEffect: { ...PULSE.rippleEffect, color: fCol }, symbolSize: 13, z: 10, itemStyle: { color: fCol, borderColor: PAPER, borderWidth: 2 }, data: me, label: { show: false } },
        { name: name(STATE.comp), type: "effectScatter", ...PULSE, rippleEffect: { ...PULSE.rippleEffect, color: cCol }, symbolSize: 12, z: 9, itemStyle: { color: cCol, borderColor: PAPER, borderWidth: 2 }, data: cmp, label: { show: false } },
      ],
    }), true);
    lastRows = rows;
    placeLabels();
  };
  // libellés placés en pixels : recalculés quand la figure change de taille (plein écran, fenêtre…)
  let lastRows = null;
  const placeLabels = () => {
    const rows = lastRows; if (!rows) return;
    const yPix = (i) => c.convertToPixel({ yAxisIndex: 0 }, i);
    c.setOption({ graphic: rows.flatMap((r, i) => [
      { type: "text", left: 0, top: yPix(i) - 16, style: { text: ind(r.var).label, fill: INK, font: `600 12.5px ${SANS}` } },
      { type: "text", left: 0, top: yPix(i) + 1, style: { text: ind(r.var).unit, fill: INK3, font: `11.5px ${SANS}` } },
      { type: "line", shape: { x1: 0, x2: c.getWidth(), y1: yPix(i) + 0.5 * (yPix(1) - yPix(0)), y2: yPix(i) + 0.5 * (yPix(1) - yPix(0)) }, style: { stroke: RULE2 }, silent: true },
    ]).concat(centileRule()) });
  };
  // règle graduée des centiles : barre en dégradé, graduations tous les 10, repères 0 / 25 / médiane / 75 / 100
  const centileRule = () => {
    const xp = (v) => c.convertToPixel({ xAxisIndex: 0 }, v), y = c.getHeight() - 56, x0 = xp(0), x1 = xp(100);
    const out = [
      { type: "rect", silent: true, shape: { x: x0, y, width: x1 - x0, height: 8, r: 4 },
        style: { fill: { type: "linear", x: 0, y: 0, x2: 1, y2: 0, colorStops: [{ offset: 0, color: "#ece6d8" }, { offset: 1, color: INK2 }] } } },
      { type: "text", silent: true, left: 0, top: y - 3, style: { text: t("f51.rule"), fill: INK, font: `600 12.5px ${SANS}` } },
      { type: "text", silent: true, left: 0, top: y + 14, style: { text: t("f51.rule2"), fill: INK3, font: `11.5px ${SANS}` } },
    ];
    for (let v = 0; v <= 100; v += 10) {
      out.push({ type: "line", silent: true, shape: { x1: xp(v), x2: xp(v), y1: y + 10, y2: y + (v % 50 === 0 ? 18 : 15) }, style: { stroke: INK3, lineWidth: 1 } });
    }
    [0, 25, 50, 75, 100].forEach(v => {
      if (v % 50) out.push({ type: "line", silent: true, shape: { x1: xp(v), x2: xp(v), y1: y + 10, y2: y + 18 }, style: { stroke: INK3, lineWidth: 1 } });
      out.push({ type: "text", silent: true, x: xp(v), y: y + 21, style: { text: v === 50 ? t("f51.median") : v === 0 ? "0" : t("f51.cent", { p: v }), fill: v === 50 ? INK : INK2, font: `${v === 50 ? 600 : 400} 12px ${SANS}`, align: "center" } });
    });
    out.push({ type: "text", silent: true, x: x0, y: y - 16, style: { text: "← " + t("f51.low"), fill: INK3, font: `11.5px ${SANS}`, align: "left" } });
    out.push({ type: "text", silent: true, x: x1, y: y - 16, style: { text: t("f51.high") + " →", fill: INK3, font: `11.5px ${SANS}`, align: "right" } });
    return out;
  };
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(placeLabels)).observe(c.getDom());
  onFocusChange(draw);
  await draw();
}

boot();
