import { assertEquals, assertStringIncludes } from '@std/assert'
import { fileURLToPath } from 'node:url'
import { buildDataset, buildManifest, writeDataset } from '../prep.js'

const html = await Deno.readTextFile(new URL('./fixtures/mini.html', import.meta.url))
const projectRoot = fileURLToPath(new URL('..', import.meta.url))

/**
 * Spawns `main.js` over stdio and returns a tiny JSON-RPC client.
 * @param {string} dataDir
 */
const startServer = (dataDir) => {
  const child = new Deno.Command('deno', {
    args: ['run', '--allow-read', '--allow-env', 'main.js'],
    cwd: projectRoot,
    env: { VKSPEC_DATA_DIR: dataDir },
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'null',
  }).spawn()

  const writer = child.stdin.getWriter()
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let nextId = 1
  const pending = new Map()

  const pump = (async () => {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim()
        buffer = buffer.slice(index + 1)
        if (!line) continue
        let message
        try {
          message = JSON.parse(line)
        } catch {
          continue
        }
        const entry = pending.get(message.id)
        if (entry) {
          pending.delete(message.id)
          entry.resolve(message)
        }
      }
    }
  })()

  const send = (message) => writer.write(new TextEncoder().encode(JSON.stringify(message) + '\n'))

  const request = (method, params) => {
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`timeout waiting for ${method}`))
      }, 20000)
      pending.set(id, {
        resolve: (message) => {
          clearTimeout(timer)
          resolve(message)
        },
      })
      send({ jsonrpc: '2.0', id, method, params })
    })
  }

  const notify = (method, params) => send({ jsonrpc: '2.0', method, params })

  const callTool = async (name, args) => {
    const response = await request('tools/call', { name, arguments: args })
    return response.result?.content?.[0]?.text ?? ''
  }

  const close = async () => {
    try {
      await writer.close()
    } catch {
      // already closed
    }
    await pump.catch(() => {})
    await child.status
  }

  return { request, notify, callTool, close }
}

Deno.test('stdio server exposes all tools and serves every one of them', async () => {
  const dir = await Deno.makeTempDir({ prefix: 'vkspec-server-' })
  const built = buildDataset(html, { profile: 'fixture' })
  writeDataset(
    dir,
    built,
    buildManifest(built, {
      format: 1,
      sourcePath: 'tests/fixtures/mini.html',
      sourceBytes: html.length,
      sourceSha256: 'deadbeef',
      generatedAt: '2026-01-01T00:00:00.000Z',
    }),
  )

  const server = startServer(dir)
  try {
    const init = await server.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'vkspec-test', version: '1.0.0' },
    })
    assertEquals(init.result.serverInfo.name, 'vulkan-spec-mcp')
    server.notify('notifications/initialized', {})

    const list = await server.request('tools/list', {})
    const names = list.result.tools.map((tool) => tool.name)
    assertEquals(names.length, 9)
    for (
      const expected of [
        'vkspec_search',
        'vkspec_get_section',
        'vkspec_lookup_symbol',
        'vkspec_toc',
        'vkspec_find_usages',
        'vkspec_modernize_check',
        'vkspec_format_compatibility',
        'vkspec_explain',
        'vkspec_status',
      ]
    ) {
      assertEquals(names.includes(expected), true, `missing tool ${expected}`)
    }

    assertStringIncludes(await server.callTool('vkspec_search', { query: 'zorblax' }), 'chapter-child')
    assertStringIncludes(await server.callTool('vkspec_lookup_symbol', { name: 'VkDoInfo' }), 'VkDoInfo — struct')
    assertStringIncludes(await server.callTool('vkspec_get_section', { id: '1.1' }), '# 1.1. Child')
    assertStringIncludes(await server.callTool('vkspec_toc', { depth: 1 }), '1. Chapter')
    assertStringIncludes(await server.callTool('vkspec_find_usages', { name: 'VkDoInfo' }), '#chapter')
    assertStringIncludes(
      await server.callTool('vkspec_modernize_check', { names: ['VK_EXT_mini'] }),
      'VK_EXT_mini — current',
    )
    assertStringIncludes(
      await server.callTool('vkspec_format_compatibility', { format: 'VK_FORMAT_R8_UNORM' }),
      'No compatibility class',
    )

    const explained = await server.callTool('vkspec_explain', {
      text: 'VUID-vkDoThing-device-00001 VkDoInfo VK_DO_SLOW_BIT',
    })
    assertStringIncludes(explained, 'VUID-vkDoThing-device-00001')
    assertStringIncludes(explained, 'VkDoInfo')
    assertStringIncludes(explained, 'VK_DO_SLOW_BIT')

    assertStringIncludes(await server.callTool('vkspec_status', {}), 'sections: 4')
    assertStringIncludes(await server.callTool('vkspec_lookup_symbol', { name: 'VkDoesNotExist' }), 'No Vulkan entity')

    const unknown = await server.request('tools/call', { name: 'nope', arguments: {} })
    assertEquals(unknown.result.isError, true)
  } finally {
    await server.close()
    await Deno.remove(dir, { recursive: true })
  }
})
