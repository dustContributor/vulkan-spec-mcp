/**
 * Minimal HTML tokenizer for the Asciidoctor-generated Vulkan specification.
 *
 * It is not a general-purpose parser: it only understands what the generated
 * document contains (elements, attributes, text, comments, doctype, raw-text
 * script/style blocks). It never builds a DOM, so a large document is streamed
 * token by token.
 */

const TOKEN_RE = new RegExp(
  [
    '<!--[\\s\\S]*?-->', // comment
    '<![^>]*>', // doctype / declaration
    '<\\/([a-zA-Z][a-zA-Z0-9:_-]*)\\s*>', // close tag
    '<([a-zA-Z][a-zA-Z0-9:_-]*)((?:"[^"]*"|\'[^\']*\'|[^>"\'])*)>', // open tag
    '([^<]+)', // text
  ].join('|'),
  'g',
)

const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g

/** Elements that never have a closing tag. */
export const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  times: '\u00d7',
  divide: '\u00f7',
  middot: '\u00b7',
  bull: '\u2022',
  rarr: '\u2192',
  larr: '\u2190',
  uarr: '\u2191',
  darr: '\u2193',
  le: '\u2264',
  ge: '\u2265',
  ne: '\u2260',
  plusmn: '\u00b1',
  deg: '\u00b0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  laquo: '\u00ab',
  raquo: '\u00bb',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  sup2: '\u00b2',
  sup3: '\u00b3',
  sect: '\u00a7',
  para: '\u00b6',
  dagger: '\u2020',
  prime: '\u2032',
  Prime: '\u2033',
  minus: '\u2212',
  infin: '\u221e',
  asymp: '\u2248',
  equiv: '\u2261',
  sum: '\u2211',
  prod: '\u220f',
  radic: '\u221a',
}

/**
 * Decodes HTML character references (`&amp;`, `&#8217;`, `&#x2014;`).
 * Unknown named references are preserved verbatim.
 * @param {string} value
 * @returns {string}
 */
export const decodeEntities = (value) => {
  if (!value.includes('&')) return value
  return value.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body) => {
    if (body[0] === '#') {
      const codePoint = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return match
      try {
        return String.fromCodePoint(codePoint)
      } catch {
        return match
      }
    }
    return NAMED_ENTITIES[body] ?? match
  })
}

/**
 * Parses the attribute portion of an open tag.
 * @param {string} text
 * @returns {Record<string, string>}
 */
export const parseAttrs = (text) => {
  /** @type {Record<string, string>} */
  const attrs = {}
  if (!text) return attrs
  ATTR_RE.lastIndex = 0
  let match
  while ((match = ATTR_RE.exec(text))) {
    const name = match[1].toLowerCase()
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attrs
}

/**
 * Splits an element's class attribute into a list.
 * @param {Record<string, string>} attrs
 * @returns {string[]}
 */
export const classList = (attrs) => (attrs.class ?? '').split(/\s+/).filter(Boolean)

/**
 * @typedef Token
 * @property {'open'|'close'|'text'} type
 * @property {string} [name] element name, lower case
 * @property {Record<string, string>} [attrs]
 * @property {boolean} [selfClosing]
 * @property {string} [text] decoded text content
 */

/**
 * Yields tokens for an HTML document.
 * @param {string} html
 * @returns {Generator<Token>}
 */
export function* tokenize(html) {
  const re = new RegExp(TOKEN_RE.source, 'g')
  let match
  while ((match = re.exec(html))) {
    const raw = match[0]
    if (raw.startsWith('<!--') || raw.startsWith('<!')) continue

    const closeName = match[1]
    if (closeName) {
      yield { type: 'close', name: closeName.toLowerCase() }
      continue
    }

    const openName = match[2]
    if (openName) {
      const name = openName.toLowerCase()
      let attrText = match[3] ?? ''
      let selfClosing = false
      const trimmed = attrText.trimEnd()
      if (trimmed.endsWith('/')) {
        selfClosing = true
        attrText = trimmed.slice(0, -1)
      }
      yield { type: 'open', name, attrs: parseAttrs(attrText), selfClosing }
      if ((name === 'script' || name === 'style') && !selfClosing) {
        const endRe = new RegExp(`</${name}\\s*>`, 'ig')
        endRe.lastIndex = re.lastIndex
        const end = endRe.exec(html)
        if (end) re.lastIndex = endRe.lastIndex
      }
      continue
    }

    const text = match[4]
    if (text) yield { type: 'text', text: decodeEntities(text) }
  }
}
