import { join } from 'node:path'
import { MAX_FRAGMENT_CHARS } from './config.js'
import { renderSpec } from './html/render.js'

/** File names inside the generated data directory. */
export const ARTIFACTS = Object.freeze({
  manifest: 'manifest.json',
  sections: 'sections.json',
  corpus: 'corpus.md',
  symbols: 'symbols.json',
  members: 'members.json',
  anchors: 'anchors.json',
  extensions: 'extensions.json',
})

const TAG_LEAK_RE =
  /<\/?(?:div|p|span|code|pre|table|thead|tbody|tr|td|th|caption|li|ul|ol|dl|dt|dd|strong|em|a|h[1-6]|br|sup|sub)\b/i

/** Thresholds used by the self-checks. `fixture` keeps small test documents valid. */
export const PROFILES = Object.freeze({
  spec: {
    minSections: 5000,
    minCorpusChars: 10_000_000,
    minSymbols: 3000,
    minAnchors: 30_000,
    maxEmptyTitleRatio: 0.01,
    requiredSymbols: ['VkBufferCreateInfo', 'vkCreateBuffer', 'VkResult', 'VkFormat', 'VkInstance'],
    requiredAnchors: [
      'VUID-vkCreateBuffer-flags-00911',
      'VUID-VkBufferCreateInfo-None-09499',
      'limits-maxMemoryAllocationCount',
      'features-shaderInt64',
    ],
    requiredMembers: ['VK_ERROR_OUT_OF_DATE_KHR', 'VK_SHARING_MODE_CONCURRENT', 'VK_FORMAT_R8G8B8A8_UNORM'],
  },
  fixture: {
    minSections: 1,
    minCorpusChars: 100,
    minSymbols: 1,
    minAnchors: 1,
    maxEmptyTitleRatio: 1,
    requiredSymbols: [],
    requiredAnchors: [],
    requiredMembers: [],
  },
})

/**
 * Pulls the document title, spec version and generator out of the HTML head.
 * @param {string} html
 * @returns {{title: string|null, version: string|null, generator: string|null}}
 */
export const extractSpecMeta = (html) => {
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? null
  const generator = /<meta name="generator" content="([^"]*)"/i.exec(html)?.[1] ?? null
  const version = title ? (/Vulkan[^0-9]*(\d+\.\d+\.\d+)/i.exec(title)?.[1] ?? null) : null
  return { title, version, generator }
}

/**
 * Flattens enum and bitmask members into `name -> owning type` entries.
 * @param {Record<string, any>} symbols
 */
export const buildMembers = (symbols) => {
  const members = {}
  for (const symbol of Object.values(symbols)) {
    if (symbol.kind !== 'enum' && symbol.kind !== 'bitmask') continue
    for (const member of symbol.members ?? []) {
      if (!member.name || members[member.name]) continue
      members[member.name] = {
        name: member.name,
        type: symbol.name,
        kind: symbol.kind,
        value: member.value,
        providedBy: member.providedBy ?? [],
        section: symbol.section,
      }
    }
  }
  return members
}

/**
 * Structural and content checks that must pass before the artifacts are published.
 * @param {any} dataset
 * @param {'spec'|'fixture'} [profile]
 * @returns {{level:'error'|'warn', message:string}[]}
 */
export const validateDataset = (dataset, profile = 'spec') => {
  const limits = PROFILES[profile] ?? PROFILES.spec
  const problems = []
  const add = (level, message) => problems.push({ level, message })

  const sections = dataset.sections ?? []
  const symbols = dataset.symbols ?? {}
  const anchors = dataset.anchors ?? {}
  const corpus = dataset.corpus ?? ''

  if (sections.length < limits.minSections) {
    add('error', `only ${sections.length} sections (expected >= ${limits.minSections})`)
  }
  if (corpus.length < limits.minCorpusChars) {
    add('error', `corpus is ${corpus.length} chars (expected >= ${limits.minCorpusChars})`)
  }
  if (Object.keys(symbols).length < limits.minSymbols) {
    add('error', `only ${Object.keys(symbols).length} symbols`)
  }
  if (Object.keys(anchors).length < limits.minAnchors) {
    add('error', `only ${Object.keys(anchors).length} anchors`)
  }
  if (TAG_LEAK_RE.test(corpus)) add('error', 'corpus still contains block-level HTML tags')

  const emptyTitles = sections.filter((section) => !section.title).length
  if (sections.length && emptyTitles / sections.length > limits.maxEmptyTitleRatio) {
    add('error', `${emptyTitles} of ${sections.length} sections have an empty title`)
  }

  for (const name of limits.requiredSymbols) {
    if (!symbols[name]) add('error', `required symbol missing: ${name}`)
  }
  for (const id of limits.requiredAnchors) {
    if (!(id in anchors)) add('error', `required anchor missing: ${id}`)
  }
  for (const name of limits.requiredMembers ?? []) {
    if (!dataset.members?.[name]) add('error', `required enum member missing: ${name}`)
  }

  const counts = {}
  for (const symbol of Object.values(symbols)) {
    const kind = symbol.kind ?? 'unknown'
    counts[kind] = (counts[kind] ?? 0) + 1
  }
  if ((counts.struct ?? 0) < 1) add('warn', 'no structs classified')
  if ((counts.command ?? 0) < 1) add('warn', 'no commands classified')
  if ((counts.enum ?? 0) < 1) add('warn', 'no enums classified')

  return problems
}

/**
 * Renders the specification into the dataset that gets written to disk.
 * @param {string} html
 * @param {{profile?: 'spec'|'fixture', maxFragmentChars?: number}} [options]
 */
export const buildDataset = (html, options = {}) => {
  const started = performance.now()
  const rendered = renderSpec(html, { maxFragmentChars: options.maxFragmentChars ?? MAX_FRAGMENT_CHARS })
  const dataset = {
    corpus: rendered.corpus,
    sections: rendered.sections,
    symbols: rendered.symbols,
    anchors: Object.fromEntries(rendered.anchors),
    extensions: rendered.extensions,
    members: buildMembers(rendered.symbols),
    stats: rendered.stats,
    meta: extractSpecMeta(html),
    problems: [],
    buildMs: 0,
  }
  dataset.problems = validateDataset(dataset, options.profile ?? 'spec')
  dataset.buildMs = Math.round(performance.now() - started)
  return dataset
}

/**
 * @param {any} dataset
 * @param {{format:number, sourcePath:string, sourceBytes:number, sourceSha256:string, generatedAt?:string}} info
 */
export const buildManifest = (dataset, info) => ({
  format: info.format,
  spec: {
    title: dataset.meta.title,
    version: dataset.meta.version,
    generator: dataset.meta.generator,
    source: info.sourcePath,
    bytes: info.sourceBytes,
    sha256: info.sourceSha256,
  },
  generatedAt: info.generatedAt ?? new Date().toISOString(),
  counts: {
    sections: dataset.sections.length,
    symbols: Object.keys(dataset.symbols).length,
    anchors: Object.keys(dataset.anchors).length,
    extensions: Object.keys(dataset.extensions).length,
    members: Object.keys(dataset.members ?? {}).length,
    corpusChars: dataset.corpus.length,
    vuids: Object.keys(dataset.anchors).filter((id) => id.startsWith('VUID-')).length,
  },
  checks: {
    errors: dataset.problems.filter((problem) => problem.level === 'error').map((problem) => problem.message),
    warnings: dataset.problems.filter((problem) => problem.level === 'warn').map((problem) => problem.message),
  },
  buildMs: dataset.buildMs,
})

/**
 * Writes every artifact into `dir` and returns the written paths.
 * @param {string} dir
 * @param {any} dataset
 * @param {any} manifest
 * @returns {string[]}
 */
export const writeDataset = (dir, dataset, manifest) => {
  Deno.mkdirSync(dir, { recursive: true })
  const files = [
    [ARTIFACTS.sections, JSON.stringify(dataset.sections)],
    [ARTIFACTS.corpus, dataset.corpus],
    [ARTIFACTS.symbols, JSON.stringify(dataset.symbols)],
    [ARTIFACTS.members, JSON.stringify(dataset.members ?? {})],
    [ARTIFACTS.anchors, JSON.stringify(dataset.anchors)],
    [ARTIFACTS.extensions, JSON.stringify(dataset.extensions)],
    [ARTIFACTS.manifest, JSON.stringify(manifest, null, 2) + '\n'],
  ]
  for (const [name, content] of files) Deno.writeTextFileSync(join(dir, name), content)
  return files.map(([name]) => join(dir, name))
}

/**
 * Human-readable one-block summary for the prep CLI.
 * @param {any} dataset
 */
export const summarizeDataset = (dataset) => {
  const kinds = {}
  for (const symbol of Object.values(dataset.symbols)) {
    const kind = symbol.kind ?? 'unknown'
    kinds[kind] = (kinds[kind] ?? 0) + 1
  }
  const kindText = Object.entries(kinds)
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => `${kind}=${count}`)
    .join(' ')
  return [
    `spec:       ${dataset.meta.title ?? 'unknown'}`,
    `sections:   ${dataset.sections.length}`,
    `symbols:    ${Object.keys(dataset.symbols).length} (${kindText})`,
    `members:    ${Object.keys(dataset.members ?? {}).length}`,
    `anchors:    ${Object.keys(dataset.anchors).length}`,
    `extensions: ${Object.keys(dataset.extensions).length}`,
    `corpus:     ${dataset.corpus.length} chars`,
    `build:      ${dataset.buildMs} ms`,
  ].join('\n')
}
