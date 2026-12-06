import { getAnchor, getSection, getSymbol, resolveSection } from '../dataset.js'
import { formatCompatibility } from '../formats.js'
import { modernizeCheck } from '../modernize.js'
import * as responses from '../responses.js'

/**
 * @param {any} dataset
 * @param {string} value
 * @returns {string[]}
 */
const suggest = (dataset, value) => {
  const needle = value.toLowerCase()
  const found = []
  for (const name of Object.keys(dataset.symbols)) {
    if (found.length >= 10) break
    if (name.toLowerCase().includes(needle)) found.push(name)
  }
  for (const name of Object.keys(dataset.members)) {
    if (found.length >= 10) break
    if (name.toLowerCase().includes(needle)) found.push(name)
  }
  for (const name of dataset.names.keys()) {
    if (found.length >= 10) break
    if (name.includes(needle)) found.push(name)
  }
  return [...new Set(found)].slice(0, 10)
}

/**
 * @param {any} dataset
 */
export const tools = (dataset) => [
  {
    name: 'vkspec_lookup_symbol',
    title: 'Look up a Vulkan API entity',
    description: 'Exact lookup of a struct, command, enum, bitmask, handle, typedef, enum value/bit flag, extension, ' +
      'limit or feature. Returns the declaration, members/values, "provided by" versions or extensions, ' +
      'and for API definitions the spec text (parameter descriptions and valid usage).',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description:
            'VkStruct, vkCommand, VkEnum, VK_ENUM_VALUE, VK_KHR_extension, limit (maxMemoryAllocationCount), feature (shaderInt64), VUID-… or section anchor id.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
    run(args) {
      const name = String(args.name ?? '').trim()
      if (!name) throw new Error('name must be a non-empty string')
      const lower = name.toLowerCase()

      const symbol = dataset.symbols[name] ?? dataset.symbolsLower.get(lower)
      if (symbol) return responses.symbolDoc(dataset, getSymbol(dataset, symbol.name))

      const member = dataset.members[name] ?? dataset.membersLower.get(lower)
      if (member) return responses.memberDoc(dataset, member)

      const anchorId = dataset.names.get(lower) ?? (name in dataset.anchors ? name : null)
      if (anchorId) {
        const anchor = getAnchor(dataset, anchorId)
        if (anchor) return responses.anchorDoc(dataset, anchor)
      }

      const extension = dataset.extensions[name] ?? dataset.extensions[name.toUpperCase()]
      if (extension) {
        const lines = [`${name} — extension`]
        for (const [key, value] of Object.entries(extension)) lines.push(`${key}: ${value}`)
        return lines.join('\n')
      }

      const resolved = resolveSection(dataset, name)
      if (resolved) return responses.sectionDoc(dataset, getSection(dataset, resolved.index), {})

      const suggestions = suggest(dataset, name)
      const hint = suggestions.length ? `\nClosest matches: ${suggestions.join(', ')}` : ''
      return `No Vulkan entity named "${name}".${hint}\nUse vkspec_search for free-text queries.`
    },
  },
  {
    name: 'vkspec_modernize_check',
    title: 'Check extensions for promotion or deprecation',
    description:
      "Checks extension names against the specification's own promotion/deprecation records. For each name: " +
      'current, promoted (to another extension or a core version, with the chain), deprecated, obsoleted, ' +
      'deprecated without replacement, or unknown. Use before generating or reviewing Vulkan code.',
    inputSchema: {
      type: 'object',
      properties: {
        names: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'Extension names, e.g. ["VK_KHR_draw_indirect_count", "VK_EXT_debug_marker"].',
        },
      },
      required: ['names'],
      additionalProperties: false,
    },
    run(args) {
      const names = Array.isArray(args.names) ? args.names.map((name) => String(name)) : []
      if (!names.length) throw new Error('names must be a non-empty array of extension names')
      return responses.modernizeDoc(modernizeCheck(dataset, names))
    },
  },
  {
    name: 'vkspec_format_compatibility',
    title: 'Format compatibility class of a VkFormat',
    description: 'Compatibility class of one VkFormat: texel block size, block extent, texels per block, and every ' +
      'other format in the same class (formats that can alias it through a mutable-format image view). ' +
      'Parsed from the spec\'s "Format Compatibility Classes" table. Does not cover runtime feature support.',
    inputSchema: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          description: 'VkFormat value, e.g. "VK_FORMAT_R8G8B8A8_UNORM" or "VK_FORMAT_ASTC_4x4_UNORM_BLOCK".',
        },
      },
      required: ['format'],
      additionalProperties: false,
    },
    run(args) {
      const format = String(args.format ?? '').trim()
      if (!format) throw new Error('format must be a non-empty string')
      const result = formatCompatibility(dataset, format)
      if (!result) {
        return `No compatibility class found for "${format}". Check the VkFormat name; VK_FORMAT_UNDEFINED has no class.`
      }
      return responses.formatCompatDoc(result)
    },
  },
]
