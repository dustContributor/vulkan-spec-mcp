import {
  DEFAULT_SEARCH_LIMIT,
  DEFAULT_SECTION_CHARS,
  DEFAULT_TOC_LIMIT,
  DEFAULT_USAGE_LIMIT,
  MAX_SEARCH_LIMIT,
  MAX_SECTION_CHARS,
  MAX_TOC_LIMIT,
  MAX_USAGE_LIMIT,
  MIN_SECTION_CHARS,
} from '../config.js'
import { getAnchor, getSection, getSymbol, resolveSection, toc } from '../dataset.js'
import * as responses from '../responses.js'
import { findUsages, search } from '../search.js'
import { clamp } from '../utils.js'

/**
 * Recognises a query that is exactly one API entity name.
 * @param {any} dataset
 * @param {string} value
 */
const definitionFor = (dataset, value) => {
  if (!value || /\s/.test(value)) return null
  const lower = value.toLowerCase()
  const symbol = dataset.symbols[value] ?? dataset.symbolsLower.get(lower)
  if (symbol) return { kind: 'symbol', symbol: getSymbol(dataset, symbol.name) }
  const member = dataset.members[value] ?? dataset.membersLower.get(lower)
  if (member) return { kind: 'member', member }
  const anchorId = dataset.names.get(lower)
  if (anchorId) {
    const anchor = getAnchor(dataset, anchorId)
    if (anchor) return { kind: 'anchor', anchor }
  }
  return null
}

/**
 * @param {any} dataset
 * @param {any} hit
 * @param {string} chapter
 */
const matchesChapter = (dataset, hit, chapter) => {
  const value = chapter.trim().toLowerCase()
  if (!value) return true
  const section = dataset.sections[hit.index]
  if (section.id.toLowerCase().startsWith(value)) return true
  if (section.number && section.number.startsWith(value)) return true
  return hit.path.some((entry) => entry.toLowerCase().includes(value))
}

/**
 * @param {any} dataset
 */
export const tools = (dataset) => [
  {
    name: 'vkspec_search',
    title: 'Search the Vulkan specification',
    description: 'Full-text search over the Vulkan specification (all registered extensions). ' +
      'Returns ranked sections with heading number, section id, ancestor path and a snippet. ' +
      'Natural-language queries and exact identifiers both work; an identifier query also returns ' +
      'the matching API definition (struct/command/enum value/limit/feature) before the search hits.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Words or a Vulkan identifier, e.g. "image layout transitions" or "VkBufferCreateInfo".',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_SEARCH_LIMIT,
          default: DEFAULT_SEARCH_LIMIT,
          description: 'Maximum number of sections to return.',
        },
        chapter: {
          type: 'string',
          description: 'Optional filter: section id prefix ("synchronization"), number prefix ("7") or path substring.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    run(args) {
      const query = String(args.query ?? '').trim()
      if (!query) throw new Error('query must be a non-empty string')
      const limit = clamp(args.limit ?? DEFAULT_SEARCH_LIMIT, 1, MAX_SEARCH_LIMIT)
      const definition = definitionFor(dataset, query)
      const result = search(dataset, query, { limit: args.chapter ? Math.max(limit * 4, 20) : limit })
      if (args.chapter) {
        result.hits = result.hits.filter((hit) => matchesChapter(dataset, hit, args.chapter)).slice(0, limit)
        result.total = result.hits.length
      }
      return responses.searchDoc(dataset, result, { definition })
    },
  },
  {
    name: 'vkspec_get_section',
    title: 'Read a Vulkan specification section',
    description: 'Returns the Markdown text of one section, addressed by section id, heading number ("7.4.2"), ' +
      'title, or any anchor (VUID, limit, feature, API definition). Long sections are paginated: ' +
      'the response states the total length and the offset to continue from.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Section id ("resources-buffers"), number ("12.1"), title, symbol name or anchor id.',
        },
        include_children: {
          type: 'boolean',
          default: false,
          description: 'Append all descendant sections (useful for whole chapters).',
        },
        max_chars: {
          type: 'integer',
          minimum: MIN_SECTION_CHARS,
          maximum: MAX_SECTION_CHARS,
          default: DEFAULT_SECTION_CHARS,
          description: 'Maximum characters to return.',
        },
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Character offset to continue from.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run(args) {
      const id = String(args.id ?? '').trim()
      if (!id) throw new Error('id must be a non-empty string')
      const lower = id.toLowerCase()
      const symbol = dataset.symbols[id] ?? dataset.symbolsLower.get(lower)
      if (symbol) return responses.symbolDoc(dataset, getSymbol(dataset, symbol.name))
      const member = dataset.members[id] ?? dataset.membersLower.get(lower)
      if (member) return responses.memberDoc(dataset, member)
      const anchorId = dataset.names.get(lower) ?? (id in dataset.anchors ? id : null)
      if (anchorId) {
        const anchor = getAnchor(dataset, anchorId)
        if (anchor) return responses.anchorDoc(dataset, anchor)
      }
      const resolved = resolveSection(dataset, id)
      if (!resolved) throw new Error(`No section, symbol or anchor named "${id}". Try vkspec_search or vkspec_toc.`)
      const section = getSection(dataset, resolved.index)
      const maxChars = clamp(args.max_chars ?? DEFAULT_SECTION_CHARS, MIN_SECTION_CHARS, MAX_SECTION_CHARS)
      return responses.sectionDoc(dataset, section, {
        offset: Math.max(0, args.offset ?? 0),
        maxChars,
        includeChildren: args.include_children === true,
      })
    },
  },
  {
    name: 'vkspec_toc',
    title: 'Browse the specification table of contents',
    description:
      'Lists sections as an indented tree. Omit parent for the top-level chapters; pass a section id/number ' +
      'to list its children. depth counts levels below the parent (1 = direct children).',
    inputSchema: {
      type: 'object',
      properties: {
        parent: { type: 'string', description: 'Section id or number whose children to list; omit for the top level.' },
        depth: {
          type: 'integer',
          minimum: 1,
          maximum: 6,
          default: 2,
          description: 'How many levels below the parent to include.',
        },
        query: { type: 'string', description: 'Only list headings whose text contains this substring.' },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_TOC_LIMIT,
          default: DEFAULT_TOC_LIMIT,
          description: 'Maximum entries.',
        },
      },
      additionalProperties: false,
    },
    run(args) {
      const entries = toc(dataset, {
        parent: args.parent ?? null,
        depth: clamp(args.depth ?? 2, 1, 6),
        query: args.query ?? null,
        limit: clamp(args.limit ?? DEFAULT_TOC_LIMIT, 1, MAX_TOC_LIMIT),
      })
      if (!entries.length) return 'No sections matched.'
      return responses.tocDoc(entries)
    },
  },
  {
    name: 'vkspec_find_usages',
    title: 'Find sections that mention an identifier',
    description: 'Exact-token search: every section that mentions a symbol, enum value, extension, limit or feature, ' +
      'with a snippet and the number of occurrences. The definition section is flagged.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Exact identifier, e.g. "VkBufferMemoryBarrier" or "VK_ACCESS_SHADER_READ_BIT".',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_USAGE_LIMIT,
          default: DEFAULT_USAGE_LIMIT,
          description: 'Maximum sections.',
        },
        exclude_definition: {
          type: 'boolean',
          default: false,
          description: 'Skip the section that defines the symbol.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
    run(args) {
      const name = String(args.name ?? '').trim()
      if (!name) throw new Error('name must be a non-empty string')
      const result = findUsages(dataset, name, {
        limit: clamp(args.limit ?? DEFAULT_USAGE_LIMIT, 1, MAX_USAGE_LIMIT),
        excludeDefinition: args.exclude_definition === true,
      })
      if (!result.total) return `No section mentions "${name}".`
      return responses.usagesDoc(result)
    },
  },
]
