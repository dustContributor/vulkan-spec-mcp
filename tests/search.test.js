import { assertEquals } from '@std/assert'
import { buildDataset } from '../prep.js'
import { buildIndex } from '../dataset.js'
import { findUsages, parseQuery, search, snippetFor } from '../search.js'

const html = await Deno.readTextFile(new URL('./fixtures/mini.html', import.meta.url))
const built = buildDataset(html, { profile: 'fixture' })
const dataset = buildIndex({
  manifest: { format: 1 },
  sections: built.sections,
  corpus: built.corpus,
  symbols: built.symbols,
  members: built.members,
  anchors: built.anchors,
  extensions: built.extensions,
})

Deno.test('parseQuery keeps identifiers whole and splits camelCase only as a fallback', () => {
  assertEquals(parseQuery('how do I'), [])
  const identifier = parseQuery('VkBufferCreateInfo')
  assertEquals(identifier.length, 1)
  assertEquals(identifier[0][0].text, 'vkbuffercreateinfo')
  assertEquals(identifier[0].slice(1).every((variant) => variant.fallback === true), true)

  const camel = parseQuery('bufferCreateInfo')
  assertEquals(camel[0][0].text, 'buffercreateinfo')
  assertEquals(camel[0].slice(1).map((variant) => variant.text), ['buffer', 'create', 'info'])

  const lowerCamel = parseQuery('maxMemoryAllocationCount')
  assertEquals(lowerCamel[0][0].text, 'maxmemoryallocationcount')

  const words = parseQuery('descriptor semaphores')
  assertEquals(words.map((group) => group[0].text), ['descriptor', 'semaphores'])
  assertEquals(words[1].map((variant) => variant.text), ['semaphores', 'semaphore'])
})

Deno.test('search finds the section that defines a symbol', () => {
  const result = search(dataset, 'vkDoThing')
  assertEquals(result.empty, false)
  assertEquals(result.hits[0].id, 'chapter')
  assertEquals(result.hits[0].label, '1. Chapter')
  assertEquals(result.hits[0].snippet.includes('**vkDoThing**'), true)
})

Deno.test('search ranks a unique term to its section', () => {
  const result = search(dataset, 'zorblax')
  assertEquals(result.hits.length, 1)
  assertEquals(result.hits[0].id, 'chapter-child')
  assertEquals(result.hits[0].snippet.includes('**zorblax**'), true)
})

Deno.test('search honours the limit and reports totals', () => {
  const result = search(dataset, 'device', { limit: 1 })
  assertEquals(result.hits.length, 1)
  assertEquals(result.total >= 1, true)
})

Deno.test('search returns an empty result for stopword-only queries', () => {
  const result = search(dataset, 'how do I the')
  assertEquals(result.empty, true)
  assertEquals(result.hits, [])
})

Deno.test('findUsages reports sections and flags the definition', () => {
  const result = findUsages(dataset, 'VkDoInfo')
  assertEquals(result.total >= 1, true)
  assertEquals(result.hits[0].id, 'chapter')
  assertEquals(result.hits[0].count >= 2, true)
  assertEquals(result.hits[0].definition, true)
  assertEquals(result.hits[0].snippet.includes('VkDoInfo'), true)
})

Deno.test('findUsages can exclude the definition section', () => {
  const result = findUsages(dataset, 'VkDoInfo', { excludeDefinition: true })
  assertEquals(result.hits.every((hit) => hit.definition === false), true)
})

Deno.test('snippetFor bolds terms and marks truncation', () => {
  const offsets = [dataset.corpus.indexOf('zorblax')]
  const snippet = snippetFor(dataset, offsets, [[{ text: 'zorblax', weight: 1 }]], 40)
  assertEquals(snippet.includes('**zorblax**'), true)
  assertEquals(snippet.startsWith('…'), true)
  assertEquals(snippet.endsWith('…'), true)
})
