// Nodes eingebautes fetch nutzt HTTPS_PROXY nur mit NODE_USE_ENV_PROXY=1. Damit die Sitzung Skripte mit einem
// festen Befehl `node tools/daily/<skript>.mjs …` aufrufen kann (eine Erlaubnisregel, keine Variablen-Präfixe),
// startet sich ein Skript bei gesetztem Proxy einmal selbst mit NODE_USE_ENV_PROXY=1 neu.
import { spawnSync } from 'node:child_process'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Startet den Prozess mit NODE_USE_ENV_PROXY=1 neu, falls ein Proxy gesetzt ist und die Variable fehlt. Kehrt sonst zurück. */
export function reexecWithProxy() {
  if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== '1') {
    const r = spawnSync(process.execPath, [...process.execArgv, '--disable-warning=UNDICI-EHPA', ...process.argv.slice(1)], {
      stdio: 'inherit',
      env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
    })
    process.exit(r.status ?? 1)
  }
}

const CONTENT_DIR = fileURLToPath(new URL('../../content/', import.meta.url))

/**
 * Schreibziele der Skripte liegen immer unter content/ (gitignoriert). So bleibt der feste Befehl
 * `node tools/daily/<skript>.mjs …` auch mit beliebigen Argumenten auf diesen Ordner beschränkt.
 */
export function contentPath(p) {
  const abs = resolve(p)
  const rel = relative(CONTENT_DIR, abs)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error(`Schreibziel muss unter content/ liegen: ${p}`)
  return abs
}
