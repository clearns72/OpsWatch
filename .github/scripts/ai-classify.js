/* V9.8: files headlines under the dashboard's 16 warning areas using GitHub's free AI (GitHub Models).
   Uses the workflow's own token (permission "models: read"), so no key or payment is needed.
   It never decides warning levels: those still come from the dashboard's warning-sign rules.
   To move off GitHub later, point AI_ENDPOINT, AI_MODEL and AI_TOKEN at another service with the same request format. */
/* GitHub Models (models.github.ai) was retired on 30 July 2026, so there is no default service any more.
   The dashboard files stories with its built-in classifier. This step runs only if AI_ENDPOINT is set. */
const ENDPOINT = process.env.AI_ENDPOINT || '';
const MODEL = process.env.AI_MODEL || 'openai/gpt-4.1-mini';
const TOKEN = process.env.AI_TOKEN || process.env.GITHUB_TOKEN || '';
const PER_BATCH = Number(process.env.AI_BATCH || 40);
const GAP_MS = Number(process.env.AI_GAP_MS || 4500);          // free tier: about 15 requests a minute
const MAX_REQUESTS = Number(process.env.AI_MAX_REQUESTS || 110); // free tier: about 150 a day; leave room for re-runs

const AREAS = `P1 Homeland: terrorism, attacks, plots, bomb threats, threats of violence, extremist activity, attacks on officials or institutions INSIDE the US or Canada.
P2 Western interests abroad: attacks, plots, kidnappings or threats against Western or partner targets OUTSIDE the US/Canada: embassies, consulates, diplomats, tourists, foreign nationals, troops and bases, Jewish/Christian/Western sites, and terrorist attacks or arrests in partner countries (Europe, Israel, Australia, Japan, South Korea, Ukraine, Gulf states, Turkey, India and others).
P3 Transport: attacks, threats, hijackings, bomb threats, drone sightings, security incidents, jamming, sabotage, or major disruption at airports, airlines, flights, airspace, rail, metro, ports and ferries.
P4 Cyber: cyberattacks, hacking, ransomware (including ransomware gangs' "new victim" leak-site posts), data breaches, malware and spyware campaigns, actively exploited vulnerabilities, outages caused by cyberattacks, state hacking groups.
P5 Europe: state-backed sabotage, arson, hybrid warfare, drone incursions or unidentified drones, cable or pipeline damage, GPS jamming, spying-linked plots, and airspace violations in Europe.
P6 Active conflicts: fighting, strikes, missile or drone attacks, offensives, casualties and escalation in wars already under way (e.g. Russia-Ukraine, Israel-Gaza/Lebanon/Iran, Sudan, Sahel, Myanmar, DR Congo, Somalia, Yemen).
P7 Maritime: attacks on, seizures of, or threats to ships, tankers and crews; disruption of shipping lanes and chokepoints (Hormuz, Red Sea, Bab el-Mandeb, Suez, Black Sea, South China Sea, Malacca); shadow-fleet incidents; piracy.
P8 Flashpoints: military confrontation or signalling between states not yet at war: drills, incursions, missile launches and tests, border clashes, blockades, threats of force (China-Taiwan, Koreas, South China Sea, India-Pakistan, Russia-NATO, Venezuela, Iran-US, etc.).
P9 Economy: financial crises, currency collapses, bank runs and failures, defaults, debt crises, hyperinflation, severe sanctions or trade-war shocks, capital controls, economic unrest.
P10 Political stability: coups and coup attempts, mutinies, government collapse, deadly or mass unrest, riots, political violence, assassinations or attacks on politicians, election violence, insurgent or militant attacks on civilians or security forces in fragile states, kidnappings by armed groups.
P11 Infrastructure: blackouts and power-grid failures, water-system failures, internet or telecom outages, major IT outages, fuel or medicine shortages, supply-chain disruption, attacks on or damage to pipelines, cables, substations and plants.
P12 Disasters: earthquakes, floods, storms, hurricanes, typhoons, wildfires, heat waves, droughts, volcanic eruptions, landslides and their death tolls and damage.
P13 Biological threats: disease outbreaks and epidemics in people or animals with spillover risk (Ebola, Marburg, Nipah, mpox, bird flu, cholera, measles, MERS etc.), new pathogens, foodborne outbreaks, biological weapons.
P14 Nuclear and WMD: nuclear weapons, tests, doctrine and drills; uranium enrichment and IAEA disputes; attacks on or safety threats at nuclear plants; chemical weapons use; radiological or toxic-chemical incidents.
P15 Foreign influence: espionage, spies and foreign agents, theft of secrets or technology for foreign states, election interference, state disinformation or influence operations, transnational repression, foreign surveillance of dissidents.
P16 Organised crime: cartels, gangs, drug trafficking and every drug seizure, bust or sentencing, human smuggling and trafficking, arms trafficking, money laundering, large fraud or scam networks, extortion.`;

const SYSTEM = `You file news headlines for a threat-warning service used by security and intelligence analysts.
For each headline, list the warning areas it is threat reporting about, from this list:
${AREAS}

Rules:
- Judge the headline text only. A headline can belong to up to 3 areas; give the main one first.
- Give [] (no areas) when it is not threat reporting: sport, entertainment (e.g. a box-office "bomb"), business results, ordinary politics or policy, product news, travel tips, anniversaries and retrospectives about events years ago, opinion with no new event, or figurative use of threat words.
- Ongoing situations count: a single strike in an ongoing war is P6; a ransomware attack on one hospital is P4; an outbreak update is P13.
- Where something happened decides P1 (US or Canada) versus P2 (abroad, against Western or partner targets). A foreign event is not P1 just because the US is mentioned.
Reply with JSON only: {"r":[{"i":<number>,"a":["P4"]}, ...]} with one entry for every headline number.`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const VALID = new Set(Array.from({ length: 16 }, (_, i) => 'P' + (i + 1)));

async function callOnce(titles) {
  const user = titles.map((t, i) => `${i}. ${t}`).join('\n');
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ model: MODEL, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }] })
  });
  const body = await res.text();
  if (!res.ok) { const e = new Error('HTTP ' + res.status + ' ' + body.slice(0, 200)); e.status = res.status; e.retryAfter = Number(res.headers.get('retry-after') || 0); throw e; }
  let msg; try { msg = JSON.parse(body).choices[0].message.content; } catch (e) { const er = new Error('the AI service did not answer in the expected format'); er.fatal = true; throw er; }
  const parsed = JSON.parse(msg.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  const out = titles.map(() => null);
  (parsed.r || []).forEach(x => { const i = Number(x.i); if (i >= 0 && i < titles.length && Array.isArray(x.a)) out[i] = [...new Set(x.a.map(String).map(s => s.trim().toUpperCase()).filter(s => VALID.has(s)))].slice(0, 3); });
  return out;
}

/* returns { map: {title: [areas]}, done, requests, stopped } ; headlines it could not file are left out (the dashboard then uses its rules) */
async function classifyAll(titles, log = console.log) {
  const map = {}; let requests = 0, stopped = '';
  if (!ENDPOINT) return { map, done: 0, requests, stopped: 'no AI service set; the dashboard files stories with its built-in classifier' };
  if (!TOKEN) return { map, done: 0, requests, stopped: 'no token for the AI service' };
  for (let i = 0; i < titles.length; i += PER_BATCH) {
    if (requests >= MAX_REQUESTS) { stopped = 'daily request budget reached'; break; }
    const batch = titles.slice(i, i + PER_BATCH);
    let got = null;
    for (let attempt = 0; attempt < 4 && !got; attempt++) {
      try { requests++; got = await callOnce(batch); }
      catch (e) {
        if (e.status === 429) {
          const wait = (e.retryAfter || 60) * 1000;
          if (wait > 10 * 60 * 1000 || /day|daily/i.test(e.message)) { stopped = 'free daily limit reached'; break; }
          log('AI rate limit, waiting', Math.round(wait / 1000), 's'); await sleep(wait);
        } else if (e.status === 401 || e.status === 403) { stopped = 'not allowed: ' + e.message; break; }
        else if (e.fatal) { stopped = e.message; break; }
        else { log('AI request failed:', e.message.slice(0, 160)); await sleep(5000 * (attempt + 1)); }
      }
    }
    if (stopped) break;
    if (got) batch.forEach((t, j) => { if (got[j]) map[t] = got[j]; });
    await sleep(GAP_MS);
  }
  return { map, done: Object.keys(map).length, requests, stopped };
}
module.exports = { classifyAll, MODEL };
