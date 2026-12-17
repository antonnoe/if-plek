import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const L = require('../lib/vastgoed.js');
const dir = path.dirname(fileURLToPath(import.meta.url));
const csv = fs.readFileSync(path.join(dir, 'fixtures/vastgoed.csv'), 'utf8');
const html = fs.readFileSync(path.join(dir, 'fixtures/pagina.html'), 'utf8');

test('parseCsv: komma, aanhalingstekens en regeleinde in veld', () => {
  const r = L.parseCsv(csv);
  assert.equal(r[0][5], 'Le Bugue, Dordogne');
  assert.equal(r[0][6], 'Ruim huis, met "tuin" van 2000 m².\nTweede regel');
  assert.equal(r[0].length, 9);
});

test('normaliseerUrl', () => {
  const n = 'nederlanders.fr/profiles/blogs/x';
  for (const u of ['https://www.nederlanders.fr/profiles/blogs/X/', 'http://nederlanders.fr/profiles/blogs/x?a=1#b'])
    assert.equal(L.normaliseerUrl(u), n);
});

test('prijsregels', () => {
  assert.deepEqual(L.formatteerPrijs('196000'), { prijsTekst: '€ 196.000', prijs: 196000 });
  assert.deepEqual(L.formatteerPrijs('€284.800'), { prijsTekst: '€ 284.800', prijs: 284800 });
  assert.equal(L.formatteerPrijs('€ 45.000 k.k.').prijsTekst, '€ 45.000 k.k.');
  assert.equal(L.formatteerPrijs('€ 45.000 k.k.').prijs, 45000);
  assert.deepEqual(L.formatteerPrijs('Opvragen bij de verkoper'), { prijsTekst: 'Opvragen bij de verkoper', prijs: null });
  assert.deepEqual(L.formatteerPrijs(''), { prijsTekst: 'Opvragen bij de verkoper', prijs: null });
  assert.equal(L.formatteerPrijs('Prijs op aanvraag').prijs, null);
});

test('bouwItems: filter, volgorde, afwijzing', () => {
  const items = L.bouwItems(csv, L.linksUitHtml(html));
  assert.deepEqual(items.map((i) => i.titel), ['Groot huis', 'Woning Barjac', 'Zonder prijs', 'Op aanvraag', 'Huisje']);
  assert.ok(!items.some((i) => i.titel === 'Verkocht huis'));
  assert.ok(!items.some((i) => i.titel === 'Kapotte datum'));
  assert.equal(items[0].datumISO, '2026-10-13');
  assert.equal(items[1].exploitatie, true);
  assert.equal(items[0].exploitatie, false);
  assert.equal(items[4].datum, '1-9-2026');
  assert.equal(items[4].exploitatie, true);
  assert.equal(items[2].prijsTekst, 'Opvragen bij de verkoper');
});

test('live: echte bronnen', async (t) => {
  let csvL, htmlL, paginaUrl;
  try {
    const f = (u) => fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } }).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
    const p = await fetch('https://www.nederlanders.fr/page/onroerend-goed', { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
    paginaUrl = p.url;
    [csvL, htmlL] = await Promise.all([
      f('https://docs.google.com/spreadsheets/d/12yexSnIp7ZwV13XLRqhr9NJneoHQB4mhCAJeuldPbQc/export?format=csv'),
      p.text()]);
  } catch (e) { return t.skip('geen netwerk'); }
  const items = L.kiesItems({ html: htmlL, url: paginaUrl }, csvL);
  assert.ok(items.length >= 30 && items.length <= 80, 'aantal ' + items.length);
});

test('filterBestaand: alleen 404 en 410 vallen weg, fouten en time-outs blijven staan', async () => {
  const items = ['a', 'b', 'c', 'd', 'e'].map((x) => ({ titel: x, url: 'https://x/' + x }));
  const codes = { a: 200, b: 404, c: 410, d: 'fout', e: 500 };
  const { bestaand, weg } = await L.filterBestaand(items, async (u) => {
    const c = codes[u.slice(-1)];
    if (c === 'fout') throw new Error('time-out');
    return c;
  });
  assert.deepEqual(bestaand.map((i) => i.titel), ['a', 'd', 'e']);
  assert.deepEqual(weg.map((i) => i.titel), ['b', 'c']);
});

// ---- Oude pagina en nieuw platform, met terugval ----
const htmlV2 = fs.readFileSync(path.join(dir, 'fixtures/pagina-v2.html'), 'utf8');
const bewaard = require('../lib/vastgoed-laatste-goede.json');
const VELDEN = ['titel', 'url', 'prijsTekst', 'prijs', 'foto', 'plaats', 'omschrijving', 'datum', 'datumISO', 'exploitatie'].sort();

test('itemsUitV2: zelfde velden als de sheet, nieuwste eerst, losse links tellen niet', () => {
  const items = L.itemsUitV2(htmlV2, 'https://www.nederlanders.fr/vastgoed');
  assert.equal(items.length, 7);
  for (const i of items) assert.deepEqual(Object.keys(i).sort(), VELDEN);
  assert.deepEqual(items[0], { titel: 'Nieuw & licht huis', url: 'https://www.nederlanders.fr/bericht/00000000-0000-4000-8000-000000000001',
    prijsTekst: 'Opvragen bij de verkoper', prijs: null, foto: '', plaats: 'Makelaar X', omschrijving: 'Korte tekst', datum: '1-12-2026', datumISO: '2026-12-01', exploitatie: true });
  assert.equal(items[1].foto, 'https://www.nederlanders.fr/vastgoed/01.webp');
  assert.equal(items[1].plaats, 'La Vernarède, Cévennes (Gard)');
  assert.equal(items[1].prijs, 298900);
});

test('parseDatumTekst: cijfers en uitgeschreven maanden', () => {
  assert.equal(L.parseDatumTekst('13-11-2026').datumISO, '2026-11-13');
  assert.equal(L.parseDatumTekst('3 maart 2027').datumISO, '2027-03-03');
  assert.equal(L.parseDatumTekst('3 mei 2027').datumISO, '2027-05-03');
  assert.equal(L.parseDatumTekst('3 onzin 2027'), null);
});

test('kiesItems: oude pagina via de sheet, nieuwe pagina zonder sheet, anders een fout', () => {
  const V2 = { html: htmlV2, url: 'https://www.nederlanders.fr/vastgoed' }, OUD = { html, url: 'https://www.nederlanders.fr/page/onroerend-goed' };
  assert.equal(L.kiesItems(OUD, csv)[0].titel, 'Groot huis');
  assert.equal(L.kiesItems(V2, null).length, 7);
  assert.throws(() => L.kiesItems(OUD, null));
  assert.throws(() => L.kiesItems({ html: '<p>storing</p>', url: V2.url }, csv));
});

test('statusUit: doorsturen naar zoeken of rubrieken telt als weg', () => {
  assert.equal(L.statusUit(200, 'https://www.nederlanders.fr/zoeken?q=huis'), 410);
  assert.equal(L.statusUit(200, 'https://www.nederlanders.fr/rubrieken'), 410);
  assert.equal(L.statusUit(200, 'https://www.nederlanders.fr/bericht/x'), 200);
  assert.equal(L.statusUit(404, 'https://www.nederlanders.fr/profiles/blogs/zoeken'), 404);
});

// De hele functie met nagebootst netwerk; elke aanroep met een verse module (koude start).
async function roep(antwoord, handler) {
  const echt = globalThis.fetch, fout = console.error, uit = { kop: {} };
  if (!handler) { const p = require.resolve('../api/vastgoed.js'); delete require.cache[p]; handler = require(p); }
  globalThis.fetch = async (u, o) => antwoord(String(u), (o && o.method) || 'GET');
  console.error = () => {};
  try {
    await handler({ method: 'GET' }, { setHeader: (k, v) => { uit.kop[k] = v; }, end: (b) => { uit.body = JSON.parse(b); }, set statusCode(c) { uit.status = c; } });
  } finally { globalThis.fetch = echt; console.error = fout; }
  return { ...uit, handler };
}
const r = (body, url, status = 200) => { const x = new Response(body, { status }); Object.defineProperty(x, 'url', { value: url }); return x; };
const bron = (pagina, url) => (u, m) => (m === 'HEAD' ? r(null, u) : u.includes('docs.google') ? r(csv, u) : r(pagina, url));

test('api: voor en na de verhuizing live, zonder datum of schakelaar', async () => {
  const voor = await roep(bron(html, 'https://www.nederlanders.fr/page/onroerend-goed'));
  const na = await roep(bron(htmlV2, 'https://www.nederlanders.fr/vastgoed'));
  assert.deepEqual([voor.status, voor.body.aantal, voor.body.terugval], [200, 5, undefined]);
  assert.deepEqual([na.status, na.body.aantal, na.body.terugval], [200, 7, undefined]);
});

test('api: bron weg geeft de bewaarde stand, een verwijderde advertentie valt eruit, nooit leeg', async () => {
  const weg = bewaard.items[0].url;
  const a = await roep((u, m) => (m === 'HEAD' ? r(null, u, u === weg ? 410 : 200) : r('storing', u, 500)));
  assert.equal(a.status, 200);
  assert.equal(a.body.terugval, true);
  assert.equal(a.body.aantal, bewaard.items.length - 1);
  const b = await roep(() => { throw new Error('geen netwerk'); });
  assert.equal(b.body.aantal, bewaard.items.length);
  const c = await roep((u) => r('weg', u, 404));
  assert.equal(c.body.aantal, bewaard.items.length);
});

test('api: een warme functie valt terug op de laatste goede stand, niet op de oudere bewaarde', async () => {
  const goed = await roep(bron(htmlV2, 'https://www.nederlanders.fr/vastgoed'));
  const na = await roep(() => { throw new Error('geen netwerk'); }, goed.handler);
  assert.deepEqual([na.body.aantal, na.body.terugval, na.body.bijgewerkt], [7, true, goed.body.bijgewerkt]);
});
