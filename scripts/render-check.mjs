/**
 * Render smoke-test: loads the master and the July report in the pre-installed
 * Chromium and checks for JS errors + that key content renders.
 *
 *   npm install --no-save playwright-core
 *   node scripts/render-check.mjs
 *
 * Starts nothing itself — run a static server first:  npm start   (port 8099)
 * The client-side password gate is bypassed for the test via sessionStorage.
 */
import { chromium } from 'playwright-core';
import fs from 'fs';

function findChrome() {
  const base = '/opt/pw-browsers';
  for (const d of fs.readdirSync(base)) {
    if (d.startsWith('chromium') && !d.includes('headless')) {
      for (const sub of ['chrome-linux', 'chrome-linux64']) {
        const p = `${base}/${d}/${sub}/chrome`;
        if (fs.existsSync(p)) return p;
      }
    }
  }
  throw new Error('Chromium not found under /opt/pw-browsers');
}

const BASE = process.env.BASE || 'http://localhost:8099';
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
let failures = 0;

async function check(path, label, assertions) {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => { try { sessionStorage.setItem('ei_ok', '1'); } catch (e) {} });
  const page = await ctx.newPage();
  const jsErrors = [];
  page.on('pageerror', (e) => jsErrors.push('PAGEERROR: ' + e.message));
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 20000 });
  await page.waitForTimeout(600);
  const gateGone = (await page.$('#pw-gate')) === null;
  const res = await assertions(page);
  await ctx.close();
  const ok = gateGone && jsErrors.length === 0 && res.ok;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  ${JSON.stringify({ gateGone, jsErrors, ...res })}`);
}

await check('/index.html', 'MASTER renders reference data', async (p) => {
  const camp = await p.$$eval('#perf table tbody tr', (r) => r.length);
  const stat = (await p.textContent('#perf .stats-row .stat-card:first-child .stat-val'))?.trim();
  const budget = await p.$$eval('#budget-rows .brow', (r) => r.length);
  const pmaxTitle = (await p.textContent('#pmax .sec-title'))?.trim();
  // active campaigns only (paused hidden); data-driven budget rows; renamed PMax
  const ok = camp === 5 && !!stat && stat !== '—' && budget === 6 && pmaxTitle === 'Performance Max & Asset Group Overview';
  return { ok, campRows: camp, firstStat: stat, budgetRows: budget, pmaxTitle };
});

await check('/reports/2026-07/index.html', 'JULY report renders placeholders', async (p) => {
  const kpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(2) .kpi-val'))?.trim();
  const stat = (await p.textContent('#perf .stats-row .stat-card:first-child .stat-val'))?.trim();
  const banner = (await p.textContent('#tpl-banner'))?.includes('Reporting month');
  const budgetKpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(1) .kpi-val'))?.trim();
  const bannerNoPlaceholderClaim = !(await p.textContent('#tpl-banner'))?.includes('all live figures are placeholders');
  const bodyText = await p.textContent('body');
  const noStrayBackref = !bodyText.includes('\\1'); // the old regex artifact must be gone
  // Landing Page section must be a sibling of Geography, not nested inside it
  const lpNotNestedInGeo = await p.evaluate(() => {
    const lp = document.getElementById('lp-grid');
    return lp ? !lp.closest('#insight-state-bars') : true;
  });
  return {
    ok: kpi === '—' && stat === '—' && banner && budgetKpi === '$18K' && bannerNoPlaceholderClaim && noStrayBackref && lpNotNestedInGeo,
    kpi, stat, banner, budgetKpi, bannerNoPlaceholderClaim, noStrayBackref, lpNotNestedInGeo,
  };
});

await check('/reports/2026-07/index.html', 'JULY live-render display fixes', async (p) => {
  // Simulate a live Google Ads feed response and exercise the render path
  const r = await p.evaluate(() => {
    renderKPI({ accountRoas: 2.1, nonBrand: 1.8, bestName: 'pl', bestRoas: 2.4, pmaxRoas: 1.9, convValue: 90000, convValueNote: '1 – 31 July 2026' });
    renderStats({ impressions: { v: 436000, chg: null }, clicks: { v: 12780, chg: null }, conversions: { v: 60, chg: null }, convValue: { v: 90000, chg: null }, cost: { v: 18000, chg: null }, cpc: { v: 1.4, chg: null } });
    const item = (n) => document.querySelector(`.kpi-bar .kpi-item:nth-child(${n})`);
    const firstBadge = document.querySelector('#perf .stats-row .stat-card:first-child .stat-chg')?.textContent.trim();
    return {
      monthlyBudget: item(1).querySelector('.kpi-val').textContent.trim(),
      bestCampaign: item(3).querySelector('.kpi-val').textContent.trim(),
      pmaxNote: item(4).querySelector('.kpi-chg').textContent.trim(),
      firstStatBadge: firstBadge,
      geoChgNew: geoChg(3, 0),
      geoChgReal: geoChg(6, 5),
    };
  });
  const ok =
    r.monthlyBudget === '$18K' &&
    r.bestCampaign === 'Public Liability' &&          // key 'pl' mapped to full name
    r.pmaxNote === 'Optimising — new groups in progress' &&  // no "Awaiting Google Ads"
    r.firstStatBadge === 'vs prev n/a' &&             // null chg labelled, not +0%
    !r.firstStatBadge.includes('+0%') &&
    r.geoChgNew === 'new' && /%$/.test(r.geoChgReal);
  return { ok, ...r };
});

await check('/reports/2026-07/index.html', 'JULY landing-page cards fill from a live GA4 response', async (p) => {
  const r = await p.evaluate(() => {
    renderLandingPage([
      { channel: 'crossnet', sessions: 1928, keyEvents: 14, convRate: '0.73%', bounceRate: '85.6%', engagement: '0:47' },
      { channel: 'paidsearch', sessions: 160, keyEvents: 31, convRate: '19.4%', bounceRate: '32.2%', engagement: '2:09' },
      { channel: 'direct', sessions: 84, keyEvents: 6, convRate: '7.1%', bounceRate: '15.5%', engagement: '1:26' },
      { channel: 'organic', sessions: 28, keyEvents: 3, convRate: '10.7%', bounceRate: '60.7%', engagement: '8:10' },
    ]);
    const read = (ch) => {
      const card = document.querySelector(`#lp-grid .lp-card[data-channel="${ch}"]`);
      const strongs = card.querySelectorAll('div[style*="flex-direction:column"] strong');
      return { sessions: card.querySelector('.lp-metric').textContent.trim(), keyEvents: strongs[0].textContent.trim() };
    };
    return { crossnet: read('crossnet'), paidsearch: read('paidsearch'), direct: read('direct'), organic: read('organic') };
  });
  const filled = ['crossnet', 'paidsearch', 'direct', 'organic'].every((c) => r[c].sessions !== '—' && r[c].keyEvents !== '—');
  return { ok: filled && r.paidsearch.sessions === '160', ...r };
});

// AUGUST report — same placeholder posture as July, plus the confirmed $18K budget,
// the August reporting period, and the manual budget note rendered from data.budgetNote.
await check('/reports/2026-08/index.html', 'AUGUST report renders placeholders + $18K + Aug period + budget note', async (p) => {
  const kpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(2) .kpi-val'))?.trim();
  const stat = (await p.textContent('#perf .stats-row .stat-card:first-child .stat-val'))?.trim();
  const banner = (await p.textContent('#tpl-banner'))?.includes('Reporting month');
  const budgetKpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(1) .kpi-val'))?.trim();
  const bannerNoPlaceholderClaim = !(await p.textContent('#tpl-banner'))?.includes('all live figures are placeholders');
  const noStrayBackref = !(await p.textContent('body')).includes('\\1');
  // Budget note visible with the confirmed August wording, labelled Manual
  const noteBox = await p.$('#budget-note-manual');
  const noteVisible = noteBox ? await noteBox.isVisible() : false;
  const noteText = (await p.textContent('#budget-note-manual-text'))?.trim() || '';
  const noteHasChip = await p.$eval('#budget-note-manual .src-manual', (e) => e.textContent.trim().toLowerCase() === 'manual').catch(() => false);
  // August reporting period is reflected in the performance header
  const periodAug = (await p.textContent('body')).includes('August 2026');
  // Manual commentary blocks: PMax + GA4 overview + Landing-page all render with the
  // supplied text; Geography carries no August commentary (its box stays hidden); and
  // no developer placeholder wording survives anywhere in the body.
  const vis = async (sel) => { const el = await p.$(sel); return el ? el.isVisible() : false; };
  const pmaxC = (await p.textContent('#pmax-commentary-text'))?.trim() || '';
  const ga4C = (await p.textContent('#ga4-commentary-text'))?.trim() || '';
  const lpHead = (await p.textContent('#lp-commentary-head'))?.trim() || '';
  const lpBody = (await p.textContent('#lp-commentary-text'))?.trim() || '';
  const pmaxVisible = await vis('#pmax-commentary');
  const ga4Visible = await vis('#ga4-commentary');
  const lpVisible = await vis('#lp-commentary');
  const geoHidden = !(await vis('#geo-commentary'));
  const body = await p.textContent('body');
  const noPlaceholderWording = !/Add (this month|landing-page)|awaiting input|awaiting the agency/i.test(body);
  const commentaryOk =
    pmaxVisible && pmaxC.includes('PMax generated 23 conversions') &&
    ga4Visible && ga4C.includes('64.0% to 65.7%') &&
    lpVisible && lpHead === 'Engagement Quality Remains Healthy Across Key Paid Landing Pages' &&
    lpBody.includes('140 Paid Search and Cross-network sessions') &&
    geoHidden && noPlaceholderWording;
  return {
    ok: kpi === '—' && stat === '—' && banner && budgetKpi === '$18K' && bannerNoPlaceholderClaim && noStrayBackref &&
        noteVisible && noteHasChip && periodAug &&
        noteText.startsWith('The $18,000 monthly budget and campaign split remained unchanged in August') &&
        commentaryOk,
    kpi, stat, budgetKpi, noteVisible, periodAug, pmaxVisible, ga4Visible, lpVisible, geoHidden, noPlaceholderWording,
  };
});

// SEPTEMBER report — duplicated from the master: placeholders until the live Google Ads
// feed responds, confirmed $18K budget, September reporting period, August comparison, and
// the supplied PMax / GA4 / Landing-page commentary (MANUAL) plus the September budget note.
await check('/reports/2026-09/index.html', 'SEPTEMBER report: $18K + Sep period + Aug compare + commentary', async (p) => {
  const kpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(2) .kpi-val'))?.trim();
  const stat = (await p.textContent('#perf .stats-row .stat-card:first-child .stat-val'))?.trim();
  const banner = (await p.textContent('#tpl-banner'))?.includes('Reporting month');
  const budgetKpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(1) .kpi-val'))?.trim();
  const body = await p.textContent('body');
  const periodSep = body.includes('1 – 30 September 2026');
  const compareAug = body.includes('1 – 31 August 2026');
  const vis = async (sel) => { const el = await p.$(sel); return el ? el.isVisible() : false; };
  const pmaxC = (await p.textContent('#pmax-commentary-text'))?.trim() || '';
  const ga4C = (await p.textContent('#ga4-commentary-text'))?.trim() || '';
  const lpBody = (await p.textContent('#lp-commentary-text'))?.trim() || '';
  const noteText = (await p.textContent('#budget-note-manual-text'))?.trim() || '';
  const commentaryOk =
    (await vis('#pmax-commentary')) && pmaxC.includes('1.80 to 2.65') &&
    (await vis('#ga4-commentary')) && ga4C.includes('2 minutes 25 seconds') &&
    (await vis('#lp-commentary')) && lpBody.includes('77 Paid Search sessions') &&
    !(await vis('#geo-commentary')); // no September geography commentary
  const noteOk = (await vis('#budget-note-manual')) &&
                 noteText.startsWith('We are continuing optimisations');
  const noName = !/\bSarah\b/i.test(body) && !/kirsten/i.test(body);
  const noPlaceholderWording = !/Add (this month|landing-page)|awaiting input/i.test(body);
  return {
    ok: kpi === '—' && stat === '—' && banner && budgetKpi === '$18K' &&
        periodSep && compareAug && commentaryOk && noteOk && noName && noPlaceholderWording,
    budgetKpi, periodSep, compareAug, commentaryOk, noteOk, noName, noPlaceholderWording,
  };
});

// OCTOBER report — duplicated from September: placeholders until the live Google Ads
// feed responds, confirmed $18K budget, October reporting period, September comparison.
// Commentary is empty until supplied, so all commentary boxes hide.
await check('/reports/2026-10/index.html', 'OCTOBER report: Google Ads figures + $18K + Oct period + Sep compare + commentary', async (p) => {
  const kpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(2) .kpi-val'))?.trim();
  const stat = (await p.textContent('#perf .stats-row .stat-card:first-child .stat-val'))?.trim();
  const campRows = await p.$$eval('#perf table tbody tr', rs => rs.length);
  const pmaxRows = await p.$$eval('#pmax-tbl-body tr', rs => rs.length);
  const banner = (await p.textContent('#tpl-banner'))?.includes('Reporting month');
  const budgetKpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(1) .kpi-val'))?.trim();
  const body = await p.textContent('body');
  const periodOct = body.includes('1 – 31 October 2026');
  const compareSep = body.includes('1 – 30 September 2026');
  const vis = async (sel) => { const el = await p.$(sel); return el ? el.isVisible() : false; };
  const pmaxC = (await p.textContent('#pmax-commentary-text'))?.trim() || '';
  const ga4C = (await p.textContent('#ga4-commentary-text'))?.trim() || '';
  const lpBody = (await p.textContent('#lp-commentary-text'))?.trim() || '';
  const commentaryOk =
    (await vis('#pmax-commentary')) && pmaxC.includes('overall ROAS of 2.14') &&
    (await vis('#ga4-commentary')) && ga4C.includes('794 Paid Search sessions') &&
    (await vis('#lp-commentary')) && lpBody.includes('388 Paid Search sessions') &&
    !(await vis('#geo-commentary'));
  const noPlaceholderWording = !/Add (this month|landing-page)|awaiting input/i.test(body) &&
                               !/pending/i.test(await p.textContent('#tpl-banner'));
  const noteHidden = !(await vis('#budget-note-manual'));
  const noName = !/\bSarah\b/i.test(body) && !/kirsten/i.test(body);
  return {
    ok: kpi === '2.14' && stat === '132K' && campRows === 5 && pmaxRows === 2 && banner && budgetKpi === '$18K' &&
        periodOct && compareSep && commentaryOk && noPlaceholderWording && noteHidden && noName,
    kpi, stat, campRows, pmaxRows, budgetKpi, periodOct, compareSep, commentaryOk, noPlaceholderWording, noteHidden, noName,
  };
});

// NOVEMBER report — 1–30 November 2026. Placeholders until the
// live Google Ads feed responds; commentary is empty until supplied, so those boxes hide.
await check('/reports/2026-11/index.html', 'NOVEMBER report: Google Ads figures + $18K + Nov period + commentary', async (p) => {
  const kpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(2) .kpi-val'))?.trim();
  const budgetKpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(1) .kpi-val'))?.trim();
  const body = await p.textContent('body');
  const banner = (await p.textContent('#tpl-banner')) || '';
  const periodNov = body.includes('1 – 30 November 2026');
  const compareOct = body.includes('1 – 31 October 2026');
  const vis = async (sel) => { const el = await p.$(sel); return el ? el.isVisible() : false; };
  const pmaxC = (await p.textContent('#pmax-commentary-text')) || '';
  const commentaryShown = (await vis('#pmax-commentary')) && pmaxC.includes('overall ROAS of 2.31') &&
                          (await vis('#ga4-commentary')) && (await vis('#lp-commentary')) &&
                          !(await vis('#geo-commentary')) && !/pending/i.test(banner);
  const pmaxRows = await p.$$eval('#pmax-tbl-body tr', rs => rs.length);
  const noOctober = !/October/.test(body.replace(/1 – 31 October 2026/g,''));
  const noName = !/\bSarah\b/i.test(body) && !/kirsten/i.test(body);
  return {
    ok: kpi === '2.31' && budgetKpi === '$18K' && banner.includes('November 2026') &&
        periodNov && compareOct && commentaryShown && pmaxRows === 2 && noOctober && noName,
    kpi, budgetKpi, periodNov, compareOct, commentaryShown, pmaxRows, noOctober, noName,
  };
});

// DECEMBER report — final 1–10 December period of the commitment. Placeholders until the
// live Google Ads feed responds; commentary is empty until supplied, so those boxes hide.
await check('/reports/2026-12/index.html', 'DECEMBER report: Google Ads figures + $18K + 1–10 Dec period + commentary', async (p) => {
  const kpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(2) .kpi-val'))?.trim();
  const budgetKpi = (await p.textContent('.kpi-bar .kpi-item:nth-child(1) .kpi-val'))?.trim();
  const body = await p.textContent('body');
  const banner = (await p.textContent('#tpl-banner')) || '';
  const periodDec = body.includes('1 – 10 December 2026');
  const compareNov = body.includes('1 – 10 November 2026');
  const vis = async (sel) => { const el = await p.$(sel); return el ? el.isVisible() : false; };
  const pmaxC = (await p.textContent('#pmax-commentary-text')) || '';
  const commentaryShown = (await vis('#pmax-commentary')) && pmaxC.includes('overall ROAS of 2.46') &&
                          (await vis('#ga4-commentary')) && (await vis('#lp-commentary')) &&
                          !(await vis('#geo-commentary')) && !/pending/i.test(banner);
  const pmaxRows = await p.$$eval('#pmax-tbl-body tr', rs => rs.length);
  const noOctober = !/October/.test(body);
  const noName = !/\bSarah\b/i.test(body) && !/kirsten/i.test(body);
  return {
    ok: kpi === '2.46' && budgetKpi === '$18K' && banner.includes('1–10 December') &&
        periodDec && compareNov && commentaryShown && pmaxRows === 2 && noOctober && noName,
    kpi, budgetKpi, periodDec, compareNov, commentaryShown, pmaxRows, noOctober, noName,
  };
});

// July's budget note element must stay hidden (July supplies no data.budgetNote) — proves the
// additive master change did not alter the July report's rendered output.
await check('/reports/2026-07/index.html', 'JULY budget note stays hidden (unchanged behaviour)', async (p) => {
  const box = await p.$('#budget-note-manual');
  const hidden = box ? !(await box.isVisible()) : true;
  return { ok: hidden, hidden };
});

// No client-facing "Kirsten" anywhere in the rendered dashboard (text, tooltips/title
// attributes, class names). Checks the fully-rendered DOM case-insensitively on both the
// master template and the July report. Fails the suite if the name reappears.
async function checkNoKirsten(path, label) {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => { try { sessionStorage.setItem('ei_ok', '1'); } catch (e) {} });
  const page = await ctx.newPage();
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle', timeout: 20000 });
  await page.waitForTimeout(600);
  const hits = await page.evaluate(() => {
    const html = document.documentElement.outerHTML.toLowerCase();
    let n = 0, i = -1;
    while ((i = html.indexOf('kirsten', i + 1)) !== -1) n++;
    return n;
  });
  await ctx.close();
  const ok = hits === 0;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}  ${JSON.stringify({ kirstenOccurrences: hits })}`);
}

await checkNoKirsten('/index.html', 'MASTER contains no "Kirsten" reference');
await checkNoKirsten('/reports/2026-07/index.html', 'JULY contains no "Kirsten" reference');
await checkNoKirsten('/reports/2026-08/index.html', 'AUGUST contains no "Kirsten" reference');
await checkNoKirsten('/reports/2026-09/index.html', 'SEPTEMBER contains no "Kirsten" reference');
await checkNoKirsten('/reports/2026-10/index.html', 'OCTOBER contains no "Kirsten" reference');
await checkNoKirsten('/reports/2026-11/index.html', 'NOVEMBER contains no "Kirsten" reference');
await checkNoKirsten('/reports/2026-12/index.html', 'DECEMBER contains no "Kirsten" reference');

await browser.close();
console.log(failures === 0 ? '\nAll render checks passed.' : `\n${failures} render check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
