import { classList, tokenize } from './tokenizer.js'
import { classifySymbol } from './symbols.js'
import { collapseWhitespace } from '../utils.js'

const HEADING_RE = /^h([1-6])$/
const NUMBER_RE = /^(\d+(?:\.\d+)*)\.\s+(.*)$/
const EXTENSION_ID_RE = /^VK_[A-Za-z0-9]+_[A-Za-z0-9_]+$/

/**
 * @typedef {Object} Section
 * @property {string} id
 * @property {number} level
 * @property {string|null} number
 * @property {string} title
 * @property {number|null} parent
 * @property {number[]} children
 * @property {number} bodyStart
 * @property {number} bodyEnd
 */

/**
 * Converts the Asciidoctor HTML of the Vulkan specification into Markdown plus
 * the indexes the MCP tools need (sections, anchors, symbols, extensions).
 */
export class SpecRenderer {
  /**
   * @param {{maxFragmentChars?: number}} [options]
   */
  constructor(options = {}) {
    this.maxFragmentChars = options.maxFragmentChars ?? 12000

    /** @type {string[]} */
    this.out = []
    this.rawLen = 0
    this.line = ''

    this.started = false
    this.done = false

    /** @type {{level:number,index:number}[]} */
    this.levelStack = []
    /** @type {any[]} */
    this.divStack = []
    /** @type {{rawStart:number,symbols:any[]}[]} */
    this.openBlocks = []
    /** @type {any[]} */
    this.pendingSymbols = []
    /** @type {any|null} */
    this.listingSymbol = null

    /** @type {Section[]} */
    this.sections = []
    this.currentSection = -1
    /** @type {{level:number,id:string|null,text:string}|null} */
    this.heading = null

    /** @type {Map<string, any>} */
    this.symbols = new Map()
    /** @type {Record<string, Record<string, string>>} */
    this.extensions = {}
    /** @type {Map<string, any>} */
    this.anchors = new Map()
    this.duplicateAnchors = 0

    this.preDepth = 0
    this.preBuffer = ''
    this.preLang = ''

    /** @type {{rows:string[][],row:string[]|null,cell:string|null,title:string|null}[]} */
    this.tableStack = []
    this.suppressedTables = 0
    this.nestedTables = 0
    this.pendingTitle = null

    /** @type {{buf:string,title:string|null}[]} */
    this.admonStack = []
    /** @type {{items:[string,string][],term:string|null,def:string|null,buffer:string}[]} */
    this.dlStack = []
    /** @type {{mode:string,buf:string,target?:any}|null} */
    this.titleCapture = null

    /** @type {string[]} */
    this.linkStack = []
    /** @type {string[]} */
    this.supStack = []
    /** @type {string[]} */
    this.subStack = []

    this.ulDepth = 0
    this.liDepth = 0
    this.sidebarDepth = 0
  }

  // ---------------------------------------------------------------- output

  /** Current offset in the raw (marker-carrying) stream. */
  rawPos() {
    return this.rawLen + this.line.length
  }

  /** @param {string} chunk */
  pushChunk(chunk) {
    if (!chunk) return
    this.out.push(chunk)
    this.rawLen += chunk.length
  }

  flushLine() {
    if (!this.line) return
    const text = this.line.replace(/[ \t]+$/, '')
    this.line = ''
    if (text) this.pushChunk(text + '\n')
  }

  /** Ensures exactly one blank line separates the previous block from the next. */
  blank() {
    this.flushLine()
    if (this.out.length && this.out[this.out.length - 1] !== '\n') this.pushChunk('\n')
  }

  /** @param {string} text */
  pushLine(text) {
    this.flushLine()
    this.pushChunk(text + '\n')
  }

  /**
   * @param {string} lang
   * @param {string} code
   */
  pushCode(lang, code) {
    const body = code.replace(/\r/g, '').replace(/^\n+/, '').replace(/\s+$/, '')
    this.blank()
    this.pushLine('```' + (lang || ''))
    for (const line of body.split('\n')) this.pushChunk(line + '\n')
    this.pushLine('```')
    this.blank()
  }

  /**
   * Writes text into whichever sink is currently active.
   * @param {string} text
   * @param {boolean} [raw] skip whitespace normalisation
   */
  write(text, raw = false) {
    if (!text) return
    if (this.titleCapture) {
      this.titleCapture.buf += text
      return
    }
    if (this.heading) {
      this.heading.text += text
      return
    }
    if (this.preDepth > 0) {
      this.preBuffer += text
      return
    }
    if (this.supStack.length) {
      this.supStack[this.supStack.length - 1] += text
      return
    }
    if (this.subStack.length) {
      this.subStack[this.subStack.length - 1] += text
      return
    }
    const value = raw ? text : text.replace(/[\s\u00a0]+/g, ' ')
    const admon = this.admonStack[this.admonStack.length - 1]
    if (admon) {
      admon.buf += value
      return
    }
    const table = this.tableStack[this.tableStack.length - 1]
    if (table) {
      if (table.cell !== null) table.cell += value
      return
    }
    const dl = this.dlStack[this.dlStack.length - 1]
    if (dl) {
      dl.buffer += value
      return
    }
    this.appendToLine(value)
  }

  /** @param {string} text */
  appendToLine(text) {
    if (!text) return
    let value = text
    if (!this.line) value = value.replace(/^ +/, '')
    else if (this.line.endsWith(' ') && value.startsWith(' ')) value = value.replace(/^ +/, '')
    if (!value) return
    this.line += value
  }

  /**
   * Records an anchor id at the current output position.
   * @param {string} id
   */
  recordAnchor(id) {
    if (!id) return
    if (this.anchors.has(id)) {
      this.duplicateAnchors++
      return
    }
    this.anchors.set(id, this.rawPos())
  }

  // -------------------------------------------------------------- sections

  /**
   * @param {number} level
   * @param {Record<string, string>} attrs
   */
  startHeading(level, attrs) {
    this.finishPendingSymbols(this.rawPos())
    this.blank()
    this.endSection()
    this.heading = { level, id: attrs.id ?? null, text: '' }
  }

  endHeading() {
    const heading = this.heading
    this.heading = null
    if (!heading || !heading.id) return
    const text = collapseWhitespace(heading.text)
    const numbered = NUMBER_RE.exec(text)
    const number = numbered ? numbered[1] : null
    const title = numbered ? numbered[2].trim() : text
    while (this.levelStack.length && this.levelStack[this.levelStack.length - 1].level >= heading.level) {
      this.levelStack.pop()
    }
    const parent = this.levelStack.length ? this.levelStack[this.levelStack.length - 1].index : null
    const index = this.sections.length
    /** @type {Section} */
    const section = {
      id: heading.id,
      level: heading.level,
      number,
      title,
      parent,
      children: [],
      bodyStart: 0,
      bodyEnd: 0,
    }
    this.sections.push(section)
    if (parent !== null) this.sections[parent].children.push(index)
    this.levelStack.push({ level: heading.level, index })
    this.currentSection = index
    this.started = true
    this.blank()
    section.bodyStart = this.rawPos()
    section.bodyEnd = this.rawPos()
  }

  endSection() {
    if (this.currentSection < 0) return
    const section = this.sections[this.currentSection]
    if (!section) return
    section.bodyEnd = this.rawPos()
  }

  // --------------------------------------------------------------- symbols

  /** @param {Record<string, string>} attrs */
  startListingBlock(attrs) {
    const id = attrs.id
    if (!id) return
    const openBlock = this.openBlocks[this.openBlocks.length - 1] ?? null
    const start = this.rawPos()
    const symbol = {
      name: id,
      kind: 'other',
      section: this.currentSection,
      proto: null,
      providedBy: [],
      members: [],
      params: [],
      returns: null,
      fragmentStartRaw: openBlock ? openBlock.rawStart : start,
      blockEndRaw: null,
      openBlock,
    }
    this.symbols.set(id, symbol)
    this.pendingSymbols.push(symbol)
    if (openBlock) openBlock.symbols.push(symbol)
    this.listingSymbol = symbol
  }

  /** @param {number} pos */
  finishPendingSymbols(pos) {
    for (const symbol of this.pendingSymbols) {
      if (symbol.blockEndRaw === null) symbol.blockEndRaw = pos
    }
    this.pendingSymbols = []
  }

  /** @param {{symbols:any[]}} openBlock */
  closeOpenBlock(openBlock) {
    const pos = this.rawPos()
    for (const symbol of openBlock.symbols) {
      if (symbol.blockEndRaw === null) symbol.blockEndRaw = pos
    }
    this.pendingSymbols = this.pendingSymbols.filter((symbol) => symbol.blockEndRaw === null)
  }

  /**
   * @param {string} code
   * @param {string} lang
   */
  emitCode(code, lang) {
    if (this.tableStack.length || this.admonStack.length || this.dlStack.length || this.liDepth > 0) {
      this.write(collapseWhitespace(code))
      return
    }
    if (this.listingSymbol && this.listingSymbol.proto === null) {
      this.listingSymbol.proto = code.replace(/\r/g, '').replace(/^\n+/, '').replace(/\s+$/, '')
      classifySymbol(this.listingSymbol)
    }
    this.pushCode(lang, code)
  }

  // ---------------------------------------------------------------- tables

  openTable() {
    if (this.admonStack.length || this.dlStack.length || this.liDepth > 0) {
      this.suppressedTables++
      return
    }
    if (this.tableStack.length) {
      this.nestedTables++
      return
    }
    this.tableStack.push({ rows: [], row: null, cell: null, title: this.pendingTitle })
    this.pendingTitle = null
  }

  closeTable() {
    if (this.suppressedTables > 0) {
      this.suppressedTables--
      return
    }
    if (this.nestedTables > 0) {
      this.nestedTables--
      return
    }
    const table = this.tableStack.pop()
    if (table) this.emitTable(table)
  }

  /** @param {{rows:string[][],row:string[]|null,cell:string|null,title:string|null}} table */
  emitTable(table) {
    const rows = table.rows.filter((row) => row.length > 0)
    if (!rows.length) return
    const columns = Math.max(...rows.map((row) => row.length))
    const format = (cells) => {
      const values = []
      for (let i = 0; i < columns; i++) values.push((cells[i] ?? '').replace(/\|/g, '\\|'))
      return '| ' + values.join(' | ') + ' |'
    }
    this.blank()
    if (table.title) this.pushLine('**' + table.title + '**')
    this.pushLine(format(rows[0]))
    this.pushLine('|' + Array(columns).fill(' --- ').join('|') + '|')
    for (const row of rows.slice(1)) this.pushLine(format(row))
    this.blank()
  }

  openRow() {
    const table = this.tableStack[this.tableStack.length - 1]
    if (table) table.row = []
  }

  closeRow() {
    const table = this.tableStack[this.tableStack.length - 1]
    if (!table || !table.row) return
    if (table.row.length) table.rows.push(table.row)
    table.row = null
  }

  openCell() {
    const table = this.tableStack[this.tableStack.length - 1]
    if (table) table.cell = ''
  }

  closeCell() {
    const table = this.tableStack[this.tableStack.length - 1]
    if (!table || table.cell === null) return
    table.row ??= []
    table.row.push(collapseWhitespace(table.cell))
    table.cell = null
  }

  // ----------------------------------------------------------- admonitions

  openAdmonition() {
    this.admonStack.push({ buf: '', title: null })
  }

  closeAdmonition() {
    const admon = this.admonStack.pop()
    if (admon) this.emitAdmonition(admon)
  }

  /** @param {{buf:string,title:string|null}} admon */
  emitAdmonition(admon) {
    const body = admon.buf
      .replace(/[ \t]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim()
    const title = collapseWhitespace(admon.title ?? '') || 'Note'
    this.blank()
    if (!body) {
      this.pushLine('> **' + title + ':**')
      this.blank()
      return
    }
    const lines = body.split('\n')
    this.pushLine('> **' + title + ':** ' + lines[0].trim())
    for (const line of lines.slice(1)) this.pushLine(line.trim() ? '> ' + line.trim() : '>')
    this.blank()
  }

  // ---------------------------------------------------------- dl / titles

  openDl() {
    this.dlStack.push({ items: [], term: null, def: null, buffer: '' })
  }

  closeDl() {
    const dl = this.dlStack[this.dlStack.length - 1]
    if (!dl) return
    const enclosing = this.dlStack.length > 1 || this.admonStack.length > 0 || this.tableStack.length > 0
    const lines = dl.items.map(([term, def]) => ('- **' + term + ':** ' + def).trim())
    this.dlStack.pop()
    if (!lines.length) return
    if (enclosing) {
      for (const line of lines) {
        this.write(line)
        this.write(' ', true)
      }
      return
    }
    this.blank()
    for (const line of lines) this.pushLine(line)
    this.blank()
    this.recordExtensionFields(dl)
  }

  /** @param {{items:[string,string][]}} dl */
  recordExtensionFields(dl) {
    const section = this.sections[this.currentSection]
    if (!section || !EXTENSION_ID_RE.test(section.id)) return
    const fields = {}
    for (const [term, def] of dl.items) {
      if (term && def) fields[term] = def.replace(/[`*]/g, '')
    }
    if (!fields['Name String'] && !fields['Extension Type']) return
    this.extensions[section.id] = fields
  }

  openDt() {
    const dl = this.dlStack[this.dlStack.length - 1]
    if (!dl) return
    dl.buffer = ''
  }

  closeDt() {
    const dl = this.dlStack[this.dlStack.length - 1]
    if (!dl) return
    dl.term = collapseWhitespace(dl.buffer).replace(/[`*]/g, '')
    dl.buffer = ''
  }

  openDd() {
    const dl = this.dlStack[this.dlStack.length - 1]
    if (!dl) return
    dl.buffer = ''
  }

  closeDd() {
    const dl = this.dlStack[this.dlStack.length - 1]
    if (!dl) return
    const def = collapseWhitespace(dl.buffer)
    if (dl.term) dl.items.push([dl.term, def])
    dl.buffer = ''
  }

  openCaption() {
    const table = this.tableStack[this.tableStack.length - 1]
    if (table) {
      this.titleCapture = { mode: 'table', buf: '', target: table }
      return
    }
    this.titleCapture = { mode: 'pending', buf: '' }
  }

  openTitle() {
    const admon = this.admonStack[this.admonStack.length - 1]
    if (admon) {
      this.titleCapture = { mode: 'admon', buf: '', target: admon }
      return
    }
    const table = this.tableStack[this.tableStack.length - 1]
    if (table) {
      this.titleCapture = { mode: 'table', buf: '', target: table }
      return
    }
    if (this.sidebarDepth > 0) {
      this.titleCapture = { mode: 'sidebar', buf: '' }
      return
    }
    this.titleCapture = { mode: 'pending', buf: '' }
  }

  closeTitle() {
    const capture = this.titleCapture
    this.titleCapture = null
    if (!capture) return
    const text = collapseWhitespace(capture.buf)
    if (!text) return
    if (capture.mode === 'admon' || capture.mode === 'table') {
      capture.target.title = text
      return
    }
    if (capture.mode === 'sidebar') {
      this.blank()
      this.pushLine('**' + text + '**')
      this.blank()
      return
    }
    this.pendingTitle = text
  }

  // -------------------------------------------------------------- inline

  /**
   * @param {string} name
   * @param {Record<string, string>} attrs
   */
  openInline(name, attrs) {
    if (this.heading) return
    switch (name) {
      case 'code':
        this.write('`')
        return
      case 'strong':
        this.write('**')
        return
      case 'em':
        this.write('*')
        return
      case 'a': {
        const href = attrs.href ?? ''
        const external = /^https?:/i.test(href)
        this.linkStack.push(external ? href : null)
        if (external) this.write('[')
        return
      }
      case 'sup':
        this.supStack.push('')
        return
      case 'sub':
        this.subStack.push('')
        return
      case 'br':
        if (this.tableStack.length || this.admonStack.length || this.dlStack.length) this.write('; ', true)
        else this.write(' ', true)
        return
      case 'img':
        this.write('[' + (attrs.alt || 'image') + ']')
        return
      default:
        return
    }
  }

  /** @param {string} name */
  closeInline(name) {
    if (this.heading) return
    switch (name) {
      case 'code':
        if (this.preDepth > 0) return
        this.write('`')
        return
      case 'strong':
        this.write('**')
        return
      case 'em':
        this.write('*')
        return
      case 'a': {
        const href = this.linkStack.pop()
        if (href) this.write('](' + href + ')')
        return
      }
      case 'sup':
        this.write(formatScript(this.supStack.pop() ?? '', '^'))
        return
      case 'sub':
        this.write(formatScript(this.subStack.pop() ?? '', '_'))
        return
      default:
        return
    }
  }

  // --------------------------------------------------------------- lists

  inFlow() {
    return this.liDepth > 0 || this.dlStack.length > 0 || this.tableStack.length > 0 || this.admonStack.length > 0
  }

  openList() {
    this.ulDepth++
    if (!this.inFlow()) this.blank()
  }

  closeList() {
    this.ulDepth = Math.max(0, this.ulDepth - 1)
    if (!this.inFlow()) this.blank()
  }

  openLi() {
    const table = this.tableStack[this.tableStack.length - 1]
    if (table) {
      if (table.cell && !/\s$/.test(table.cell)) table.cell += '; '
      this.liDepth++
      return
    }
    const dl = this.dlStack[this.dlStack.length - 1]
    if (dl) {
      if (dl.buffer && !/\s$/.test(dl.buffer)) dl.buffer += '; '
      this.liDepth++
      return
    }
    if (this.admonStack.length) {
      this.write('\n- ', true)
      this.liDepth++
      return
    }
    this.flushLine()
    this.line = '  '.repeat(Math.max(0, this.ulDepth - 1)) + '- '
    this.liDepth++
  }

  closeLi() {
    this.liDepth = Math.max(0, this.liDepth - 1)
    if (this.tableStack.length || this.dlStack.length || this.admonStack.length) {
      this.write(' ', true)
      return
    }
    this.flushLine()
  }

  openParagraph() {
    if (this.tableStack.length || this.dlStack.length || this.admonStack.length) this.write(' ', true)
    else if (!this.liDepth) this.blank()
  }

  closeParagraph() {
    if (this.tableStack.length || this.dlStack.length || this.admonStack.length) this.write(' ', true)
    else if (!this.liDepth) this.blank()
  }

  // ------------------------------------------------------------ structure

  /** @param {Record<string, string>} attrs */
  openDiv(attrs) {
    const classes = classList(attrs)
    const entry = {
      id: attrs.id ?? null,
      openBlock: classes.includes('openblock'),
      listing: classes.includes('listingblock'),
      admonition: classes.includes('admonitionblock'),
      sidebar: classes.includes('sidebarblock'),
      title: classes.includes('title'),
      pushedOpenBlock: false,
      pushedAdmon: false,
    }
    this.divStack.push(entry)
    if (!this.started) return
    if (entry.id === 'footer') {
      this.done = true
      return
    }
    if (entry.openBlock) {
      this.openBlocks.push({ rawStart: this.rawPos(), symbols: [] })
      entry.pushedOpenBlock = true
    }
    if (entry.admonition) {
      this.openAdmonition()
      entry.pushedAdmon = true
    }
    if (entry.sidebar) this.sidebarDepth++
    if (entry.listing) this.startListingBlock(attrs)
    if (entry.title) this.openTitle()
  }

  closeDiv() {
    const entry = this.divStack.pop()
    if (!entry) return
    if (!this.started) return
    if (entry.title) this.closeTitle()
    if (entry.listing) this.listingSymbol = null
    if (entry.sidebar) this.sidebarDepth = Math.max(0, this.sidebarDepth - 1)
    if (entry.pushedAdmon) this.closeAdmonition()
    if (entry.pushedOpenBlock) {
      const openBlock = this.openBlocks.pop()
      if (openBlock) this.closeOpenBlock(openBlock)
    }
  }

  /** @param {import('./tokenizer.js').Token} token */
  handle(token) {
    if (this.done) return
    if (token.type === 'text') {
      if (!this.started && !this.heading) return
      this.write(token.text)
      return
    }
    if (token.type === 'open') this.handleOpen(token)
    else this.handleClose(token)
  }

  /** @param {import('./tokenizer.js').Token} token */
  handleOpen(token) {
    const name = token.name ?? ''
    const attrs = token.attrs ?? {}
    if (this.started && attrs.id && !HEADING_RE.test(name)) this.recordAnchor(attrs.id)
    const heading = HEADING_RE.exec(name)
    if (heading) {
      this.startHeading(Number(heading[1]), attrs)
      return
    }
    if (name === 'div') {
      this.openDiv(attrs)
      return
    }
    if (!this.started) return
    if (name === 'code' && this.preDepth > 0) {
      const lang = attrs['data-lang']
      if (lang) this.preLang = lang
      return
    }
    switch (name) {
      case 'p':
        this.openParagraph()
        break
      case 'ul':
      case 'ol':
        this.openList()
        break
      case 'li':
        this.openLi()
        break
      case 'dl':
        this.openDl()
        break
      case 'dt':
        this.openDt()
        break
      case 'dd':
        this.openDd()
        break
      case 'table':
        this.openTable()
        break
      case 'caption':
        this.openCaption()
        break
      case 'tr':
        this.openRow()
        break
      case 'td':
      case 'th':
        this.openCell()
        break
      case 'pre':
        this.preDepth++
        this.preBuffer = ''
        this.preLang = ''
        break
      case 'hr':
        this.blank()
        break
      case 'br':
      case 'img':
      case 'code':
      case 'strong':
      case 'em':
      case 'a':
      case 'sup':
      case 'sub':
        this.openInline(name, attrs)
        break
      default:
        break
    }
  }

  /** @param {import('./tokenizer.js').Token} token */
  handleClose(token) {
    const name = token.name ?? ''
    if (HEADING_RE.test(name)) {
      this.endHeading()
      return
    }
    if (name === 'div') {
      this.closeDiv()
      return
    }
    if (!this.started) return
    switch (name) {
      case 'p':
        this.closeParagraph()
        break
      case 'ul':
      case 'ol':
        this.closeList()
        break
      case 'li':
        this.closeLi()
        break
      case 'dl':
        this.closeDl()
        break
      case 'dt':
        this.closeDt()
        break
      case 'dd':
        this.closeDd()
        break
      case 'table':
        this.closeTable()
        break
      case 'caption':
        this.closeTitle()
        break
      case 'tr':
        this.closeRow()
        break
      case 'td':
      case 'th':
        this.closeCell()
        break
      case 'pre':
        this.preDepth = Math.max(0, this.preDepth - 1)
        if (this.preDepth === 0) this.emitCode(this.preBuffer, this.preLang)
        break
      case 'code':
      case 'strong':
      case 'em':
      case 'a':
      case 'sup':
      case 'sub':
        this.closeInline(name)
        break
      default:
        break
    }
  }

  // ---------------------------------------------------------------- output

  finish() {
    this.finishPendingSymbols(this.rawPos())
    this.endSection()
    this.flushLine()
    const corpus = this.out.join('')

    const sections = this.sections.map((section) => ({
      id: section.id,
      level: section.level,
      number: section.number,
      title: section.title,
      parent: section.parent,
      children: section.children,
      bodyStart: Math.min(section.bodyStart, corpus.length),
      bodyEnd: Math.min(section.bodyEnd, corpus.length),
    }))

    const anchors = new Map()
    for (const [id, position] of this.anchors) {
      let offset = Math.min(position, corpus.length)
      while (offset < corpus.length && /\s/.test(corpus[offset])) offset++
      anchors.set(id, offset)
    }

    const symbols = {}
    for (const [name, symbol] of this.symbols) {
      const start = Math.min(symbol.fragmentStartRaw, corpus.length)
      let end = Math.min(symbol.blockEndRaw ?? corpus.length, corpus.length)
      if (end < start) end = start
      if (end - start > this.maxFragmentChars) end = start + this.maxFragmentChars
      symbols[name] = {
        name: symbol.name,
        kind: symbol.kind,
        section: symbol.section,
        proto: symbol.proto,
        providedBy: symbol.providedBy,
        members: symbol.members,
        params: symbol.params,
        returns: symbol.returns,
        fragmentStart: start,
        fragmentEnd: end,
      }
    }

    return {
      corpus,
      sections,
      symbols,
      anchors,
      extensions: this.extensions,
      stats: {
        anchors: anchors.size,
        duplicateAnchors: this.duplicateAnchors,
        corpusChars: corpus.length,
      },
    }
  }
}

/**
 * Renders superscript/subscript content. A lone symbol (e.g. the registered
 * trademark sign) is kept verbatim; anything else uses `^{...}` / `_{...}`.
 * @param {string} content
 * @param {string} marker
 * @returns {string}
 */
const formatScript = (content, marker) => {
  const text = content.trim()
  if (!text) return ''
  if (text.length <= 1 && !/[A-Za-z0-9]/.test(text)) return text
  return marker + '{' + text + '}'
}

/**
 * Renders the specification.
 * @param {string} html
 * @param {{maxFragmentChars?: number}} [options]
 */
export const renderSpec = (html, options = {}) => {
  const renderer = new SpecRenderer(options)
  for (const token of tokenize(html)) {
    renderer.handle(token)
    if (renderer.done) break
  }
  return renderer.finish()
}
