#!/usr/bin/env node
// CLI: node tools/content/check-cards.mjs <file> [--append]   (ohne Endung, z. B. "stgb")
// Validiert content/<file>.json und schreibt bei Erfolg content/<file>.load.sql. Hat die Kartendatei keine
// `norms`, kommen Normen und Quelle aus content/<file>.norms.json (von fetch-norms.mjs, nichts abtippen).
// Das Lade-SQL bricht ab, wenn das Gesetz schon Karten hat (Ladesperre). Nur `--rebuild` (bewusster
// Neuaufbau durch den Admin, nie in der täglichen Sitzung) ersetzt vorhandene Karten samt Lernstand.
// `--append` hängt die Karten aus content/<file>.json (z. B. "stvo-zeichen": Dateiname des Gesetzes, optional mit
// „-<zusatz>“) an ein Gesetz mit Karten an: 1–150 Karten, keine Ladesperre, nichts wird gelöscht oder geändert;
// eine schon vorhandene Vorderseite bricht das Laden ab. Neue Normen wie sonst nur neu (M5). Hat die Kartendatei keine
// `norms`, kommen sie beim Anhängen aus content/<gesetz>.norms.json (Dateiname des Gesetzes, z. B. stvo.norms.json),
// nicht aus content/<file>.norms.json. Das SQL prüft nach dem Einfügen jeden Normtext per sha256 gegen seinen
// text_hash und eine Prüfsumme über alle eingefügten Karten samt Normen (cardsChecksum); bei Abweichung Abbruch.
// `--append --split` schreibt statt <file>.load.sql die Teile content/<file>.load-01.sql, -02.sql … (je höchstens
// etwa 35 KB, jeder Teil atomar; erst Normteile, dann Kartenteile, in dieser Reihenfolge laden) und gibt Größe und
// sha256 jeder Datei aus. Veraltete Teildateien desselben Namens werden vorher entfernt.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildAppendBatches, buildLoadSql, mergeNormsFile, validateLawFile } from './cards.mjs'
import { lawFileName } from './sources.mjs'

const args = process.argv.slice(2)
const rebuild = args.includes('--rebuild')
const append = args.includes('--append')
const split = args.includes('--split')
const arg = args.find((a) => a !== '--rebuild' && a !== '--append' && a !== '--split')
if (!arg) {
  console.error('Aufruf: node tools/content/check-cards.mjs <file> [--append]   (z. B. stgb, freizuegg-eu, stvo-zeichen --append)')
  process.exit(2)
}
if (rebuild && append) {
  console.error('--append und --rebuild schließen sich aus')
  process.exit(2)
}
if (split && !append) {
  console.error('--split gibt es nur zusammen mit --append')
  process.exit(2)
}
const contentDir = fileURLToPath(new URL('../../content/', import.meta.url))
const base = arg.replace(/\.json$/, '')
const path = `${contentDir}${base}.json`

let data
try {
  data = JSON.parse(readFileSync(path, 'utf8'))
  const normsBase = append && typeof data?.law === 'string' ? lawFileName(data.law) : base
  const normsPath = `${contentDir}${normsBase}.norms.json`
  if (data && typeof data === 'object' && !Array.isArray(data.norms)) {
    data = mergeNormsFile(data, existsSync(normsPath) ? JSON.parse(readFileSync(normsPath, 'utf8')) : null)
  }
} catch (err) {
  console.error(`${path}: ${err.message}`)
  process.exit(2)
}

const errors = validateLawFile(data, { append })
if (typeof data.law === 'string') {
  const expected = lawFileName(data.law)
  const fits = base === expected || (append && base.startsWith(`${expected}-`))
  if (!fits) {
    errors.push(`Dateiname „${base}“ passt nicht zum Gesetz „${data.law}“ (erwartet „${expected}“${append ? ` oder „${expected}-<zusatz>“` : ''})`)
  }
}
if (errors.length) {
  console.error(`${base}.json: ${errors.length} Fehler`)
  for (const e of errors) console.error(`  - ${e}`)
  process.exit(1)
}

const falls = data.cards.filter((c) => c.kind === 'fall').length
const summary = `${data.law}${append ? ' (anhängen)' : ''}: ${data.cards.length} Karten, Fallanteil ${Math.round((falls / data.cards.length) * 100)} % (${falls}), ${data.norms.length} Normen`
if (split) {
  const batches = buildAppendBatches(data)
  const partRe = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.load-\\d+\\.sql$`)
  for (const f of readdirSync(contentDir)) if (partRe.test(f)) rmSync(`${contentDir}${f}`)
  console.log(summary)
  console.log(`${batches.length} Teile, in dieser Reihenfolge laden:`)
  batches.forEach((b, i) => {
    const name = `${base}.load-${String(i + 1).padStart(2, '0')}.sql`
    writeFileSync(`${contentDir}${name}`, b.sql)
    const what = b.kind === 'norms' ? `${b.refs.length} Normen` : `${b.cards.length} Karten`
    const sha = createHash('sha256').update(b.sql, 'utf8').digest('hex')
    console.log(`  ${name}  ${Buffer.byteLength(b.sql, 'utf8')} Bytes  ${what}  sha256 ${sha}`)
  })
  console.log(`größter Teil: ${Math.max(...batches.map((b) => Buffer.byteLength(b.sql, 'utf8')))} Bytes`)
  process.exit(0)
}

const out = `${contentDir}${base}.load.sql`
writeFileSync(out, buildLoadSql(data, { rebuild, append }))
console.log(summary)
console.log(`→ ${out}`)
