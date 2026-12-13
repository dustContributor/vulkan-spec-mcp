import { assertEquals } from '@std/assert'
import { dirname, fromFileUrl, join } from '@std/path'
import { resolveRuntimeDataDir } from '../config.js'

const configDir = dirname(fromFileUrl(new URL('../config.js', import.meta.url)))

Deno.test('runtime data directory honors the VKSPEC_DATA_DIR override', () => {
  assertEquals(resolveRuntimeDataDir({ env: '/tmp/vkspec-data' }), '/tmp/vkspec-data')
})

Deno.test('runtime data directory is module-relative for source runs', () => {
  assertEquals(
    resolveRuntimeDataDir({ env: undefined, standalone: false, moduleDir: configDir }),
    join(configDir, 'data'),
  )
})

Deno.test('runtime data directory is executable-relative for compiled runs', () => {
  const executable = join('/opt', 'vkspec', 'vulkan-spec-mcp')
  assertEquals(
    resolveRuntimeDataDir({ env: undefined, standalone: true, execPath: executable }),
    join('/opt', 'vkspec', 'data'),
  )
})
