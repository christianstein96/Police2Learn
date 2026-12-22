// E2E-Pruefung gegen die veroeffentlichte App. Aufruf: E2E_INVITE=<token> node scripts/e2e.mjs
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

// Playwright ist global installiert (NODE_PATH); ESM-Importe nutzen NODE_PATH nicht.
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.env.E2E_URL ?? 'https://christianstein96.github.io/Police2Learn/';
const INVITE = process.env.E2E_INVITE;
const SHOT = '/tmp/claude-0/s/188563492058/scratchpad/e2e-failure.png';
const EMAIL = 'e2e@example.test';
const PASSWORD = 'E2e-Test-Passwort-123';
if (!INVITE) { console.error('E2E_INVITE fehlt'); process.exit(2); }

const env = Object.fromEntries(readFileSync(new URL('../.env.production', import.meta.url), 'utf8')
  .split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

function check(cond, msg) { if (!cond) throw new Error('CHECK FAILED: ' + msg); console.log('ok -', msg); }

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['iPhone 13'] });
const page = await context.newPage();
let ratings = 0;

async function rateOne(known) {
  await page.getByRole('button', { name: 'Aufdecken' }).click();
  await page.getByRole('button', { name: known ? 'Gewusst' : 'Nicht gewusst', exact: true }).click();
  ratings++;
}
async function onNextCard() {
  await Promise.race([
    page.getByRole('button', { name: 'Aufdecken' }).waitFor(),
    page.getByRole('heading', { name: 'Auswertung' }).waitFor(),
  ]);
}

let failed = false;
try {
  // Offene Registrierung muss abgelehnt werden
  const anon = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
  const su = await anon.auth.signUp({ email: `signup-${Date.now()}@example.test`, password: PASSWORD });
  if (!su.error) console.error('!!! LOUD: offene Registrierung ist AKTIV (signUp erfolgreich) - Nutzer im Cleanup loeschen');
  check(!!su.error, `signUp abgelehnt (${su.error?.message})`);

  // Einladung einloesen
  await page.goto(`${BASE}#/einladung/${INVITE}`);
  await page.getByLabel('Name').fill('E2E Test');
  await page.getByLabel('E-Mail').fill(EMAIL);
  await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Passwort wiederholen').fill(PASSWORD);
  await page.getByRole('button', { name: 'Konto anlegen' }).click();
  await page.getByRole('link', { name: 'Lernen starten' }).waitFor({ timeout: 30000 });
  check(true, 'Registrierung, Startseite sichtbar');

  // Session online (erst warten, bis der erste Abgleich die Kategorien geladen hat)
  await page.getByRole('group', { name: 'Verkehrsrecht' }).waitFor({ timeout: 30000 });
  await page.getByRole('link', { name: 'Lernen starten' }).click();
  await page.getByRole('button', { name: 'Verkehrsrecht', exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: 'Verkehrsrecht', exact: true }).click();
  await page.getByRole('button', { name: '5 Min', exact: true }).click();
  await page.getByLabel('Mix').check();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Aufdecken' }).waitFor();
  await rateOne(true);
  await page.getByRole('button', { name: 'Aufdecken' }).waitFor();
  await rateOne(false);
  await page.getByRole('button', { name: 'Aufdecken' }).waitFor();
  await page.getByRole('button', { name: 'Fehler melden' }).click();
  await page.getByLabel('Was ist falsch an dieser Karte?').fill('E2E-Testmeldung');
  await page.getByRole('button', { name: 'Senden' }).click();
  check(true, 'Fehler gemeldet');
  // Rest der Warteschlange bewerten bis Auswertung
  // Ende ist die Auswertung (Warteschlange leer oder Zeit abgelaufen); die Obergrenze verhindert nur Endlosschleifen
  for (let i = 0; i < 500; i++) {
    await onNextCard();
    if (await page.getByRole('heading', { name: 'Auswertung' }).isVisible()) break;
    await rateOne(i % 2 === 0);
  }
  await page.getByRole('heading', { name: 'Auswertung' }).waitFor();
  const summary = await page.getByText(/\d+ von \d+ gewusst/).innerText();
  check(summary.includes(`von ${ratings} gewusst`), `Auswertung zeigt ${ratings} Karten ("${summary}")`);
  console.log('online ratings:', ratings);

  // Installierbarkeit
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  check(!!href, 'Manifest-Link vorhanden');
  const manifest = await page.evaluate(async h => (await fetch(h)).json(), href);
  check(manifest.display === 'standalone', 'display standalone');
  const sizes = (manifest.icons ?? []).map(i => i.sizes);
  check(sizes.includes('192x192') && sizes.includes('512x512'), 'Icons 192 und 512');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  check(true, 'Service Worker steuert die Seite');

  // Offline
  await page.goto(`${BASE}#/`);
  await page.getByRole('link', { name: 'Lernen starten' }).waitFor();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('link', { name: 'Lernen starten' }).waitFor({ timeout: 20000 });
  check(true, 'Offline: App-Huelle laedt');
  await page.getByRole('link', { name: 'Lernen starten' }).click();
  await page.getByRole('button', { name: 'Drohnenrecht', exact: true }).click();
  await page.getByRole('button', { name: '5 Min', exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Aufdecken' }).waitFor();
  await rateOne(true);
  const offlineRatings = 1;
  check(true, 'Offline: Karte bewertet');

  // Wieder online, Abgleich
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // Serverseitig pruefen (eigene Sitzung des Testnutzers, RLS): alle Bewertungen inkl. Offline-Bewertung muessen ankommen
  const own = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
  const login = await own.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  if (login.error) throw new Error('Login fuer Serverpruefung fehlgeschlagen: ' + login.error.message);
  let count = -1;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const { count: c, error } = await own.from('review_log').select('*', { count: 'exact', head: true });
    if (error) throw new Error('review_log-Abfrage fehlgeschlagen: ' + error.message);
    count = c ?? 0;
    if (count === ratings) break;
    await page.waitForTimeout(1000);
  }
  check(count === ratings, `Server review_log enthaelt ${ratings} Bewertungen (gefunden: ${count}), Offline-Bewertung synchronisiert`);
  console.log('total ratings:', ratings, '(offline:', offlineRatings + ')');
  console.log('E2E_RATINGS=' + ratings);
} catch (e) {
  failed = true;
  console.error(e);
  await page.screenshot({ path: SHOT, fullPage: true }).catch(() => {});
  console.error('Screenshot:', SHOT);
}
await browser.close();
if (failed) process.exit(1);
console.log('E2E OK');
