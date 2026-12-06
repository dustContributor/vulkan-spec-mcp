/**
 * Classification of Vulkan API prototypes extracted from `listingblock`s.
 *
 * Every function here is pure and works on the plain text of a `<pre>` block
 * (comment lines included), so it can be unit-tested without HTML.
 */

const PROVIDED_BY_RE = /^\/\/\s*Provided by\s+(.+)$/

/**
 * @typedef SymbolMember
 * @property {string} name
 * @property {string|null} value
 * @property {string[]} providedBy
 * @property {string} [type]
 * @property {string|null} [array]
 */

/**
 * @typedef Symbol
 * @property {string} name
 * @property {string} kind
 * @property {number} section
 * @property {string|null} proto
 * @property {string[]} providedBy
 * @property {SymbolMember[]} members
 * @property {SymbolMember[]} params
 * @property {string|null} returns
 * @property {number} fragmentStart
 * @property {number} fragmentEnd
 */

/**
 * Collects every `// Provided by X` declaration in a prototype block.
 * @param {string} code
 * @returns {string[]}
 */
export const parseProvidedBy = (code) => {
  const found = []
  for (const line of code.split('\n')) {
    const match = PROVIDED_BY_RE.exec(line.trim())
    if (!match) continue
    for (const part of match[1].split(',')) {
      const value = part.trim()
      if (value && !found.includes(value)) found.push(value)
    }
  }
  return found
}

/**
 * Parses the members of a `typedef struct X { ... } X;` block.
 * @param {string} code
 * @returns {SymbolMember[]}
 */
export const parseStructMembers = (code) => {
  const open = code.indexOf('{')
  const close = code.lastIndexOf('}')
  if (open < 0 || close <= open) return []
  const members = []
  for (const raw of code.slice(open + 1, close).split(';')) {
    const declaration = raw.replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ').trim()
    if (!declaration) continue
    const match = /^(.*?)\s*\b([A-Za-z_]\w*)\s*((?:\[[^\]]*\])*)$/.exec(declaration)
    if (!match) continue
    const type = match[1].trim()
    if (!type) continue
    members.push({
      name: match[2],
      type,
      array: match[3] || null,
      value: null,
      providedBy: [],
    })
  }
  return members
}

/**
 * Parses enum / bitmask members, including their `// Provided by` annotations.
 * @param {string} code
 * @returns {SymbolMember[]}
 */
export const parseEnumMembers = (code) => {
  const open = code.indexOf('{')
  if (open < 0) return []
  const close = code.lastIndexOf('}')
  const body = close > open ? code.slice(open + 1, close) : code.slice(open + 1)
  const members = []
  let providedBy = parseProvidedBy(code.slice(0, open))

  const segments = []
  let current = ''
  let depth = 0
  for (const char of body) {
    if (char === '(' || char === '[') depth++
    else if (char === ')' || char === ']') depth--
    if (char === ',' && depth === 0) {
      segments.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) segments.push(current)

  for (const raw of segments) {
    let segment = raw
    const comments = [...segment.matchAll(/\/\/\s*Provided by\s+(.+)/g)]
    if (comments.length) {
      const last = comments[comments.length - 1]
      providedBy = last[1].split(',').map((value) => value.trim()).filter(Boolean)
      segment = segment.replace(/\/\/.*$/gm, '')
    }
    const line = segment.replace(/\s+/g, ' ').trim()
    if (!line) continue
    const match = /^([A-Za-z_]\w*)\s*(?:=\s*(.+))?$/.exec(line)
    if (!match) continue
    members.push({
      name: match[1],
      value: match[2]?.trim() ?? null,
      providedBy: [...providedBy],
    })
  }
  return members
}

/**
 * Splits a parameter list on top-level commas (function pointers keep their commas).
 * @param {string} body
 * @returns {string[]}
 */
export const splitParams = (body) => {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of body) {
    if (char === '(' || char === '[' || char === '{') depth++
    else if (char === ')' || char === ']' || char === '}') depth--
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) parts.push(current)
  return parts.map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

/**
 * Parses command parameters and the return type.
 * @param {string} code
 * @returns {{ returns: string|null, params: SymbolMember[] }}
 */
export const parseCommand = (code) => {
  const open = code.indexOf('(')
  const close = code.lastIndexOf(')')
  if (open < 0 || close < open) return { returns: null, params: [] }
  const head = code.slice(0, open).replace(/\s+/g, ' ').trim()
  const headMatch = /^(.*?)\s+(\w+)$/.exec(head)
  const returns = headMatch ? headMatch[1].trim() : head
  const params = splitParams(code.slice(open + 1, close)).map((param) => {
    const match = /^(.*?)\s*\b([A-Za-z_]\w*)\s*((?:\[[^\]]*\])*)$/.exec(param)
    return {
      name: match ? match[2] : param,
      type: match ? match[1].trim() : param,
      array: match ? match[3] || null : null,
      value: null,
      providedBy: [],
    }
  })
  return { returns: returns || null, params }
}

/**
 * Classifies a prototype and fills `kind`, `members`, `params` and `returns`.
 * @param {Symbol} symbol
 * @returns {Symbol}
 */
export const classifySymbol = (symbol) => {
  const code = (symbol.proto ?? '').replace(/\r/g, '')
  const text = code.trim()
  symbol.providedBy = parseProvidedBy(code)
  symbol.members = []
  symbol.params = []
  symbol.returns = null

  // Comment lines are metadata (`Provided by`), not part of the declaration.
  const body = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
    .trim()

  if (/VK_DEFINE_(?:NON_DISPATCHABLE_)?HANDLE\s*\(\s*\w+\s*\)/.test(body)) {
    symbol.kind = 'handle'
    return symbol
  }
  const struct = /typedef\s+struct\s+(\w+)\s*\{/.exec(body)
  if (struct) {
    symbol.kind = 'struct'
    symbol.members = parseStructMembers(body)
    return symbol
  }
  const enumeration = /typedef\s+enum\s+(\w+)\s*\{/.exec(body)
  if (enumeration) {
    const name = enumeration[1]
    symbol.kind = /FlagBits$|Flags$/.test(name) ? 'bitmask' : 'enum'
    symbol.members = parseEnumMembers(text)
    return symbol
  }
  if (/^#define\s+\w+/m.test(body)) {
    symbol.kind = 'define'
    return symbol
  }
  if (/^typedef\s+/m.test(body)) {
    symbol.kind = 'typedef'
    return symbol
  }
  const command = /^([A-Za-z_][\w\s*]*?)\s+(\w+)\s*\(/m.exec(body)
  if (command) {
    symbol.kind = 'command'
    const parsed = parseCommand(body)
    symbol.params = parsed.params
    symbol.returns = parsed.returns
    return symbol
  }
  symbol.kind = 'other'
  return symbol
}
