/* Daily update for the Global Active Threat Dashboard (OpsWatch).
   Opens the dashboard (index.html) in a headless browser, unlocks it with the StatiCrypt password kept in
   the repository secret STATICRYPT_PASSWORD, reads every feed directly (no relays), applies the analyst's
   decisions from decisions.txt, and writes the locked update.txt that every reader loads. It never changes index.html. */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ai = require('./ai-classify.js');   // V9.8: files headlines by area with GitHub's free AI
const ROOT = process.env.SITE_DIR || process.cwd();
const PAGE = process.env.PAGE_FILE || 'index.html';
const PASS = process.env.STATICRYPT_PASSWORD || '';
const SCAN_TIMEOUT = Number(process.env.SCAN_TIMEOUT_MS || 12 * 60 * 1000);
const MOCK = process.env.MOCK_FEED_FILE ? fs.readFileSync(process.env.MOCK_FEED_FILE, 'utf8') : null;   // tests only
const log = (...a) => console.log(new Date().toISOString(), ...a);

function serve() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      const p = decodeURIComponent(req.url.split('?')[0]);
      const f = path.join(ROOT, p === '/' ? PAGE : p);
      if (p === '/update.txt' || !f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { rsp.writeHead(404); return rsp.end(); }
      rsp.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8' });
      fs.createReadStream(f).pipe(rsp);
    }).listen(0, '127.0.0.1', () => res(srv));
  });
}

async function unlock(page, url) {
  const ready = () => page.evaluate(() => typeof window.opswatchStage === 'function').catch(() => false);
  const waitReady = ms => page.waitForFunction(() => typeof window.opswatchStage === 'function', null, { timeout: ms }).then(() => true, () => false);
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForTimeout(1500);
  if (!(await ready()) && (await page.$('input[type=password]'))) {
    if (!PASS) throw new Error('The page is password-protected but the STATICRYPT_PASSWORD secret is not set.');
    if (PASS !== PASS.trim()) log('WARNING: the secret starts or ends with a space');
    const pw = await page.$('#staticrypt-password, input[type=password]');
    await pw.click(); await pw.fill(PASS);
    await page.evaluate(() => { const f = document.querySelector('#staticrypt-form') || document.querySelector('input[type=password]').form; if (f && f.requestSubmit) f.requestSubmit(); else if (f) f.submit(); });
    let ok = await waitReady(45000);
    if (!ok) { await page.goto(url + '#staticrypt_pwd=' + encodeURIComponent(PASS), { waitUntil: 'load' }); ok = await waitReady(45000); }
    if (!ok) {
      const txt = await page.evaluate(() => document.body ? document.body.innerText.replace(/\s+/g, ' ').slice(0, 300) : '').catch(() => '');
      throw new Error((await page.$('input[type=password]')) ? 'The site password was not accepted. Check STATICRYPT_PASSWORD matches the site password exactly. Page shows: ' + txt : 'The password was accepted but the dashboard did not start. Page shows: ' + txt);
    }
  }
  if (!(await waitReady(60000))) throw new Error('The dashboard did not start.');
}

(async () => {
  const srv = await serve(), port = srv.address().port, url = `http://127.0.0.1:${port}/${PAGE}`;
  const browser = await chromium.launch(Object.assign({ args: ['--disable-web-security'] }, process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}));
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'UTC' });
  await ctx.addInitScript(() => { window.__OPSWATCH_JOB = true; if (!sessionStorage.getItem('opswatch_staged')) window.__OPSWATCH_HOLD = true; });
  /* every outside request is made by the job itself and handed to the page, so no source is blocked by browser rules */
  let ok = 0, fail = 0;
  await ctx.route('**/*', async route => {
    const u = route.request().url();
    if (u.startsWith('http://127.0.0.1')) return route.continue();
    if (MOCK && ['script', 'stylesheet', 'image', 'font'].includes(route.request().resourceType())) return route.abort();
    if (MOCK) return route.fulfill({ status: 200, body: MOCK, headers: { 'content-type': 'application/xml', 'access-control-allow-origin': '*' } });
    if (process.env.OFFLINE_TEST) return route.abort();
    try {
      const r = await route.fetch({ timeout: 25000, maxRedirects: 5 });
      ok++; return route.fulfill({ response: r, headers: Object.assign({}, r.headers(), { 'access-control-allow-origin': '*' }) });
    } catch (e) { fail++; return route.abort(); }
  });
  const page = await ctx.newPage();
  page.on('dialog', d => d.dismiss().catch(() => {}));
  page.on('pageerror', e => log('page error:', e.message));

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await unlock(page, url);
  const prev = fs.existsSync(path.join(ROOT, 'update.txt')) ? fs.readFileSync(path.join(ROOT, 'update.txt'), 'utf8') : '';
  const dec = fs.existsSync(path.join(ROOT, 'decisions.txt')) ? fs.readFileSync(path.join(ROOT, 'decisions.txt'), 'utf8') : '';
  const notes = await page.evaluate(([p, d]) => opswatchStage(p, d), [prev, dec]);
  log('staged:', JSON.stringify(notes));

  await page.evaluate(() => sessionStorage.setItem('opswatch_staged', '1'));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await unlock(page, url);
  log('dashboard open; reading feeds');
  await page.waitForFunction(() => window.__scanDone === true, null, { timeout: SCAN_TIMEOUT }).catch(() => log('scan timed out; publishing what loaded'));
  await page.waitForTimeout(5000);
  /* V9.8: AI filing. Any failure here only means the dashboard uses its keyword rules for the stories not filed. */
  try {
    if ((MOCK || process.env.OFFLINE_TEST) && !process.env.AI_TOKEN) log('AI: skipped in test mode');
    else {
      const queue = await page.evaluate(() => typeof opswatchAiQueue === 'function' ? opswatchAiQueue(6000) : null);
      if (!queue) log('AI: this dashboard version has no AI filing; upload V9.8 or later');
      else {
        log('AI: headlines to file:', queue.length, 'model:', ai.MODEL);
        const r = await ai.classifyAll(queue, log);
        log('AI: filed', r.done, 'of', queue.length, 'in', r.requests, 'requests', r.stopped ? '(' + r.stopped + ')' : '');
        if (r.done) log('AI: applied', JSON.stringify(await page.evaluate(m => opswatchAiApply(m), r.map)));
      }
    }
  } catch (e) { log('AI step failed; using keyword rules only:', e.message); }
  const out = await page.evaluate(() => opswatchFinish());
  log('requests ok/failed:', ok, fail, 'summary:', JSON.stringify(out.summary));
  if (!process.env.OFFLINE_TEST && !MOCK && out.summary.feedsLive < 10) throw new Error('Too few feeds loaded (' + out.summary.feedsLive + '); keeping the previous update.');
  fs.writeFileSync(path.join(ROOT, 'update.txt'), out.text);
  log('wrote update.txt');
  await browser.close(); srv.close();
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
