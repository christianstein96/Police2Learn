#!/usr/bin/env node
// CLI: node tools/content/fetch-norms.mjs <law> "<ref>" ["<ref>" …]
// Holt die amtlichen Normtexte und schreibt bzw. ergänzt content/<file>.norms.json als {law, norms:[…]}.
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

const { fetchNorm, lawFileName, SOURCES } = await import('./sources.mjs')

const [law, ...refs] = process.argv.slice(2)
if (!law || refs.length === 0) {
  console.error('Aufruf: node tools/content/fetch-norms.mjs <law> "<ref>" ["<ref>" …]')
  console.error(`Gesetze: ${Object.keys(SOURCES).join(', ')}`)
  process.exit(2)
}
if (!SOURCES[law]) {
  console.error(`Unbekanntes Gesetz „${law}“. Bekannt: ${Object.keys(SOURCES).join(', ')}`)
  process.exit(2)
}

const contentDir = fileURLToPath(new URL('../../content/', import.meta.url))
const file = `${contentDir}${lawFileName(law)}.norms.json`
mkdirSync(contentDir, { recursive: true })

const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { law, norms: [] }
if (data.law !== law) {
  console.error(`${file} gehört zu „${data.law}“, nicht zu „${law}“`)
  process.exit(2)
}

let failed = 0
for (const ref of refs) {
  try {
    const norm = await fetchNorm({ law, ref })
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
