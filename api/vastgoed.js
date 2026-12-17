'use strict';
const { kiesItems, statusUit, filterBestaand } = require('../lib/vastgoed.js');
// Laatste goede stand in de repo; verversen met `node scripts/ververs-vastgoed.js`. Alleen terugval als de bron niets bruikbaars geeft.
const BEWAARD = require('../lib/vastgoed-laatste-goede.json');

const SHEET = 'https://docs.google.com/spreadsheets/d/12yexSnIp7ZwV13XLRqhr9NJneoHQB4mhCAJeuldPbQc/export?format=csv';
const PAGINA = 'https://www.nederlanders.fr/page/onroerend-goed';

async function haal(url) {
  const r = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; InfoPocheVastgoed/1.0)' },
  });
  if (!r.ok) throw new Error('status ' + r.status);
  return { html: await r.text(), url: r.url || url };
}

async function statusVan(url) {
  const r = await fetch(url, {
    method: 'HEAD',
    redirect: 'follow',
    signal: AbortSignal.timeout(4000),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; InfoPocheVastgoed/1.0)' },
  });
  return statusUit(r.status, r.url);
}

let laatsteGoede = null; // per warme functie; verser dan de bewaarde stand

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET') {
    res.statusCode = 405; res.setHeader('Allow', 'GET, OPTIONS');
    return res.end();
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    const [csv, pagina] = await Promise.all([haal(SHEET).then((x) => x.html, () => null), haal(PAGINA)]);
    const { bestaand: items, weg } = await filterBestaand(kiesItems(pagina, csv), statusVan);
    if (!items.length) throw new Error('alles weg');
    const data = { bijgewerkt: new Date().toISOString(), bron: PAGINA, aantal: items.length, items, verwijderd: weg.map((w) => ({ titel: w.titel, url: w.url })) };
    laatsteGoede = data;
    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=86400');
    res.statusCode = 200;
    res.end(JSON.stringify(data));
  } catch (e) {
    // Nooit leeg: de laatste goede stand, met verwijderde advertenties eruit. `terugval` maakt het zichtbaar; kort bewaren.
    console.error('vastgoed: terugval op de laatste goede stand:', e && e.message);
    const basis = laatsteGoede || BEWAARD;
    const { bestaand, weg } = await filterBestaand(basis.items, statusVan);
    const items = bestaand.length ? bestaand : basis.items;
    res.setHeader('Cache-Control', 'public, s-maxage=120');
    res.statusCode = 200;
    res.end(JSON.stringify({ bijgewerkt: basis.bijgewerkt, bron: PAGINA, aantal: items.length, items, verwijderd: weg.map((w) => ({ titel: w.titel, url: w.url })), terugval: true }));
  }
};
