import { join } from '@std/path'
import { DATA_FORMAT, RUNTIME_DATA_DIR } from './config.js'
import { sectionAtOffset } from './utils.js'

/**
 * @typedef {Object} Dataset
 * @property {string|null} dir
 * @property {any} manifest
 * @property {string} corpus
 * @property {any[]} sections
 * @property {Record<string, any>} symbols
 * @property {Record<string, number>} anchors
 * @property {Record<string, Record<string, string>>} extensions
 * @property {number[]} starts
 * @property {Map<string, number>} byId
 * @property {Map<string, number>} byNumber
 * @property {Map<string, number[]>} byTitle
 * @property {string[][]} paths
 */

/** @param {any} section */
export const sectionLabel = (
  section,
) => (section?.number ? `${section.number}. ${section.title}` : section?.title ?? '')

/**
 * @param {any[]} sections
 * @param {number} index
 * @returns {string[]}
 */
const computePath = (sections, index) => {
  const path = []
  let current = index
  let guard = 0
  while (current !== null && current !== undefined && guard++ < 32) {
    const section = sections[current]
    if (!section) break
    path.unshift(sectionLabel(section))
    current = section.parent
  }
  return path
}

/**
 * Builds the in-memory index over already-parsed artifacts.
 * @param {any} raw
 * @returns {Dataset}
 */
export const buildIndex = (raw) => {
  const sections = raw.sections ?? []
  const corpus = raw.corpus ?? ''
  const symbols = raw.symbols ?? {}
  const members = raw.members ?? {}
  const anchors = raw.anchors ?? {}
  const extensions = raw.extensions ?? {}

  const starts = sections.map((section) => section.bodyStart)
  const lengths = sections.map((section) => Math.max(0, section.bodyEnd - section.bodyStart))
  const byId = new Map()
  const byNumber = new Map()
  const byTitle = new Map()

  const symbolsLower = new Map()
  for (const [name, symbol] of Object.entries(symbols)) symbolsLower.set(name.toLowerCase(), symbol)
  const membersLower = new Map()
  for (const [name, member] of Object.entries(members)) membersLower.set(name.toLowerCase(), member)
  const names = new Map()
  for (const id of Object.keys(anchors)) {
    if (id.startsWith('limits-')) names.set(id.slice('limits-'.length).toLowerCase(), id)
    else if (id.startsWith('features-')) names.set(id.slice('features-'.length).toLowerCase(), id)
  }

  for (let index = 0; index < sections.length; index++) {
    const section = sections[index]
    if (section.id) byId.set(section.id, index)
    if (section.number && !byNumber.has(section.number)) byNumber.set(section.number, index)
    const key = (section.title ?? '').toLowerCase()
    if (!key) continue
    const list = byTitle.get(key) ?? []
    list.push(index)
    byTitle.set(key, list)
  }

  /** @type {Dataset} */
  const dataset = {
    dir: raw.dir ?? null,
    manifest: raw.manifest ?? {},
    corpus,
    sections,
    symbols,
    members,
    anchors,
    extensions,
    starts,
    lengths,
    avgLength: lengths.length ? lengths.reduce((total, value) => total + value, 0) / lengths.length : 1,
    byId,
    byNumber,
    byTitle,
    symbolsLower,
    membersLower,
    names,
    paths: [],
  }
  dataset.paths = sections.map((_, index) => computePath(sections, index))
  return dataset
}

/**
 * Loads `data/` from disk.
 * @param {string} [dir]
 * @returns {Dataset}
 */
export const loadDataset = (dir = RUNTIME_DATA_DIR) => {
  /** @param {string} name */
  const read = (name) => Deno.readTextFileSync(join(dir, name))
  /** @param {string} name */
  const readOptional = (name) => {
    try {
      return read(name)
    } catch {
      return null
    }
  }
  let manifest
  try {
    manifest = JSON.parse(read('manifest.json'))
  } catch {
    throw new Error(`No dataset found in ${dir}. Build it first: deno task prep`)
  }
  if (manifest.format !== DATA_FORMAT) {
    throw new Error(`Dataset format ${manifest.format} does not match ${DATA_FORMAT}. Re-run: deno task prep`)
  }
  return buildIndex({
    dir,
    manifest,
    sections: JSON.parse(read('sections.json')),
    corpus: read('corpus.md'),
    symbols: JSON.parse(read('symbols.json')),
    members: JSON.parse(readOptional('members.json') ?? '{}'),
    anchors: JSON.parse(read('anchors.json')),
    extensions: JSON.parse(read('extensions.json')),
  })
}

/**
 * @param {Dataset} dataset
 * @param {number} offset
 * @returns {number}
 */
export const sectionIndexAt = (dataset, offset) => {
  if (!dataset.starts.length) return -1
  return sectionAtOffset(dataset.starts, offset)
}

/**
 * Resolves a section by id, anchor id, symbol name, heading number or title.
 * @param {Dataset} dataset
 * @param {string} ref
 * @returns {{index:number, via:string, candidates?:number}|null}
 */
export const resolveSection = (dataset, ref) => {
  if (typeof ref !== 'string') return null
  let value = ref.trim()
  if (!value) return null
  if (value.startsWith('#')) value = value.slice(1)

  const byId = dataset.byId.get(value)
  if (byId !== undefined) return { index: byId, via: 'id' }

  const symbol = dataset.symbols[value]
  if (symbol && symbol.section >= 0) return { index: symbol.section, via: 'symbol' }

  const member = dataset.members[value]
  if (member && member.section >= 0) return { index: member.section, via: 'member' }

  const lower = value.toLowerCase()
  const symbolLower = dataset.symbolsLower.get(lower)
  if (symbolLower && symbolLower.section >= 0) return { index: symbolLower.section, via: 'symbol' }

  const memberLower = dataset.membersLower.get(lower)
  if (memberLower && memberLower.section >= 0) return { index: memberLower.section, via: 'member' }

  const shortName = dataset.names.get(lower)
  if (shortName && shortName in dataset.anchors) {
    const index = sectionIndexAt(dataset, dataset.anchors[shortName])
    if (index >= 0) return { index, via: 'anchor' }
  }

  if (value in dataset.anchors) {
    const index = sectionIndexAt(dataset, dataset.anchors[value])
    if (index >= 0) return { index, via: 'anchor' }
  }

  const byNumber = dataset.byNumber.get(value)
  if (byNumber !== undefined) return { index: byNumber, via: 'number' }

  const exact = dataset.byTitle.get(lower)
  if (exact && exact.length) return { index: exact[0], via: 'title' }

  const matches = []
  for (const [title, indices] of dataset.byTitle) {
    if (title.includes(lower)) matches.push(...indices)
  }
  if (matches.length) {
    const index = Math.min(...matches)
    return { index, via: 'title-partial', candidates: matches.length }
  }
  return null
}

/**
 * @param {Dataset} dataset
 * @param {number} index
 */
export const getSection = (dataset, index) => {
  const section = dataset.sections[index]
  if (!section) return null
  return {
    index,
    ...section,
    label: sectionLabel(section),
    path: dataset.paths[index] ?? [],
    body: dataset.corpus.slice(section.bodyStart, section.bodyEnd),
  }
}

/**
 * @param {Dataset} dataset
 * @param {number} index
 */
export const getSectionBody = (dataset, index) => {
  const section = dataset.sections[index]
  return section ? dataset.corpus.slice(section.bodyStart, section.bodyEnd) : ''
}

/**
 * @param {Dataset} dataset
 * @param {string} name
 */
export const getSymbol = (dataset, name) => {
  const symbol = dataset.symbols[name]
  if (!symbol) return null
  const section = dataset.sections[symbol.section]
  return {
    ...symbol,
    fragment: dataset.corpus.slice(symbol.fragmentStart, symbol.fragmentEnd),
    sectionLabel: section ? sectionLabel(section) : null,
    path: dataset.paths[symbol.section] ?? [],
  }
}

/**
 * @param {Dataset} dataset
 * @param {string} name
 */
export const getMember = (dataset, name) => dataset.members[name] ?? null

/**
 * @param {Dataset} dataset
 * @param {string} id
 * @param {number} [length]
 */
export const getAnchor = (dataset, id, length = 600) => {
  const offset = dataset.anchors[id]
  if (offset === undefined) return null
  const index = sectionIndexAt(dataset, offset)
  return {
    id,
    offset,
    section: index,
    text: dataset.corpus.slice(offset, offset + length),
  }
}

/**
 * @param {Dataset} dataset
 * @param {number} index
 */
export const descendants = (dataset, index) => {
  const out = []
  /** @param {number} current @param {number} depth */
  const walk = (current, depth) => {
    for (const child of dataset.sections[current]?.children ?? []) {
      out.push({ index: child, depth })
      walk(child, depth + 1)
    }
  }
  walk(index, 1)
  return out
}

/**
 * @param {Dataset} dataset
 * @param {{parent?:string|null, depth?:number, query?:string|null, limit?:number}} [options]
 */
export const toc = (dataset, options = {}) => {
  const parent = options.parent ?? null
  const depth = options.depth ?? 2
  const limit = options.limit ?? 200
  const needle = options.query ? options.query.toLowerCase() : null
  const out = []

  /** @param {number} index @param {number} level */
  const push = (index, level) => {
    if (out.length >= limit) return
    const section = dataset.sections[index]
    if (!section) return
    const label = sectionLabel(section)
    if (!needle || label.toLowerCase().includes(needle)) {
      out.push({ index, depth: level, id: section.id, number: section.number, title: section.title, label })
    }
    if (level < depth) { for (const child of section.children) push(child, level + 1) }
  }

  if (parent) {
    const resolved = resolveSection(dataset, parent)
    if (!resolved) return out
    for (const child of dataset.sections[resolved.index].children) push(child, 1)
    return out
  }
  for (let index = 0; index < dataset.sections.length; index++) {
    if (dataset.sections[index].parent === null) push(index, 1)
  }
  return out
}
