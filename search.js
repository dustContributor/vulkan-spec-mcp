import { BM25_B, BM25_K1, CHANGELOG_PENALTY, DEFAULT_SEARCH_LIMIT, SNIPPET_CHARS, STOPWORDS } from './config.js'
import { sectionIndexAt, sectionLabel } from './dataset.js'
import { escapeRegExp, sectionAtOffset, stripMarkdown } from './utils.js'

const TOKEN_RE = /[A-Za-z0-9_]+/g
const IDENTIFIER_RE = /^(?:Vk[A-Z]|vk[a-z]|VK_|VUID-|Op[A-Z]|[a-z]+[A-Z])/
const MAX_MATCHES_PER_TERM = 100000
const MAX_POSITIONS_PER_SECTION = 30

/**
 * Splits a query into groups of term variants. The first variant of each group
 * is the literal token; the others are lower-weight fallbacks (camel-case parts,
 * singular form) used to improve recall without diluting exact identifier hits.
 * @param {string} query
 * @returns {{text:string, weight:number}[][]}
 */
export const parseQuery = (query) => {
  const groups = []
  for (const token of String(query).match(TOKEN_RE) ?? []) {
    const lower = token.toLowerCase()
    const identifier = IDENTIFIER_RE.test(token)
    if (!identifier && (STOPWORDS.has(lower) || lower.length < 2)) continue
    const variants = [{ text: lower, weight: 1, fallback: false }]
    if (/[a-z][A-Z]/.test(token)) {
      for (const part of token.split(/(?=[A-Z])/)) {
        if (part.length > 2) variants.push({ text: part.toLowerCase(), weight: 0.5, fallback: true })
      }
    }
    if (lower.endsWith('s') && lower.length > 4) {
      variants.push({ text: lower.slice(0, -1), weight: 0.5, fallback: true })
    }
    const seen = new Set()
    const unique = []
    for (const variant of variants) {
      if (seen.has(variant.text)) continue
      seen.add(variant.text)
      unique.push(variant)
    }
    groups.push(unique)
  }
  return groups
}

/**
 * Counts boundary-delimited occurrences of `text`, per section.
 * @param {any} dataset
 * @param {string} text
 * @param {Map<number, number[]>|null} positions absolute match offsets per section
 * @returns {Map<number, number>}
 */
const scanTerm = (dataset, text, positions) => {
  const counts = new Map()
  const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(text)}(?![A-Za-z0-9_])`, 'gi')
  let match
  let hits = 0
  while ((match = re.exec(dataset.corpus))) {
    const index = sectionAtOffset(dataset.starts, match.index)
    counts.set(index, (counts.get(index) ?? 0) + 1)
    if (positions) {
      const list = positions.get(index) ?? []
      if (list.length < MAX_POSITIONS_PER_SECTION) list.push(match.index)
      positions.set(index, list)
    }
    if (++hits >= MAX_MATCHES_PER_TERM) break
  }
  return counts
}

/**
 * @param {number} total
 * @param {number} df
 */
const idf = (total, df) => Math.log(1 + (total - df + 0.5) / (df + 0.5))

/**
 * Picks the match offset whose surrounding window holds the most matches.
 * @param {number[]} offsets
 * @param {number} size
 */
const pickWindow = (offsets, size) => {
  if (!offsets.length) return null
  let best = offsets[0]
  let bestCount = -1
  for (const offset of offsets) {
    const start = offset - Math.floor(size / 3)
    let count = 0
    for (const other of offsets) {
      if (other >= start && other < start + size) count++
    }
    if (count > bestCount) {
      bestCount = count
      best = offset
    }
  }
  return best
}

/**
 * Builds a plain-text snippet around the densest cluster of matches, with the
 * query terms bolded.
 * @param {any} dataset
 * @param {number[]} offsets
 * @param {{text:string, weight:number}[][]} groups
 * @param {number} [size]
 */
export const snippetFor = (dataset, offsets, groups, size = SNIPPET_CHARS) => {
  const center = pickWindow(offsets, size)
  if (center === null) return null
  let start = Math.max(0, Math.min(center - Math.floor(size / 3), dataset.corpus.length - size))
  let end = Math.min(dataset.corpus.length, start + size)
  if (start > 0) {
    const space = dataset.corpus.indexOf(' ', start)
    if (space !== -1 && space - start < 40) start = space + 1
  }
  if (end < dataset.corpus.length) {
    const space = dataset.corpus.lastIndexOf(' ', end)
    if (space !== -1 && end - space < 40) end = space
  }
  let text = stripMarkdown(dataset.corpus.slice(start, end))
  const terms = [...new Set(groups.flat().map((variant) => variant.text))].filter(Boolean).sort((a, b) =>
    b.length - a.length
  )
  if (terms.length) {
    const re = new RegExp(`(?<![A-Za-z0-9_])((?:${terms.map(escapeRegExp).join('|')}))(?![A-Za-z0-9_])`, 'gi')
    text = text.replace(re, '**$1**')
  }
  if (start > 0) text = '… ' + text
  if (end < dataset.corpus.length) text = text + ' …'
  return text
}

/**
 * @param {any} dataset
 * @param {number} index
 */
const describeSection = (dataset, index) => {
  const section = dataset.sections[index]
  return {
    index,
    id: section.id,
    number: section.number,
    title: section.title,
    label: sectionLabel(section),
    path: dataset.paths[index] ?? [],
  }
}

/**
 * Ranks sections for a query.
 * @param {any} dataset
 * @param {string} query
 * @param {{limit?:number, maxLimit?:number}} [options]
 */
export const search = (dataset, query, options = {}) => {
  const started = performance.now()
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_SEARCH_LIMIT, options.maxLimit ?? 50))
  const groups = parseQuery(query)
  if (!groups.length) {
    return { query, groups: [], hits: [], total: 0, empty: true, elapsedMs: 0 }
  }

  const sectionCount = dataset.sections.length
  const positions = new Map()
  const termStats = groups.map((variants) => {
    const stats = []
    let primaryHit = false
    for (const variant of variants) {
      if (variant.fallback && primaryHit) continue
      const counts = scanTerm(dataset, variant.text, positions)
      if (counts.size) {
        stats.push({ ...variant, counts, df: counts.size })
        if (!variant.fallback) primaryHit = true
      }
    }
    return stats
  })
  const groupIdf = termStats.map((stats) => (stats.length ? idf(sectionCount, stats[0].df) : 0))

  const accumulated = new Map()
  termStats.forEach((stats, groupIndex) => {
    for (const stat of stats) {
      const weight = stat.weight * idf(sectionCount, stat.df)
      for (const [index, tf] of stat.counts) {
        const entry = accumulated.get(index) ?? { score: 0, coverage: new Set(), matches: 0 }
        const length = dataset.lengths[index] || 1
        const norm = BM25_K1 * (1 - BM25_B + BM25_B * (length / dataset.avgLength))
        entry.score += weight * ((tf * (BM25_K1 + 1)) / (tf + norm))
        entry.coverage.add(groupIndex)
        entry.matches += tf
        accumulated.set(index, entry)
      }
    }
  })

  const phrase = groups.length > 1 ? groups.map((variants) => variants[0].text).join(' ') : null
  const boostWeight = groups.length === 1 ? 6 : 3
  const boostSections = new Map()
  for (const group of groups) {
    const key = group[0].text
    const symbol = dataset.symbolsLower.get(key)
    if (symbol) boostSections.set(key, symbol.section)
    const member = dataset.membersLower.get(key)
    if (member) boostSections.set(key, member.section)
    const anchorId = dataset.names.get(key)
    if (anchorId) boostSections.set(key, sectionIndexAt(dataset, dataset.anchors[anchorId]))
  }

  const scored = []
  for (const [index, entry] of accumulated) {
    const section = dataset.sections[index]
    const title = (section.title ?? '').toLowerCase()
    const path = (dataset.paths[index] ?? []).join(' ').toLowerCase()
    for (const [groupIndex, variants] of groups.entries()) {
      if (!entry.coverage.has(groupIndex)) continue
      if (variants.some((variant) => title.includes(variant.text))) entry.score += 1.8 * groupIdf[groupIndex]
      if (variants.some((variant) => path.includes(variant.text))) entry.score += 0.4 * groupIdf[groupIndex]
      if (boostSections.get(variants[0].text) === index) entry.score += boostWeight * groupIdf[groupIndex]
    }
    if (phrase && phrase.length >= 6) {
      const body = dataset.corpus.slice(section.bodyStart, section.bodyEnd).toLowerCase()
      if (body.includes(phrase)) entry.score += 2
    }
    entry.score *= 0.5 + 0.5 * (entry.coverage.size / groups.length)
    if (CHANGELOG_PENALTY.test(sectionLabel(section))) entry.score *= 0.5
    scored.push({ index, score: entry.score, coverage: entry.coverage.size, matches: entry.matches })
  }

  const minimum = Math.ceil(groups.length / 2)
  let ranked = scored.filter((hit) => hit.coverage >= minimum)
  if (!ranked.length) ranked = scored
  ranked.sort((a, b) => (b.score - a.score) || (a.index - b.index))

  const hits = ranked.slice(0, limit).map((hit) => ({
    ...describeSection(dataset, hit.index),
    score: Number(hit.score.toFixed(3)),
    coverage: hit.coverage,
    matches: hit.matches,
    snippet: snippetFor(dataset, positions.get(hit.index) ?? [], groups),
  }))

  return { query, groups, hits, total: ranked.length, empty: false, elapsedMs: Math.round(performance.now() - started) }
}

/**
 * Sections that mention an exact token, ordered by occurrence count.
 * @param {any} dataset
 * @param {string} name
 * @param {{limit?:number, excludeDefinition?:boolean}} [options]
 */
export const findUsages = (dataset, name, options = {}) => {
  const term = String(name ?? '').trim()
  if (!term) return { name: term, hits: [], total: 0 }
  const positions = new Map()
  const counts = scanTerm(dataset, term, positions)
  const definition = dataset.symbols[term]?.section ?? null
  const groups = [[{ text: term.toLowerCase(), weight: 1 }]]
  const hits = []
  for (const [index, count] of counts) {
    if (options.excludeDefinition && index === definition) continue
    hits.push({
      ...describeSection(dataset, index),
      count,
      definition: index === definition,
      snippet: snippetFor(dataset, positions.get(index) ?? [], groups),
    })
  }
  hits.sort((a, b) => (b.count - a.count) || (a.index - b.index))
  const limit = options.limit ?? 20
  return { name: term, hits: hits.slice(0, limit), total: hits.length }
}
