#!/usr/bin/env -S deno run --allow-read --allow-write --allow-env --allow-net=registry.khronos.org
/**
 * Builds `data/` from `vkspec.html`.
 *
 * When no local copy of the specification exists it is downloaded into the output
 * directory first, so a fresh checkout only needs `deno task prep`.
 *
 * Usage:
 *   deno run --allow-read --allow-write --allow-env --allow-net=registry.khronos.org tools/prep.js [options]
 *
 * Environment overrides: VKSPEC_HTML, VKSPEC_URL, VKSPEC_DATA_DIR.
 */

import { DATA_DIR, DATA_FORMAT, SPEC_HTML, SPEC_URL } from '../config.js'
import { buildDataset, buildManifest, summarizeDataset, writeDataset } from '../prep.js'
import { ensureSpecFile } from '../source.js'
import { formatBytes } from '../utils.js'

const HELP =
  `Usage: deno run --allow-read --allow-write --allow-env --allow-net=registry.khronos.org tools/prep.js [options]

  --html <path>      source document (default: ${SPEC_HTML ?? 'vkspec.html, else <out>/vkspec.html'};
                     env VKSPEC_HTML)
  --out <dir>        output directory (default: ${DATA_DIR}, env VKSPEC_DATA_DIR)
  --url <url>        where to download the spec when no local copy exists
                     (default: ${SPEC_URL}, env VKSPEC_URL)
  --refresh          re-download the spec even when a local copy exists
  --profile <name>   self-check profile: spec (default) or fixture
  --help             show this message`

/** @param {string[]} argv */
const parseArgs = (argv) => {
  const args = { html: SPEC_HTML, out: DATA_DIR, url: SPEC_URL, profile: 'spec', refresh: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--html') args.html = argv[++i]
    else if (arg === '--out') args.out = argv[++i]
    else if (arg === '--url') args.url = argv[++i]
    else if (arg === '--profile') args.profile = argv[++i]
    else if (arg === '--refresh') args.refresh = true
    else if (arg === '--help' || arg === '-h') args.help = true
    else throw new Error(`unknown argument: ${arg}`)
  }
  return args
}

/** @param {ArrayBuffer} buffer */
const toHex = (buffer) => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('')

const started = performance.now()
let args
try {
  args = parseArgs(Deno.args)
} catch (error) {
  console.error(`[prep] ${error.message}\n\n${HELP}`)
  Deno.exit(2)
}

if (args.help) {
  console.log(HELP)
  Deno.exit(0)
}

let source
try {
  source = await ensureSpecFile({
    source: args.html,
    outDir: args.out,
    url: args.url,
    force: args.refresh,
    log: (message) => console.error(message),
  })
} catch (error) {
  console.error(`[prep] ${error.message}`)
  Deno.exit(1)
}

let bytes
try {
  bytes = Deno.readFileSync(source.path)
} catch {
  console.error(`[prep] cannot read ${source.path}. Pass --html <path> or set VKSPEC_HTML.`)
  Deno.exit(1)
}

const html = new TextDecoder().decode(bytes)
console.error(
  `[prep] read ${source.path} (${formatBytes(bytes.length)}) in ${Math.round(performance.now() - started)} ms`,
)

const dataset = buildDataset(html, { profile: args.profile })
console.log(summarizeDataset(dataset))

const errors = dataset.problems.filter((problem) => problem.level === 'error')
for (const problem of dataset.problems.filter((entry) => entry.level === 'warn')) {
  console.error(`[prep] warning: ${problem.message}`)
}
if (errors.length) {
  for (const problem of errors) console.error(`[prep] error: ${problem.message}`)
  console.error('[prep] refusing to write an invalid dataset')
  Deno.exit(1)
}

const sha256 = toHex(await crypto.subtle.digest('SHA-256', bytes))
const manifest = buildManifest(dataset, {
  format: DATA_FORMAT,
  sourcePath: source.path,
  sourceBytes: bytes.length,
  sourceSha256: sha256,
})

for (const file of writeDataset(args.out, dataset, manifest)) {
  console.error(`[prep] wrote ${file} (${formatBytes(Deno.statSync(file).size)})`)
}
console.error(`[prep] done in ${Math.round(performance.now() - started)} ms`)
