import { assertEquals, assertStringIncludes } from '@std/assert'
import { getSymbol, loadDataset, resolveSection } from '../dataset.js'
import { formatCompatibility } from '../formats.js'
import { modernizeCheck } from '../modernize.js'
import { search } from '../search.js'

const hasData = (() => {
  try {
    Deno.statSync(new URL('../data/manifest.json', import.meta.url))
    return true
  } catch {
    return false
  }
})()

const dataset = hasData ? loadDataset() : null
const topHit = (query) => search(dataset, query, { limit: 1 }).hits[0]

Deno.test({
  name: 'real spec: dataset version and counts',
  ignore: !hasData,
  fn() {
    // `deno task prep` downloads the registry's `latest` build, so only require a
    // plausible version while still rejecting fixtures, truncation and partial builds.
    assertEquals(/^\d+\.\d+\.\d+$/.test(dataset.manifest.spec.version ?? ''), true)
    assertEquals(dataset.sections.length >= 5100, true)
    assertEquals(Object.keys(dataset.symbols).length >= 3200, true)
    assertEquals(Object.keys(dataset.members).length >= 3900, true)
    assertEquals(Object.keys(dataset.anchors).length >= 35000, true)
    assertEquals(Object.keys(dataset.extensions).length >= 480, true)
  },
})

Deno.test({
  name: 'real spec: known queries land on the expected sections',
  ignore: !hasData,
  fn() {
    assertEquals(topHit('image layout transitions').id, 'synchronization-image-layout-transitions')
    assertEquals(topHit('maxMemoryAllocationCount').id, 'limits')
    assertEquals(topHit('shaderInt64').id, 'features')
    assertEquals(topHit('VK_ERROR_OUT_OF_DATE_KHR').id, 'fundamentals-returncodes')
    assertEquals(topHit('VkBufferCreateInfo usage flags').id, 'resources-buffers')
    assertEquals(topHit('pipeline cache').id, 'pipelines-cache')
  },
})

Deno.test({
  name: 'real spec: struct and enum-member lookups',
  ignore: !hasData,
  fn() {
    const symbol = getSymbol(dataset, 'VkBufferCreateInfo')
    assertEquals(symbol.kind, 'struct')
    assertEquals(symbol.members.length, 8)
    assertEquals(symbol.providedBy, ['VK_VERSION_1_0'])
    assertStringIncludes(symbol.fragment, 'VUID-VkBufferCreateInfo')

    const member = dataset.members['VK_ERROR_OUT_OF_DATE_KHR']
    assertEquals(member.type, 'VkResult')
    assertEquals(member.providedBy, ['VK_KHR_swapchain'])
    assertEquals(dataset.sections[member.section].id, 'fundamentals-returncodes')
  },
})

Deno.test({
  name: 'real spec: command fragments contain parameter descriptions and valid usage',
  ignore: !hasData,
  fn() {
    const symbol = getSymbol(dataset, 'vkCreateBuffer')
    assertEquals(symbol.kind, 'command')
    assertEquals(symbol.returns, 'VkResult')
    assertEquals(symbol.params.map((param) => param.name), ['device', 'pCreateInfo', 'pAllocator', 'pBuffer'])
    assertStringIncludes(symbol.fragment, 'VUID-vkCreateBuffer-flags-00911')
    assertStringIncludes(symbol.fragment, 'is a pointer to a')
  },
})

Deno.test({
  name: 'real spec: limits, features and VUID anchors resolve',
  ignore: !hasData,
  fn() {
    assertEquals(resolveSection(dataset, 'limits-maxMemoryAllocationCount').via, 'anchor')
    assertEquals(resolveSection(dataset, 'features-shaderInt64').via, 'anchor')
    assertEquals(resolveSection(dataset, 'VUID-vkCreateBuffer-flags-00911').via, 'anchor')
    assertEquals(resolveSection(dataset, 'maxMemoryAllocationCount').index, dataset.byId.get('limits'))
  },
})

Deno.test({
  name: 'real spec: format compatibility classes',
  ignore: !hasData,
  fn() {
    const result = formatCompatibility(dataset, 'VK_FORMAT_BC1_RGB_UNORM_BLOCK')
    assertEquals(result.className, 'BC1_RGB')
    assertEquals(result.blockSizeBytes, 8)
    assertEquals(result.blockExtent, [4, 4, 1])
    assertEquals(result.compatibleFormats.length, 1)

    const astc = formatCompatibility(dataset, 'VK_FORMAT_ASTC_4x4_UNORM_BLOCK')
    assertEquals(astc.className, 'ASTC_4x4')
    assertEquals(astc.compatibleFormats.length, 3)
  },
})

Deno.test({
  name: 'real spec: extension promotion and deprecation records',
  ignore: !hasData,
  fn() {
    const [promoted, current, deprecated] = modernizeCheck(dataset, [
      'VK_KHR_draw_indirect_count',
      'VK_KHR_swapchain',
      'VK_EXT_debug_report',
    ])
    assertEquals(promoted.status, 'promoted')
    assertEquals(promoted.supersededBy, 'Vulkan 1.2')
    assertEquals(promoted.promotedToCoreVersion, 'Vulkan 1.2')
    assertEquals(current.status, 'current')
    assertEquals(deprecated.status, 'deprecated')
    assertEquals(deprecated.supersededBy, 'VK_EXT_debug_utils')
  },
})
