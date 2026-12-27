#!/usr/bin/env node
// Holt Normtexte für die tägliche Claude-Sitzung (staleCandidates, Nachfolgenormen) in eine Datei, aus der
// tools/daily/sql.mjs sie für manual_check bzw. norm_upsert liest (`from`). So wird kein Normtext abgetippt.
//   node tools/daily/norm-fetch.mjs <ziele.json> <ausgabe.json> [--deadline-min N]
// ziele.json: [{"source": "bayern:BayPAG", "ref": "Art. 13 PAG"}, …]
// Ausgabe: {fetched_at, norms: [{source, ref, via, source_url, text, text_hash}], errors: [{source, ref, missing, error}]}
// Je Quelle bis zu 20 Minuten Wiederholungen, für fünf Bundesgesetze Ersatzquelle rechtsinformationen.bund.de.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NormMissingError } from '../content/sources.mjs'
import { fetchSourceWithRetry } from './fetch.mjs'

/** @param {Array<{source: string, ref: string}>} targets */
export async function fetchTargets(targets, opts = {}) {
  const bySource = new Map()
  for (const t of targets) {
    if (typeof t?.source !== 'string' || typeof t?.ref !== 'string') throw new Error('Ziel ohne source oder ref')
    if (!bySource.has(t.source)) bySource.set(t.source, new Set())
    bySource.get(t.source).add(t.ref)
  }
  const norms = []
  const errors = []
  await Promise.all(
    [...bySource].map(async ([source, refs]) => {
      const fetched = await fetchSourceWithRetry(source, [...refs], opts)
      for (const f of fetched) {
        if (f.error) errors.push({ source, ref: f.ref, missing: f.error instanceof NormMissingError, error: f.error.message })
        else norms.push({ source, ref: f.ref, via: f.via, source_url: f.result.source_url, text: f.result.text, text_hash: f.result.text_hash })
      }
    }),
  )
  return { fetched_at: new Date().toISOString(), norms, errors }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== '1') {
    const r = spawnSync(process.execPath, [...process.execArgv, '--disable-warning=UNDICI-EHPA', ...process.argv.slice(1)], {
      stdio: 'inherit',
      env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
    })
    process.exit(r.status ?? 1)
  }
  const args = process.argv.slice(2)
  const di = args.indexOf('--deadline-min')
  const deadlineMin = di >= 0 ? Number(args.splice(di, 2)[1]) : 20
  const [input, output] = args
  if (!input || !output) {
    console.error('Aufruf: node tools/daily/norm-fetch.mjs <ziele.json> <ausgabe.json> [--deadline-min N]')
    process.exit(2)
  }
  try {
    const targets = JSON.parse(readFileSync(input, 'utf8'))
    const result = await fetchTargets(Array.isArray(targets) ? targets : targets.targets, {
      deadlineMs: deadlineMin * 60_000,
      log: (m) => console.error(m),
    })
    mkdirSync(dirname(resolve(output)), { recursive: true })
    writeFileSync(output, JSON.stringify(result, null, 1))
    for (const n of result.norms) console.log(`${n.source} ${n.ref}: ${n.text.length} Zeichen, sha256 ${n.text_hash.slice(0, 12)}… (${n.via})`)
    for (const e of result.errors) console.log(`${e.source} ${e.ref}: ${e.missing ? 'FEHLT' : 'NICHT ERREICHBAR'} – ${e.error}`)
    console.log(`→ ${output}`)
  } catch (err) {
    console.error(`FEHLER: ${err.message}`)
    process.exit(1)
  }
}
