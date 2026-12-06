import { resolveSection } from './dataset.js'

const cache = new WeakMap()

/**
 * Parses the spec's "Format Compatibility Classes" table into class records.
 * @param {any} dataset
 */
const parseTable = (dataset) => {
  const resolved = resolveSection(dataset, 'formats-compatibility-classes')
  if (!resolved) return null
  const section = dataset.sections[resolved.index]
  const body = dataset.corpus.slice(section.bodyStart, section.bodyEnd)
  const classes = []
  const byFormat = new Map()

  for (const line of body.split('\n')) {
    if (!line.startsWith('| ') || !line.includes('VK_FORMAT_') || !line.includes('Block size')) continue
    const cells = line.split(' | ')
    if (cells.length < 2) continue
    const first = cells[0].replace(/^\|\s*/, '').trim()
    const second = cells[1].replace(/\|+\s*$/, '').trim()
    const names = second.match(/VK_FORMAT_[A-Za-z0-9_]+/g)
    if (!names || !names.length) continue

    const blockSize = /Block size (\d+) byte/.exec(first)
    const extent = /(\d+)x(\d+)x(\d+) block extent/.exec(first)
    const texels = /(\d+) texels?\/block/.exec(first)
    const entry = {
      className: first.split(';')[0].trim(),
      blockSizeBytes: blockSize ? Number(blockSize[1]) : null,
      blockExtent: extent ? [Number(extent[1]), Number(extent[2]), Number(extent[3])] : null,
      texelsPerBlock: texels ? Number(texels[1]) : null,
      formats: names,
    }
    classes.push(entry)
    for (const name of names) if (!byFormat.has(name.toUpperCase())) byFormat.set(name.toUpperCase(), entry)
  }
  return { section: resolved.index, classes, byFormat }
}

/**
 * @param {any} dataset
 */
export const getFormatTable = (dataset) => {
  let table = cache.get(dataset)
  if (table === undefined) {
    table = parseTable(dataset)
    cache.set(dataset, table)
  }
  return table
}

/**
 * Compatibility class of one `VkFormat` value, plus every sibling format.
 * @param {any} dataset
 * @param {string} formatName
 */
export const formatCompatibility = (dataset, formatName) => {
  const name = String(formatName ?? '').trim().toUpperCase()
  if (!name) return null
  const table = getFormatTable(dataset)
  if (!table) return null
  const entry = table.byFormat.get(name)
  if (!entry) return null
  return {
    format: entry.formats.find((value) => value.toUpperCase() === name) ?? name,
    className: entry.className,
    blockSizeBytes: entry.blockSizeBytes,
    blockExtent: entry.blockExtent,
    texelsPerBlock: entry.texelsPerBlock,
    compatibleFormats: entry.formats.filter((other) => other !== name),
    section: table.section,
  }
}
