import { assertEquals } from '@std/assert'
import { join } from 'node:path'
import { ARTIFACTS, buildDataset, buildManifest, summarizeDataset, validateDataset, writeDataset } from '../prep.js'

const html = await Deno.readTextFile(new URL('./fixtures/mini.html', import.meta.url))
const dataset = buildDataset(html, { profile: 'fixture' })

Deno.test('prep renders the fixture without validation errors', () => {
  assertEquals(dataset.problems.filter((problem) => problem.level === 'error'), [])
  assertEquals(dataset.sections.length, 4)
  assertEquals(dataset.sections[0].id, 'chapter')
})

Deno.test('prep extracts the document title and spec version', () => {
  assertEquals(dataset.meta.title, 'Vulkan\u00ae Mini Spec 1.0.0')
  assertEquals(dataset.meta.version, '1.0.0')
})

Deno.test('prep keeps symbols, anchors and extensions', () => {
  assertEquals(dataset.symbols.vkDoThing.kind, 'command')
  assertEquals(dataset.symbols.VkDoInfo.kind, 'struct')
  assertEquals(dataset.symbols.VkDoFlagBits.kind, 'bitmask')
  assertEquals(dataset.members.VK_DO_FAST_BIT.type, 'VkDoFlagBits')
  assertEquals(dataset.members.VK_DO_SLOW_BIT.providedBy, ['VK_EXT_mini'])
  assertEquals(typeof dataset.anchors['VUID-vkDoThing-device-00001'], 'number')
  assertEquals(dataset.extensions.VK_EXT_mini['Revision'], '1')
})

Deno.test('validation flags leftover HTML tags', () => {
  const broken = { ...dataset, corpus: dataset.corpus + '<div>oops</div>' }
  const problems = validateDataset(broken, 'fixture')
  assertEquals(problems.some((problem) => problem.message.includes('HTML tags')), true)
})

Deno.test('validation flags missing required symbols in the spec profile', () => {
  const problems = validateDataset(dataset, 'spec')
  assertEquals(problems.some((problem) => problem.message.includes('required symbol missing')), true)
  assertEquals(problems.some((problem) => problem.message.includes('only 4 sections')), true)
})

Deno.test('manifest records counts and passing checks', () => {
  const manifest = buildManifest(dataset, {
    format: 1,
    sourcePath: 'tests/fixtures/mini.html',
    sourceBytes: html.length,
    sourceSha256: 'deadbeef',
    generatedAt: '2026-01-01T00:00:00.000Z',
  })
  assertEquals(manifest.format, 1)
  assertEquals(manifest.spec.version, '1.0.0')
  assertEquals(manifest.spec.sha256, 'deadbeef')
  assertEquals(manifest.counts.sections, 4)
  assertEquals(manifest.counts.symbols, 3)
  assertEquals(manifest.counts.members, 2)
  assertEquals(manifest.counts.extensions, 1)
  assertEquals(manifest.checks.errors, [])
  assertEquals(manifest.generatedAt, '2026-01-01T00:00:00.000Z')
})

Deno.test('prep writes every artifact and they reload identically', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'vkspec-prep-' })
  try {
    const manifest = buildManifest(dataset, {
      format: 1,
      sourcePath: 'tests/fixtures/mini.html',
      sourceBytes: html.length,
      sourceSha256: 'deadbeef',
      generatedAt: '2026-01-01T00:00:00.000Z',
    })
    const files = writeDataset(dir, dataset, manifest)
    assertEquals(files.length, Object.keys(ARTIFACTS).length)

    const sections = JSON.parse(Deno.readTextFileSync(join(dir, ARTIFACTS.sections)))
    assertEquals(sections.length, dataset.sections.length)
    assertEquals(Deno.readTextFileSync(join(dir, ARTIFACTS.corpus)), dataset.corpus)

    const anchors = JSON.parse(Deno.readTextFileSync(join(dir, ARTIFACTS.anchors)))
    assertEquals(Object.keys(anchors).length, Object.keys(dataset.anchors).length)

    const symbols = JSON.parse(Deno.readTextFileSync(join(dir, ARTIFACTS.symbols)))
    assertEquals(symbols.VkDoInfo.members.length, 4)

    const extensions = JSON.parse(Deno.readTextFileSync(join(dir, ARTIFACTS.extensions)))
    assertEquals(extensions.VK_EXT_mini['Extension Type'], 'Device extension')

    const members = JSON.parse(Deno.readTextFileSync(join(dir, ARTIFACTS.members)))
    assertEquals(members.VK_DO_FAST_BIT.value, '0x00000001')

    const reloaded = JSON.parse(Deno.readTextFileSync(join(dir, ARTIFACTS.manifest)))
    assertEquals(reloaded.counts.sections, 4)
    assertEquals(reloaded.checks.errors, [])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

Deno.test('summary mentions sections, symbols and corpus size', () => {
  const text = summarizeDataset(dataset)
  assertEquals(text.includes('sections:   4'), true)
  assertEquals(text.includes('symbols:    3'), true)
  assertEquals(text.includes('corpus:'), true)
})
