'use strict';
// Bewaart de huidige goede uitvoer van /api/vastgoed als terugval in lib/vastgoed-laatste-goede.json. Een antwoord dat zelf een
// terugval is, wordt nooit bewaard. Gebruik: node scripts/ververs-vastgoed.js [adres]
const fs = require('node:fs');
const path = require('node:path');
const { MIN_ADVERTENTIES } = require('../lib/vastgoed.js');

(async () => {
  const r = await fetch(process.argv[2] || 'https://if-plek.vercel.app/api/vastgoed', { signal: AbortSignal.timeout(60000) });
  const d = await r.json();
  if (!r.ok || d.terugval || !Array.isArray(d.items) || d.items.length < MIN_ADVERTENTIES) throw new Error('geen goede stand, niets bewaard');
  fs.writeFileSync(path.join(__dirname, '../lib/vastgoed-laatste-goede.json'), JSON.stringify({ bijgewerkt: d.bijgewerkt, items: d.items }, null, 1) + '\n');
  console.log(d.items.length + ' advertenties bewaard, stand ' + d.bijgewerkt);
})().catch((e) => { console.error(e.message); process.exit(1); });
