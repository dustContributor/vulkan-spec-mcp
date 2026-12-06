import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { downloadSpec, ensureSpecFile, resolveSpecSource, specCandidates } from '../source.js'

const fixturePath = fileURLToPath(new URL('./fixtures/mini.html', import.meta.url))
const fixtureHtml = await Deno.readTextFile(fixturePath)

/** @param {string} path */
const exists = (path) => {
  try {
    Deno.statSync(path)
    return true
  } catch {
    return false
  }
}

/** @param {string} prefix */
const withTempDir = async (prefix, fn) => {
  const dir = await Deno.makeTempDir({ prefix })
  try {
    return await fn(dir)
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
}

Deno.test('resolveSpecSource uses an explicit existing document', () => {
  const resolved = resolveSpecSource({ source: fixturePath })
  assertEquals(resolved.path, fixturePath)
  assertEquals(resolved.needsDownload, false)
  assertEquals(resolved.bytes, Deno.statSync(fixturePath).size)
})

Deno.test('resolveSpecSource rejects a missing explicit document', () => {
  assertThrows(
    () => resolveSpecSource({ source: '/definitely/not/a/spec.html' }),
    Error,
    'cannot read',
  )
})

Deno.test('resolveSpecSource prefers the first existing candidate', async () => {
  await withTempDir('vkspec-source-', async (dir) => {
    const outDir = join(dir, 'data')
    const local = join(dir, 'local.html')
    await Deno.writeTextFile(local, fixtureHtml)
    const resolved = resolveSpecSource({
      outDir,
      candidates: [local, join(outDir, 'vkspec.html')],
    })
    assertEquals(resolved.path, local)
    assertEquals(resolved.needsDownload, false)
  })
})

Deno.test('resolveSpecSource falls back to the output directory download target', async () => {
  await withTempDir('vkspec-source-', (dir) => {
    const outDir = join(dir, 'data')
    const resolved = resolveSpecSource({ outDir, candidates: [join(dir, 'nope.html')] })
    assertEquals(resolved.needsDownload, true)
    assertEquals(resolved.bytes, null)
    assertEquals(resolved.path, join(outDir, 'vkspec.html'))
  })
})

Deno.test('specCandidates looks at the repository root before the data directory', () => {
  assertEquals(specCandidates('data'), ['vkspec.html', join('data', 'vkspec.html')])
})

Deno.test('ensureSpecFile downloads the document when no local copy exists', async () => {
  await withTempDir('vkspec-source-', async (dir) => {
    const requested = []
    const fetcher = (url) => {
      requested.push(String(url))
      return Promise.resolve(new Response(fixtureHtml))
    }
    const result = await ensureSpecFile({
      outDir: dir,
      url: 'https://example.test/vkspec.html',
      candidates: [join(dir, 'missing.html')],
      fetcher,
    })

    assertEquals(result.downloaded, true)
    assertEquals(result.path, join(dir, 'vkspec.html'))
    assertEquals(result.bytes, Deno.statSync(result.path).size)
    assertEquals(requested, ['https://example.test/vkspec.html'])
    assertEquals(await Deno.readTextFile(result.path), fixtureHtml)
    assertEquals(exists(`${result.path}.download`), false)
  })
})

Deno.test('ensureSpecFile keeps an existing copy and never touches the network', async () => {
  await withTempDir('vkspec-source-', async (dir) => {
    const local = join(dir, 'local.html')
    await Deno.writeTextFile(local, fixtureHtml)
    const fetcher = () => {
      throw new Error('network must not be used')
    }
    const result = await ensureSpecFile({ outDir: dir, candidates: [local], fetcher })
    assertEquals(result.downloaded, false)
    assertEquals(result.path, local)
    assertEquals(result.bytes, Deno.statSync(local).size)
  })
})

Deno.test('ensureSpecFile re-downloads an existing copy when forced', async () => {
  await withTempDir('vkspec-source-', async (dir) => {
    const local = join(dir, 'local.html')
    await Deno.writeTextFile(local, '<html>stale</html>')
    const result = await ensureSpecFile({
      outDir: dir,
      candidates: [local],
      force: true,
      fetcher: () => Promise.resolve(new Response(fixtureHtml)),
    })
    assertEquals(result.downloaded, true)
    assertEquals(result.path, local)
    assertEquals(await Deno.readTextFile(local), fixtureHtml)
  })
})

Deno.test('downloadSpec reports an HTTP failure and leaves no partial file', async () => {
  await withTempDir('vkspec-source-', async (dir) => {
    const target = join(dir, 'vkspec.html')
    await assertRejects(
      () =>
        downloadSpec('https://example.test/vkspec.html', target, {
          fetcher: () => Promise.resolve(new Response('missing', { status: 404, statusText: 'Not Found' })),
        }),
      Error,
      'HTTP 404',
    )
    assertEquals(exists(target), false)
    assertEquals(exists(`${target}.download`), false)
  })
})

Deno.test('downloadSpec rejects a response that is not HTML', async () => {
  await withTempDir('vkspec-source-', async (dir) => {
    const target = join(dir, 'vkspec.html')
    await assertRejects(
      () =>
        downloadSpec('https://example.test/vkspec.html', target, {
          fetcher: () => Promise.resolve(new Response('not a document')),
        }),
      Error,
      'does not look like an HTML document',
    )
    assertEquals(exists(target), false)
    assertEquals(exists(`${target}.download`), false)
  })
})
