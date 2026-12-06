import { assertEquals, assertExists, assertThrows } from '@std/assert'
import { buildDataset, buildManifest, writeDataset } from '../prep.js'
import {
  buildIndex,
  descendants,
  getAnchor,
  getSection,
  getSectionBody,
  getSymbol,
  loadDataset,
  resolveSection,
  sectionIndexAt,
  sectionLabel,
  toc,
} from '../dataset.js'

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

Deno.test('sections resolve by id, number, title, anchor and symbol', () => {
  assertEquals(resolveSection(dataset, 'chapter').index, 0)
  assertEquals(resolveSection(dataset, '#chapter').via, 'id')
  assertEquals(resolveSection(dataset, '1.1').via, 'number')
  assertEquals(resolveSection(dataset, '1.1').index, 1)
  assertEquals(resolveSection(dataset, 'child').via, 'title')
  assertEquals(resolveSection(dataset, 'VUID-vkDoThing-device-00001').via, 'anchor')
  assertEquals(resolveSection(dataset, 'vkDoThing').via, 'symbol')
  assertEquals(resolveSection(dataset, 'VK_DO_SLOW_BIT').via, 'member')
  assertEquals(resolveSection(dataset, 'chap').via, 'title-partial')
  assertEquals(resolveSection(dataset, 'no-such-thing'), null)
})

Deno.test('offsets map back to their section', () => {
  const section = getSection(dataset, 0)
  assertEquals(sectionIndexAt(dataset, section.bodyStart), 0)
  const child = getSection(dataset, 1)
  assertEquals(sectionIndexAt(dataset, child.bodyStart), 1)
})

Deno.test('section accessors expose label, path and body', () => {
  const child = getSection(dataset, 1)
  assertEquals(child.label, '1.1. Child')
  assertEquals(child.path, ['1. Chapter', '1.1. Child'])
  assertEquals(child.body.includes('Child text.'), true)
  assertEquals(getSectionBody(dataset, 1), child.body)
  assertEquals(sectionLabel(dataset.sections[2]), 'VK_EXT_mini')
})

Deno.test('symbols expose their definition fragment', () => {
  const symbol = getSymbol(dataset, 'vkDoThing')
  assertExists(symbol)
  assertEquals(symbol.kind, 'command')
  assertEquals(symbol.sectionLabel, '1. Chapter')
  assertEquals(symbol.fragment.includes('VkResult vkDoThing('), true)
  assertEquals(symbol.fragment.includes('VUID-vkDoThing-device-00001'), true)
  assertEquals(getSymbol(dataset, 'nope'), null)
})

Deno.test('anchors expose the text they point at', () => {
  const anchor = getAnchor(dataset, 'VUID-vkDoThing-device-00001')
  assertExists(anchor)
  assertEquals(anchor.section, 0)
  assertEquals(anchor.text.startsWith('VUID-vkDoThing-device-00001'), true)
  assertEquals(getAnchor(dataset, 'missing'), null)
})

Deno.test('toc lists top-level sections and respects depth', () => {
  assertEquals(toc(dataset, { depth: 1 }).map((entry) => entry.id), ['chapter'])
  const deeper = toc(dataset, { depth: 2 })
  assertEquals(deeper.map((entry) => entry.id), ['chapter', 'chapter-child'])
  const children = toc(dataset, { parent: 'chapter', depth: 1 })
  assertEquals(children.map((entry) => entry.id), ['chapter-child'])
  const grandchildren = toc(dataset, { parent: 'chapter', depth: 2 })
  assertEquals(grandchildren.map((entry) => entry.id), ['chapter-child', 'VK_EXT_mini', 'chapter-notes'])
  const filtered = toc(dataset, { depth: 3, query: 'mini' })
  assertEquals(filtered.map((entry) => entry.id), ['VK_EXT_mini'])
})

Deno.test('descendants walk the whole subtree', () => {
  assertEquals(descendants(dataset, 0).map((entry) => dataset.sections[entry.index].id), [
    'chapter-child',
    'VK_EXT_mini',
    'chapter-notes',
  ])
})

Deno.test('loadDataset reads a written dataset and rejects a missing one', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'vkspec-dataset-' })
  try {
    const manifest = buildManifest(built, {
      format: 1,
      sourcePath: 'mini.html',
      sourceBytes: html.length,
      sourceSha256: 'deadbeef',
      generatedAt: '2026-01-01T00:00:00.000Z',
    })
    writeDataset(dir, built, manifest)
    const loaded = loadDataset(dir)
    assertEquals(loaded.sections.length, 4)
    assertEquals(loaded.corpus, built.corpus)
    assertEquals(resolveSection(loaded, 'vkDoThing').index, 0)
    assertEquals(loaded.manifest.counts.sections, 4)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
  assertThrows(() => loadDataset('/definitely/not/a/dataset'), Error, 'No dataset found')
})
