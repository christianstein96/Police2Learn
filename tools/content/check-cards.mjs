#!/usr/bin/env node
// CLI: node tools/content/check-cards.mjs <file>   (ohne Endung, z. B. "stgb")
// Validiert content/<file>.json und schreibt bei Erfolg content/<file>.load.sql. Hat die Kartendatei keine
// `norms`, kommen Normen und Quelle aus content/<file>.norms.json (von fetch-norms.mjs, nichts abtippen).
// Das Lade-SQL bricht ab, wenn das Gesetz schon Karten hat (Ladesperre). Nur `--rebuild` (bewusster
// Neuaufbau durch den Admin, nie in der täglichen Sitzung) ersetzt vorhandene Karten samt Lernstand.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildLoadSql, mergeNormsFile, validateLawFile } from './cards.mjs'
import { lawFileName } from './sources.mjs'

const args = process.argv.slice(2)
const rebuild = args.includes('--rebuild')
const arg = args.find((a) => a !== '--rebuild')
if (!arg) {
  console.error('Aufruf: node tools/content/check-cards.mjs <file>   (z. B. stgb, freizuegg-eu)')
  process.exit(2)
}
const contentDir = fileURLToPath(new URL('../../content/', import.meta.url))
const base = arg.replace(/\.json$/, '')
const path = `${contentDir}${base}.json`

let data
try {
  data = JSON.parse(readFileSync(path, 'utf8'))
  const normsPath = `${contentDir}${base}.norms.json`
  if (data && typeof data === 'object' && !Array.isArray(data.norms)) {
    data = mergeNormsFile(data, existsSync(normsPath) ? JSON.parse(readFileSync(normsPath, 'utf8')) : null)
  }
} catch (err) {
  console.error(`${path}: ${err.message}`)
  process.exit(2)
}

const errors = validateLawFile(data)
if (typeof data.law === 'string' && lawFileName(data.law) !== base) {
  errors.push(`Dateiname „${base}“ passt nicht zum Gesetz „${data.law}“ (erwartet „${lawFileName(data.law)}“)`)
}
if (errors.length) {
  console.error(`${base}.json: ${errors.length} Fehler`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}

const out = `${contentDir}${base}.load.sql`
writeFileSync(out, buildLoadSql(data, { rebuild }))
const falls = data.cards.filter((c) => c.kind === 'fall').length
console.log(`${data.law}: ${data.cards.length} Karten, Fallanteil ${Math.round((falls / data.cards.length) * 100)} % (${falls}), ${data.norms.length} Normen`)
console.log(`→ ${out}`)
