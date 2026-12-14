/* V9.8 accuracy check: files the practice and hidden test headlines with the same AI step the daily update uses,
   and prints the scores. For the hidden set it prints numbers only, never headlines. Run it from the Actions tab. */
const fs = require('fs');
const ai = require('./ai-classify.js');
const zlib = require('zlib');
const load = f => fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')) : null;
function score(name, items, map, showMisses) {
  const per = {}; let pos = 0, hit = 0, neg = 0, fa = 0, unfiled = 0; const misses = [], fas = [];
  items.forEach(x => {
    const a = map[x.title];
    if (!a) { unfiled++; return; }
    if (x.label === 'A') return;
    if (Array.isArray(x.label)) {
      pos++; const ok = x.label.some(l => a.includes(l)); if (ok) hit++; else misses.push(x.label.join('/') + ' | got ' + (a.join('/') || 'none') + ' | ' + x.title);
      x.label.forEach(l => { per[l] = per[l] || [0, 0]; per[l][0]++; if (a.includes(l)) per[l][1]++; });
    } else { neg++; if (a.length) { fa++; fas.push(a.join('/') + ' | ' + x.title); } }
  });
  console.log(`\n===== ${name.toUpperCase()} SET =====`);
  console.log(`REAL THREATS ${pos}: shown under the right area ${hit} (${pos ? Math.round(100 * hit / pos) : 0}%)`);
  console.log(`NOT THREATS ${neg}: false alarms ${fa}`);
  if (unfiled) console.log(`not filed by the AI (limit or error): ${unfiled}`);
  Object.keys(per).sort((a, b) => +a.slice(1) - +b.slice(1)).forEach(k => console.log(`  ${k}: ${per[k][1]}/${per[k][0]}`));
  if (showMisses) { console.log('-- misses --'); misses.forEach(m => console.log('  ' + m)); console.log('-- false alarms --'); fas.forEach(m => console.log('  ' + m)); }
}
(async () => {
  const practice = load('.github/scripts/eval-practice.json.gz') || [], hidden = load('.github/scripts/eval-hidden.json.gz') || [];
  const titles = [...new Set([...practice, ...hidden].map(x => x.title))];
  console.log('model:', ai.MODEL, '| headlines:', titles.length);
  const r = await ai.classifyAll(titles);
  console.log('filed', r.done, 'in', r.requests, 'requests', r.stopped ? '(' + r.stopped + ')' : '');
  if (practice.length) score('practice', practice, r.map, true);
  if (hidden.length) score('hidden', hidden, r.map, false);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
