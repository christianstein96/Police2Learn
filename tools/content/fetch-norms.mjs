#!/usr/bin/env node
// CLI: node tools/content/fetch-norms.mjs <law> [--source <quelle>] "<ref>" ["<ref>" …]
// Holt die amtlichen Normtexte und schreibt bzw. ergänzt content/<file>.norms.json als {law, source, norms:[…]}.
// Für ein vom Admin angelegtes Gesetz (nicht fest hinterlegt) ist --source Pflicht: gii:<kürzel>,
// bayern:<dokument> oder eu:<celex>. Jede Norm erhält ihre Quelle (norms.source).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Nodes eingebautes fetch nutzt HTTPS_PROXY nur mit NODE_USE_ENV_PROXY=1 (ab Node 22.21).
// Ohne zusätzliche Abhängigkeit: einmal mit gesetzter Variable neu starten.
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== '1') {
  const r = spawnSync(
    process.execPath,
    [...process.execArgv, '--disable-warning=UNDICI-EHPA', ...process.argv.slice(1)],
    { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } },
  )
  process.exit(r.status ?? 1)
}

const { fetchNorm, fetchNormBySource, lawFileName, SOURCES } = await import('./sources.mjs')
const { resolveLawSource } = await import('./cards.mjs')

const args = process.argv.slice(2)
const si = args.indexOf('--source')
const sourceArg = si >= 0 ? args.splice(si, 2)[1] : undefined
const [law, ...refs] = args
if (!law || refs.length === 0 || (si >= 0 && !sourceArg)) {
  console.error('Aufruf: node tools/content/fetch-norms.mjs <law> [--source <quelle>] "<ref>" ["<ref>" …]')
  console.error(`Fest hinterlegt: ${Object.keys(SOURCES).join(', ')}; andere Gesetze mit --source gii:…, bayern:… oder eu:…`)
  process.exit(2)
}
let lawSource
try {
  lawSource = resolveLawSource(law, sourceArg)
} catch (err) {
  console.error(err.message)
  process.exit(2)
}

const contentDir = fileURLToPath(new URL('../../content/', import.meta.url))
const file = `${contentDir}${lawFileName(law)}.norms.json`
mkdirSync(contentDir, { recursive: true })

const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { law, source: lawSource, norms: [] }
if (data.law !== law) {
  console.error(`${file} gehört zu „${data.law}“, nicht zu „${law}“`)
  process.exit(2)
}
if (data.source !== undefined && data.source !== lawSource) {
  console.error(`${file} hat die Quelle „${data.source}“, nicht „${lawSource}“`)
  process.exit(2)
}
data.source = lawSource

let failed = 0
for (const ref of refs) {
  try {
    // Tatbestandskatalog: wie bisher über das Gesetz (KBA); sonst über die Quellkennung (auch neue Gesetze)
    const norm = law === 'TBNR' ? await fetchNorm({ law, ref }) : { ...(await fetchNormBySource({ source: lawSource, ref })), source: lawSource }
    const i = data.norms.findIndex((n) => n.ref === ref)
    const previous = i >= 0 ? data.norms[i] : null
    if (i >= 0) data.norms[i] = norm
    else data.norms.push(norm)
    const state = !previous ? 'neu' : previous.text_hash === norm.text_hash ? 'unverändert' : 'GEÄNDERT'
    console.log(`${ref}: ${norm.text.length} Zeichen, sha256 ${norm.text_hash.slice(0, 12)}… (${state})`)
    console.log(`  ${norm.text.slice(0, 160)}${norm.text.length > 160 ? ' …' : ''}`)
  } catch (err) {
    failed++
    console.error(`${ref}: FEHLER ${err.message}`)
  }
}

if (failed < refs.length) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  console.log(`→ ${file} (${data.norms.length} Normen)`)
}
process.exit(failed ? 1 : 0)
