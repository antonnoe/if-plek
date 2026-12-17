'use strict';
// Pure logica voor /api/vastgoed, los van het netwerk.

function parseCsv(tekst) {
  const rijen = [];
  let rij = [], veld = '', inQ = false;
  const s = String(tekst || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { veld += '"'; i++; } else inQ = false; }
      else veld += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { rij.push(veld); veld = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      rij.push(veld); veld = '';
      rijen.push(rij); rij = [];
    } else veld += c;
  }
  if (veld !== '' || rij.length) { rij.push(veld); rijen.push(rij); }
  return rijen.filter((r) => r.some((v) => v.trim() !== ''));
}

function normaliseerUrl(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  s = s.replace(/&amp;/g, '&').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\/\//, '');
  s = s.split('#')[0].split('?')[0].replace(/^www\./i, '').replace(/\/+$/, '');
  return s.toLowerCase();
}

function linksUitHtml(html) {
  const set = new Set();
  const re = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const n = normaliseerUrl(m[1] != null ? m[1] : m[2]);
    if (n) set.add(n);
  }
  return set;
}

const OPVRAGEN = 'Opvragen bij de verkoper';

function fmtGetal(n) {
  return '€ ' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function prijsGetal(tekst) {
  const m = String(tekst).trim().match(/^€?\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:\s*k\.?\s?k\.?)?$/i);
  return m ? parseInt(m[1].replace(/\./g, ''), 10) : null;
}

function formatteerPrijs(ruw) {
  const t = String(ruw == null ? '' : ruw).trim();
  if (!t) return { prijsTekst: OPVRAGEN, prijs: null };
  const kaal = t.replace(/^€\s*/, '');
  if (/^(\d{1,3}(\.\d{3})+|\d+)$/.test(kaal)) {
    const n = parseInt(kaal.replace(/\./g, ''), 10);
    return { prijsTekst: fmtGetal(n), prijs: n };
  }
  return { prijsTekst: t, prijs: prijsGetal(t) };
}

function parseDatum(d) {
  const m = String(d || '').trim().match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?!\d)/);
  if (!m) return null;
  const dag = +m[1], mnd = +m[2], jaar = +m[3];
  const dt = new Date(Date.UTC(jaar, mnd - 1, dag));
  if (dt.getUTCFullYear() !== jaar || dt.getUTCMonth() !== mnd - 1 || dt.getUTCDate() !== dag) return null;
  const p = (x) => String(x).padStart(2, '0');
  return { datum: dag + '-' + mnd + '-' + jaar, datumISO: jaar + '-' + p(mnd) + '-' + p(dag) };
}

// Nieuwe advertenties op het nieuwe platform schrijven de maand uit: "1 december 2026".
const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
function parseDatumTekst(d) {
  const m = String(d || '').trim().match(/^(\d{1,2}) ([a-z]+)\.? (\d{4})$/i);
  if (!m) return parseDatum(d);
  const naam = m[2].toLowerCase().replace(/^maart$/, 'mrt').slice(0, 3);
  return parseDatum(m[1] + '-' + (MAANDEN.indexOf(naam) + 1) + '-' + m[3]);
}

function isExploitatie(v) {
  const t = String(v || '').trim().toLowerCase();
  return t !== '' && !/^(nee|no|false|onwaar|0|n)$/.test(t);
}

function bouwItems(csvTekst, paginaLinks) {
  const links = paginaLinks instanceof Set ? paginaLinks : new Set(paginaLinks || []);
  const uit = [];
  parseCsv(csvTekst).forEach((r, idx) => {
    const c = (i) => (r[i] == null ? '' : String(r[i]));
    const titel = c(1).trim();
    const url = c(2).trim();
    const dat = parseDatum(c(7));
    if (!titel || !url || !dat) return;
    if (!links.has(normaliseerUrl(url))) return;
    const p = formatteerPrijs(c(3));
    uit.push({
      item: {
        titel, url, prijsTekst: p.prijsTekst, prijs: p.prijs,
        foto: c(4).trim(), plaats: c(5), omschrijving: c(6),
        datum: dat.datum, datumISO: dat.datumISO, exploitatie: isExploitatie(c(8)),
      },
      ts: c(0).trim(), idx,
    });
  });
  const tsKey = (t) => {
    const m = t.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
    return m ? m[3] + m[2].padStart(2, '0') + m[1].padStart(2, '0') + (m[4] || '0').padStart(2, '0') + (m[5] || '00') : '';
  };
  uit.sort((a, b) =>
    b.item.datumISO.localeCompare(a.item.datumISO) ||
    tsKey(b.ts).localeCompare(tsKey(a.ts)) || a.idx - b.idx);
  return uit.map((x) => x.item);
}

// Houdt alleen advertenties waarvan de pagina niet aantoonbaar weg is.
// Alleen 404 en 410 tellen als weg; time-outs en andere fouten houden de advertentie (geen valse verwijdering).
async function filterBestaand(items, status, gelijktijdig = 16) {
  const uitkomst = new Array(items.length);
  let i = 0;
  async function werker() {
    while (i < items.length) {
      const k = i++;
      let code = null;
      try { code = await status(items[k].url); } catch (e) { code = null; }
      uitkomst[k] = code;
    }
  }
  await Promise.all(Array.from({ length: Math.min(gelijktijdig, items.length) }, werker));
  const bestaand = [], weg = [];
  items.forEach((it, k) => ((uitkomst[k] === 404 || uitkomst[k] === 410) ? weg : bestaand).push(it));
  return { bestaand, weg };
}

// ---- Vastgoedpagina van het nieuwe platform (nlfr-v2, /vastgoed) ------------------------------------------
// Na de verhuizing van www.nederlanders.fr leidt /page/onroerend-goed door naar /vastgoed. Die pagina toont alle advertenties
// zelf (lib/app/vastgoed.json plus nieuwe uit de database), dus alles komt uit de kaarten; de sheet is dan niet nodig.
// De lezer hangt niet aan opmaakklassen: een kaart is een <li> met een link /bericht/<uuid> en een regel "Geplaatst: <datum>";
// daarvoor staan de omschrijving en de prijs, en vooraan (als die er is) de plaats.
const ENTITEITEN = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function platteTekst(html) {
  return String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITEITEN[e.toLowerCase()] || m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }).replace(/\s+/g, ' ').trim();
}

function itemsUitV2(html, basis) {
  const uit = [];
  for (const blok of String(html || '').split(/<li\b/i).slice(1)) {
    const kaart = blok.split(/<\/li>/i)[0];
    const a = kaart.match(/<a\b[^>]*\bhref="(\/bericht\/[0-9a-f-]{36})"[^>]*>([\s\S]*?)<\/a>/i);
    const regels = [...kaart.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => platteTekst(m[1]));
    const g = regels.findIndex((r) => /^Geplaatst:/i.test(r));
    const titel = a ? platteTekst(a[2]) : '';
    const dat = g >= 2 ? parseDatumTekst(regels[g].replace(/^Geplaatst:\s*/i, '')) : null;
    if (!titel || !dat) continue;
    const p = formatteerPrijs(regels[g - 2]);
    const img = kaart.match(/<img\b[^>]*\bsrc="([^"]+)"/i);
    let foto = '';
    try { if (img) foto = new URL(img[1].replace(/&amp;/g, '&'), basis).href; } catch (e) { /* geen foto */ }
    uit.push({
      titel, url: new URL(a[1], basis).href, prijsTekst: p.prijsTekst, prijs: p.prijs,
      foto, plaats: g >= 3 ? regels[0] : '', omschrijving: regels[g - 1],
      datum: dat.datum, datumISO: dat.datumISO, exploitatie: regels.slice(g + 1).some((r) => /^Exploitatie mogelijk/i.test(r)),
    });
  }
  return uit.sort((x, y) => y.datumISO.localeCompare(x.datumISO));
}

// Het nieuwe platform stuurt een verwijderd bericht door naar zoeken of de rubrieken (met status 200): dat telt als weg.
function statusUit(code, eindUrl) {
  return /^https?:\/\/[^/]+\/(zoeken|rubrieken)(?:[/?#]|$)/i.test(String(eindUrl || '')) ? 410 : code;
}

const MIN_ADVERTENTIES = 5; // minder betekent: de pagina is leeg of van vorm veranderd

// Kiest de bron op wat de verzamelpagina echt is, zonder datum of schakelaar: de oude pagina (sheet, gefilterd op de links) of
// de nieuwe. Gooit een fout als geen van beide genoeg advertenties geeft.
function kiesItems(pagina, csv) {
  const links = linksUitHtml(pagina.html);
  const oud = [...links].filter((l) => /nederlanders\.fr\/profiles\/blogs\//.test(l));
  if (oud.length >= MIN_ADVERTENTIES) {
    if (csv == null) throw new Error('sheet niet bereikbaar');
    const items = bouwItems(csv, links);
    if (items.length < MIN_ADVERTENTIES) throw new Error('sheet leeg');
    return items;
  }
  const nieuw = itemsUitV2(pagina.html, pagina.url);
  if (nieuw.length < MIN_ADVERTENTIES) throw new Error('pagina leeg');
  return nieuw;
}

module.exports = { parseDatumTekst, itemsUitV2, statusUit, kiesItems, MIN_ADVERTENTIES, filterBestaand, parseCsv, normaliseerUrl, linksUitHtml, formatteerPrijs, parseDatum, bouwItems, OPVRAGEN };
