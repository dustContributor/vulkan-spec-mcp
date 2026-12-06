import { DEFAULT_SECTION_CHARS, MAX_FRAGMENT_CHARS } from './config.js'
import { descendants, sectionLabel } from './dataset.js'
import { formatBytes } from './utils.js'

/** @param {any} dataset */
const specName = (dataset) => dataset.manifest?.spec?.title ?? 'Vulkan specification'

/**
 * @param {any} dataset
 * @param {number} index
 */
export const sectionRef = (dataset, index) => {
  const section = dataset.sections[index]
  if (!section) return `#${index}`
  return `${sectionLabel(section)} (#${section.id})`
}

/**
 * @param {any} dataset
 * @param {{kind:string, symbol?:any, member?:any, anchor?:any}} definition
 */
const definitionBlock = (dataset, definition) => {
  if (definition.kind === 'symbol') {
    const symbol = definition.symbol
    const provided = symbol.providedBy?.length ? ` (provided by ${symbol.providedBy.join(', ')})` : ''
    const lines = [
      `Definition: ${symbol.name} — ${symbol.kind}${provided}`,
      `Section: ${sectionRef(dataset, symbol.section)}`,
    ]
    if (symbol.proto) lines.push('```c', symbol.proto, '```')
    return lines.join('\n')
  }
  if (definition.kind === 'member') {
    const member = definition.member
    return [
      `Definition: ${member.name} — ${member.kind} value of ${member.type}${
        member.value ? ` (= ${member.value})` : ''
      }`,
      `Section: ${sectionRef(dataset, member.section)}`,
    ].join('\n')
  }
  return [
    `Definition: ${definition.anchor.id}`,
    `Section: ${sectionRef(dataset, definition.anchor.section)}`,
    '',
    definition.anchor.text.slice(0, 400),
  ].join('\n')
}

/**
 * @param {any} dataset
 * @param {any} result
 * @param {{definition?:any}} [options]
 */
export const searchDoc = (dataset, result, options = {}) => {
  const lines = []
  if (options.definition) lines.push(definitionBlock(dataset, options.definition), '')
  if (result.empty) {
    lines.push(`No searchable terms in "${result.query}" — every word was a stopword. Try a more specific query.`)
    return lines.join('\n')
  }
  lines.push(`Spec: ${specName(dataset)}`)
  lines.push(`Query: "${result.query}" — ${result.total} matching section(s) in ${result.elapsedMs} ms`, '')
  result.hits.forEach((hit, index) => {
    lines.push(`${index + 1}. ${hit.label}  #${hit.id}  score ${hit.score}`)
    if (hit.path.length > 1) lines.push(`   in: ${hit.path.slice(0, -1).join(' → ')}`)
    if (hit.snippet) lines.push(`   ${hit.snippet}`)
    lines.push('')
  })
  lines.push('Read a section with vkspec_get_section id="<id>"; look up an API entity with vkspec_lookup_symbol.')
  return lines.join('\n').trimEnd()
}

/**
 * @param {any} dataset
 * @param {any} section
 * @param {{offset?:number, maxChars?:number, includeChildren?:boolean}} [options]
 */
export const sectionDoc = (dataset, section, options = {}) => {
  const offset = Math.max(0, options.offset ?? 0)
  const maxChars = options.maxChars ?? DEFAULT_SECTION_CHARS
  const lines = [`# ${section.label}`, `id: ${section.id}`, `path: ${section.path.join(' → ')}`]
  const children = (section.children ?? []).map((index) => sectionRef(dataset, index))
  if (children.length) {
    lines.push(`children (${children.length}): ${children.slice(0, 12).join(', ')}${children.length > 12 ? ', …' : ''}`)
  }
  lines.push(`spec: ${specName(dataset)} — vkspec.html#${section.id}`, '')

  let body = section.body
  if (options.includeChildren) {
    for (const child of descendants(dataset, section.index)) {
      const childSection = dataset.sections[child.index]
      body += `\n\n## ${sectionLabel(childSection)}\n\n${
        dataset.corpus.slice(childSection.bodyStart, childSection.bodyEnd)
      }`
    }
  }

  const slice = body.slice(offset, offset + maxChars)
  lines.push(slice)
  if (offset + maxChars < body.length) {
    const end = offset + slice.length
    lines.push(
      '',
      `[Section continues: showing characters ${offset}-${end} of ${body.length}. Call again with offset=${end}.]`,
    )
  } else if (offset > 0) {
    lines.push('', `[End of section: ${body.length} characters total.]`)
  }
  return lines.join('\n').trimEnd()
}

/**
 * @param {any} dataset
 * @param {any} symbol
 */
export const symbolDoc = (dataset, symbol) => {
  const provided = symbol.providedBy?.length ? ` (provided by ${symbol.providedBy.join(', ')})` : ''
  const lines = [`${symbol.name} — ${symbol.kind}${provided}`, `section: ${sectionRef(dataset, symbol.section)}`]
  if (symbol.kind === 'command') {
    lines.push(`returns: ${symbol.returns ?? 'void'}`)
    if (symbol.params?.length) {
      lines.push(
        `params: ${symbol.params.map((param) => `${param.name}: ${param.type}${param.array ?? ''}`).join(', ')}`,
      )
    }
  }
  if (symbol.kind === 'struct' && symbol.members?.length) {
    lines.push('members:')
    for (const member of symbol.members) lines.push(`- ${member.name}: ${member.type}${member.array ?? ''}`)
  }
  if ((symbol.kind === 'enum' || symbol.kind === 'bitmask') && symbol.members?.length) {
    lines.push(`values (${symbol.members.length}):`)
    for (const member of symbol.members.slice(0, 40)) {
      const value = member.value ? ` = ${member.value}` : ''
      const source = member.providedBy?.length ? ` (${member.providedBy.join(', ')})` : ''
      lines.push(`- ${member.name}${value}${source}`)
    }
    if (symbol.members.length > 40) lines.push(`- … ${symbol.members.length - 40} more`)
  }
  if (symbol.fragment) {
    lines.push('', '--- spec text ---', '', symbol.fragment)
    if (symbol.fragment.length >= MAX_FRAGMENT_CHARS) {
      const id = dataset.sections[symbol.section].id
      lines.push(
        '',
        `[Definition block truncated at ${MAX_FRAGMENT_CHARS} characters. Read the section with vkspec_get_section id="${id}".]`,
      )
    }
  }
  return lines.join('\n').trimEnd()
}

/**
 * @param {any} dataset
 * @param {any} member
 */
export const memberDoc = (dataset, member) => {
  const kind = member.kind === 'bitmask' ? 'bit flag' : 'enum value'
  const lines = [`${member.name} — ${kind} of ${member.type}`]
  if (member.value) lines.push(`value: ${member.value}`)
  if (member.providedBy?.length) lines.push(`provided by: ${member.providedBy.join(', ')}`)
  lines.push(`section: ${sectionRef(dataset, member.section)}`, '')
  lines.push(`Read the enum and its other values with vkspec_lookup_symbol name="${member.type}".`)
  return lines.join('\n')
}

/**
 * @param {any} dataset
 * @param {any} anchor
 */
export const anchorDoc = (dataset, anchor) =>
  [anchor.id, `section: ${sectionRef(dataset, anchor.section)}`, '', anchor.text.trim().slice(0, 800)].join('\n')

/**
 * @param {{depth:number,label:string,id:string}[]} entries
 */
export const tocDoc = (entries) =>
  entries.map((entry) => `${'  '.repeat(Math.max(0, entry.depth - 1))}${entry.label}  #${entry.id}`).join('\n')

/**
 * @param {any} result
 */
export const usagesDoc = (result) => {
  const lines = [`${result.name} — ${result.total} section(s) mention it`, '']
  result.hits.forEach((hit, index) => {
    const matches = `${hit.count} match${hit.count === 1 ? '' : 'es'}`
    lines.push(`${index + 1}. ${hit.label}  #${hit.id}  (${matches}${hit.definition ? ', definition' : ''})`)
    if (hit.snippet) lines.push(`   ${hit.snippet}`)
  })
  return lines.join('\n')
}

/**
 * @param {{name:string,status:string,supersededBy?:string,supersededByType?:string,promotedToCoreVersion?:string,extensionType?:string,note?:string}[]} results
 */
export const modernizeDoc = (results) => {
  const lines = []
  for (const result of results) {
    if (result.status === 'unknown') {
      lines.push(`${result.name} — unknown (${result.note})`)
      continue
    }
    if (result.status === 'current') {
      lines.push(`${result.name} — current${result.extensionType ? ` (${result.extensionType})` : ''}`)
      continue
    }
    if (result.status === 'deprecated_no_replacement') {
      lines.push(`${result.name} — deprecated without replacement`)
      continue
    }
    const target = result.supersededByType === 'core_version'
      ? result.supersededBy
      : `${result.supersededBy}${result.promotedToCoreVersion ? ` → ${result.promotedToCoreVersion}` : ''}`
    lines.push(`${result.name} — ${result.status} → ${target}`)
  }
  return lines.join('\n')
}

/**
 * @param {any} result
 */
export const formatCompatDoc = (result) => {
  const lines = [`${result.format}`, `class: ${result.className}`]
  if (result.blockSizeBytes) lines.push(`block size: ${result.blockSizeBytes} bytes`)
  if (result.blockExtent) lines.push(`block extent: ${result.blockExtent.join('x')}`)
  if (result.texelsPerBlock) lines.push(`texels per block: ${result.texelsPerBlock}`)
  lines.push(
    `compatible formats (${result.compatibleFormats.length}): ${result.compatibleFormats.join(', ') || 'none'}`,
  )
  return lines.join('\n')
}

/**
 * @param {any} dataset
 * @param {{vuids:any[], extensions:any[], symbols:any[], members:any[], limits:any[]}} result
 */
export const explainDoc = (dataset, result) => {
  const lines = []
  if (result.vuids.length) {
    lines.push(`VUIDs (${result.vuids.length}):`)
    for (const entry of result.vuids) {
      lines.push(`- ${entry.id} — ${sectionRef(dataset, entry.section)}`, `  ${entry.text.slice(0, 300)}`)
    }
    lines.push('')
  }
  if (result.extensions.length) {
    lines.push(`Extensions (${result.extensions.length}):`)
    for (const entry of result.extensions) {
      const status = entry.status && entry.status !== 'current'
        ? ` (${entry.status}${entry.supersededBy ? ` → ${entry.supersededBy}` : ''})`
        : ''
      lines.push(`- ${entry.name} — ${entry.extensionType ?? 'extension'}${status}`)
    }
    lines.push('')
  }
  if (result.symbols.length) {
    lines.push(`Types (${result.symbols.length}):`)
    for (const entry of result.symbols) {
      lines.push(`- ${entry.name} — ${entry.kind} in ${sectionRef(dataset, entry.section)}`)
    }
    lines.push('')
  }
  if (result.members.length) {
    lines.push(`Enum values (${result.members.length}):`)
    for (const entry of result.members) {
      lines.push(`- ${entry.name} — value of ${entry.type} in ${sectionRef(dataset, entry.section)}`)
    }
    lines.push('')
  }
  if (result.limits.length) {
    lines.push(`Limits/features (${result.limits.length}):`)
    for (const entry of result.limits) lines.push(`- ${entry.name} — ${sectionRef(dataset, entry.section)}`)
    lines.push('')
  }
  if (!lines.length) {
    return 'Nothing recognisable as a VUID, extension, Vulkan type, enum value, limit or feature was found in the text.'
  }
  return lines.join('\n').trimEnd()
}

/**
 * @param {any} dataset
 */
export const statusDoc = (dataset) => {
  const manifest = dataset.manifest ?? {}
  const counts = manifest.counts ?? {}
  return [
    `spec: ${manifest.spec?.title ?? 'unknown'}`,
    `generator: ${manifest.spec?.generator ?? 'unknown'}`,
    `source: ${manifest.spec?.source ?? 'unknown'} (${formatBytes(manifest.spec?.bytes ?? 0)}, sha256 ${
      manifest.spec?.sha256 ?? 'n/a'
    })`,
    `generated: ${manifest.generatedAt ?? 'unknown'}`,
    `sections: ${counts.sections} | symbols: ${counts.symbols} | members: ${counts.members} | anchors: ${counts.anchors} | extensions: ${counts.extensions}`,
    `corpus: ${counts.corpusChars} chars | VUIDs: ${counts.vuids}`,
    `checks: ${manifest.checks?.errors?.length ?? 0} error(s), ${manifest.checks?.warnings?.length ?? 0} warning(s)`,
    `data dir: ${dataset.dir ?? 'unknown'}`,
  ].join('\n')
}
