import { getAnchor } from '../dataset.js'
import { modernizeCheck } from '../modernize.js'
import * as responses from '../responses.js'

const VUID_RE = /VUID-[A-Za-z0-9]+-[A-Za-z0-9]+-\d+/g
const EXTENSION_RE = /\bVK_[A-Z][A-Z0-9]*(?:_[A-Za-z0-9]+)+\b/g
const IDENTIFIER_RE = /\b(?:Vk[A-Z]\w*|VK_[A-Za-z0-9_]+|[a-z][A-Za-z0-9]*[A-Z]\w*)\b/g

/** @param {string[]} values */
const unique = (values) => [...new Set(values)]

/**
 * @param {any} dataset
 */
export const tools = (dataset) => [
  {
    name: 'vkspec_explain',
    title: 'Explain Vulkan identifiers found in arbitrary text',
    description: 'Auto-detects and resolves every VUID, extension name, Vulkan type, enum value, limit and feature ' +
      'mentioned in a blob of text — validation-layer stderr, a captured struct dump, a shader log — so the ' +
      'caller does not need to know which lookup tool applies to which token. Unresolved tokens are dropped.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Raw text containing Vulkan identifiers (validation errors, struct dumps, logs).',
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    run(args) {
      const text = String(args.text ?? '')
      if (!text.trim()) throw new Error('text must be a non-empty string')

      const vuidIds = unique(text.match(VUID_RE) ?? [])
      const extensionNames = unique(text.match(EXTENSION_RE) ?? []).filter((name) => dataset.extensions[name])
      const identifiers = unique(text.match(IDENTIFIER_RE) ?? [])

      const vuids = []
      for (const id of vuidIds) {
        const anchor = getAnchor(dataset, id)
        if (anchor) vuids.push({ id, section: anchor.section, text: anchor.text })
      }

      const extensions = extensionNames.map((name) => {
        const status = modernizeCheck(dataset, [name])[0]
        return {
          name,
          status: status.status,
          supersededBy: status.supersededBy,
          extensionType: dataset.extensions[name]['Extension Type'] ?? null,
        }
      })

      const symbols = []
      const members = []
      const limits = []
      for (const name of identifiers) {
        if (extensionNames.includes(name)) continue
        const symbol = dataset.symbols[name] ?? dataset.symbolsLower.get(name.toLowerCase())
        if (symbol) {
          symbols.push({ name: symbol.name, kind: symbol.kind, section: symbol.section })
          continue
        }
        const member = dataset.members[name] ?? dataset.membersLower.get(name.toLowerCase())
        if (member) {
          members.push({ name: member.name, type: member.type, section: member.section })
          continue
        }
        const anchorId = dataset.names.get(name.toLowerCase())
        if (anchorId) {
          const anchor = getAnchor(dataset, anchorId)
          if (anchor) limits.push({ name, section: anchor.section })
        }
      }

      return responses.explainDoc(dataset, { vuids, extensions, symbols, members, limits })
    },
  },
  {
    name: 'vkspec_status',
    title: 'Show the indexed specification version and build info',
    description:
      'Reports which specification build is being served (title, generator, source file, sha256, build time), ' +
      'artifact counts and self-check results. Check this before trusting a result as current.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run() {
      return responses.statusDoc(dataset)
    },
  },
]
