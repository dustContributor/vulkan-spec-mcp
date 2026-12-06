import { assertEquals, assertExists, assertStringIncludes } from '@std/assert'
import { decodeEntities, parseAttrs, tokenize } from '../html/tokenizer.js'
import { renderSpec } from '../html/render.js'
import { classifySymbol, parseCommand, parseEnumMembers, parseStructMembers, splitParams } from '../html/symbols.js'

const fixtureUrl = new URL('./fixtures/mini.html', import.meta.url)
const html = await Deno.readTextFile(fixtureUrl)
const result = renderSpec(html)
const corpus = result.corpus

const sectionById = (id) => result.sections.find((section) => section.id === id)
const bodyOf = (id) => {
  const section = sectionById(id)
  return section ? corpus.slice(section.bodyStart, section.bodyEnd) : ''
}

Deno.test('tokenizer decodes named and numeric entities', () => {
  assertEquals(decodeEntities('a &amp; b &lt;c&gt; &#8217; &#x2014; &unknown;'), 'a & b <c> \u2019 \u2014 &unknown;')
})

Deno.test('tokenizer parses attributes including quoted values', () => {
  const attrs = parseAttrs(' id="VkFoo" class="a b" data-lang=\'c\' disabled')
  assertEquals(attrs.id, 'VkFoo')
  assertEquals(attrs.class, 'a b')
  assertEquals(attrs['data-lang'], 'c')
  assertEquals(attrs.disabled, '')
})

Deno.test('tokenizer skips script and style contents', () => {
  const tokens = [...tokenize('<style>x{}</style><script>var a = 1;</script><p>ok</p>')]
  assertEquals(tokens.some((token) => token.name === 'p'), true)
  const text = tokens.filter((token) => token.type === 'text').map((token) => token.text).join('')
  assertEquals(text.trim(), 'ok')
})

Deno.test('sections build a tree with numbers and parents', () => {
  assertEquals(result.sections.length, 4)
  const chapter = sectionById('chapter')
  assertEquals(chapter.level, 2)
  assertEquals(chapter.number, '1')
  assertEquals(chapter.title, 'Chapter')
  assertEquals(chapter.parent, null)
  assertEquals(chapter.children.length, 1)

  const child = sectionById('chapter-child')
  assertEquals(child.number, '1.1')
  assertEquals(child.title, 'Child')
  assertEquals(result.sections[child.parent].id, 'chapter')
  assertEquals(child.children.map((index) => result.sections[index].id), ['VK_EXT_mini', 'chapter-notes'])

  const extension = sectionById('VK_EXT_mini')
  assertEquals(extension.number, null)
  assertEquals(extension.title, 'VK_EXT_mini')
  assertEquals(result.sections[extension.parent].id, 'chapter-child')
})

Deno.test('rendering leaves no block-level HTML tags behind', () => {
  const leftover = /<\/?(?:div|p|span|code|pre|table|tr|td|th|li|ul|ol|dl|dt|dd|strong|em|a|h[1-6])\b/i
  assertEquals(leftover.test(corpus), false)
})

Deno.test('paragraph inline markup becomes Markdown', () => {
  const body = bodyOf('chapter')
  assertStringIncludes(body, '`VkThing`')
  assertStringIncludes(body, '**must**')
  assertStringIncludes(body, '2^{32}-1')
  assertStringIncludes(body, 'Vulkan\u00ae')
  assertStringIncludes(body, 'H_{2}O')
  assertStringIncludes(body, '[external reference](https://example.com/spec)')
  assertStringIncludes(body, 'the child section')
})

Deno.test('code blocks are fenced with their language', () => {
  const body = bodyOf('chapter')
  assertStringIncludes(body, '```c\n// Provided by VK_VERSION_1_0\nVkResult vkDoThing(')
  assertStringIncludes(body, 'const VkDoInfo*                   pInfo);\n```')
  assertStringIncludes(bodyOf('chapter-child'), '```\nplain code block\n```')
})

Deno.test('bullet lists and valid usage headings are preserved', () => {
  const body = bodyOf('chapter')
  assertStringIncludes(body, '- `device` is the logical device that does things.')
  assertStringIncludes(body, '**Valid Usage**')
  assertStringIncludes(body, 'VUID-vkDoThing-device-00001')
  assertStringIncludes(body, '**must** be valid')
})

Deno.test('tables become pipe tables with a header row', () => {
  const body = bodyOf('chapter')
  assertStringIncludes(body, '**Table 1. Values**')
  assertStringIncludes(body, '| Value | Meaning |')
  assertStringIncludes(body, '| --- | --- |')
  assertStringIncludes(body, '| `0` | Zero |')
  assertStringIncludes(body, '| Spans both columns |  |')
})

Deno.test('admonitions become blockquotes', () => {
  assertStringIncludes(bodyOf('chapter'), '> **Note:** This is a note with a [link](https://example.com/note).')
})

Deno.test('anchors resolve to the text they annotate', () => {
  const vuid = result.anchors.get('VUID-vkDoThing-device-00001')
  assertExists(vuid)
  assertEquals(/\s/.test(corpus[vuid]), false)
  assertStringIncludes(corpus.slice(vuid, vuid + 60), 'VUID-vkDoThing-device-00001')
  assertExists(result.anchors.get('dup-anchor'))
  assertEquals(result.stats.duplicateAnchors, 1)
})

Deno.test('extension metadata is captured as fields', () => {
  const extension = result.extensions['VK_EXT_mini']
  assertExists(extension)
  assertEquals(extension['Name String'], 'VK_EXT_mini')
  assertEquals(extension['Extension Type'], 'Device extension')
  assertEquals(extension['Registered Extension Number'], '999')
  assertEquals(extension['Revision'], '1')
})

Deno.test('the footer is not indexed', () => {
  assertEquals(corpus.includes('Footer text'), false)
})

Deno.test('commands are classified with return type and parameters', () => {
  const symbol = result.symbols.vkDoThing
  assertExists(symbol)
  assertEquals(symbol.kind, 'command')
  assertEquals(symbol.returns, 'VkResult')
  assertEquals(symbol.params.map((param) => param.name), ['device', 'pInfo'])
  assertEquals(symbol.providedBy, ['VK_VERSION_1_0'])
  assertEquals(result.sections[symbol.section].id, 'chapter')
})

Deno.test('structs are classified with their members', () => {
  const symbol = result.symbols.VkDoInfo
  assertExists(symbol)
  assertEquals(symbol.kind, 'struct')
  assertEquals(symbol.members.map((member) => member.name), ['sType', 'pNext', 'flags', 'count'])
  assertEquals(symbol.members[1].type, 'const void*')
})

Deno.test('enums keep per-member Provided by annotations', () => {
  const symbol = result.symbols.VkDoFlagBits
  assertExists(symbol)
  assertEquals(symbol.kind, 'bitmask')
  assertEquals(symbol.members.map((member) => member.name), ['VK_DO_FAST_BIT', 'VK_DO_SLOW_BIT'])
  assertEquals(symbol.members[0].value, '0x00000001')
  assertEquals(symbol.members[0].providedBy, ['VK_VERSION_1_0'])
  assertEquals(symbol.members[1].providedBy, ['VK_EXT_mini'])
})

Deno.test('definition fragments span prototype, parameters and valid usage', () => {
  const symbol = result.symbols.vkDoThing
  const fragment = corpus.slice(symbol.fragmentStart, symbol.fragmentEnd)
  assertStringIncludes(fragment, 'To do things, call:')
  assertStringIncludes(fragment, 'VkResult vkDoThing(')
  assertStringIncludes(fragment, 'VUID-vkDoThing-device-00001')
  assertEquals(fragment.includes('The `VkDoInfo` structure is defined as:'), false)
})

Deno.test('symbol helpers work on raw prototypes', () => {
  assertEquals(splitParams('int a, void (*cb)(int, int), char* b'), ['int a', 'void (*cb)(int, int)', 'char* b'])
  assertEquals(parseCommand('void vkFoo(int a);').params.map((param) => param.name), ['a'])
  assertEquals(parseStructMembers('typedef struct S { int a; float b[4]; } S;')[1].array, '[4]')
  assertEquals(parseEnumMembers('typedef enum E { A = 1, B = 2, } E;').map((member) => member.value), ['1', '2'])
  assertEquals(classifySymbol({ name: 'VkInstance', proto: 'VK_DEFINE_HANDLE(VkInstance)' }).kind, 'handle')
  assertEquals(classifySymbol({ name: 'VkFlags', proto: 'typedef VkFlags VkFooFlags;' }).kind, 'typedef')
  assertEquals(classifySymbol({ name: 'VK_TRUE', proto: '#define VK_TRUE 1U' }).kind, 'define')
})
