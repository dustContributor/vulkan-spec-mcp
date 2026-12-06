import { dirname, join } from 'node:path'
import { DATA_DIR, SPEC_FILE, SPEC_URL } from './config.js'
import { formatBytes } from './utils.js'

/**
 * Size of a regular file, or `null` when the path is missing or not a file.
 * @param {string} path
 * @returns {number|null}
 */
const fileSize = (path) => {
  try {
    const info = Deno.statSync(path)
    return info.isFile ? info.size : null
  } catch {
    return null
  }
}

/**
 * Default search order for a local specification copy: a `vkspec.html` next to the
 * repository entry point first (a manually supplied copy), then the download directory.
 * @param {string} [outDir]
 * @returns {string[]}
 */
export const specCandidates = (outDir = DATA_DIR) => [SPEC_FILE, join(outDir, SPEC_FILE)]

/**
 * Decides which document `prep` reads. An explicit source is authoritative; otherwise
 * the first existing candidate is used and, when none exists, the download target is
 * `<outDir>/vkspec.html`.
 * @param {{source?: string|null, outDir?: string, candidates?: string[], allowMissing?: boolean}} [options]
 * @returns {{path: string, bytes: number|null, needsDownload: boolean}}
 */
export const resolveSpecSource = (options = {}) => {
  const { source = null, outDir = DATA_DIR, candidates, allowMissing = false } = options

  if (source) {
    const bytes = fileSize(source)
    if (bytes !== null) return { path: source, bytes, needsDownload: false }
    if (allowMissing) return { path: source, bytes: null, needsDownload: true }
    throw new Error(`cannot read ${source}. Pass --html <path> or set VKSPEC_HTML.`)
  }

  for (const candidate of candidates ?? specCandidates(outDir)) {
    const bytes = fileSize(candidate)
    if (bytes !== null) return { path: candidate, bytes, needsDownload: false }
  }
  return { path: join(outDir, SPEC_FILE), bytes: null, needsDownload: true }
}

/**
 * Downloads `url` into `target` through a temporary file, so an interrupted or invalid
 * download never replaces a usable document. Returns the number of bytes written.
 * @param {string} url
 * @param {string} target
 * @param {{fetcher?: typeof fetch, log?: (message: string) => void}} [options]
 * @returns {Promise<number>}
 */
export const downloadSpec = async (url, target, options = {}) => {
  const { fetcher = fetch, log = () => {} } = options
  const started = performance.now()
  log(`[prep] fetching ${url}`)

  let response
  try {
    response = await fetcher(url, { redirect: 'follow' })
  } catch (error) {
    throw new Error(`download failed: ${error.message} (${url})`)
  }
  if (!response.ok) {
    throw new Error(
      `download failed: HTTP ${response.status} ${response.statusText ?? ''} from ${url}`.trim(),
    )
  }
  if (!response.body) throw new Error(`download failed: empty response body from ${url}`)

  await Deno.mkdir(dirname(target), { recursive: true })
  const temp = `${target}.download`
  try {
    await Deno.writeFile(temp, response.body)
    const bytes = Deno.statSync(temp).size
    const head = new Uint8Array(2048)
    const file = await Deno.open(temp, { read: true })
    let read = 0
    try {
      read = await file.read(head)
    } finally {
      file.close()
    }
    if (!/<html[\s>]/i.test(new TextDecoder().decode(head.subarray(0, read ?? 0)))) {
      throw new Error(`downloaded ${url} does not look like an HTML document`)
    }
    await Deno.rename(temp, target)
    log(`[prep] downloaded ${formatBytes(bytes)} to ${target} in ${Math.round(performance.now() - started)} ms`)
    return bytes
  } catch (error) {
    try {
      await Deno.remove(temp)
    } catch {
      // nothing was written
    }
    throw error
  }
}

/**
 * Returns a readable specification document, downloading it when no local copy exists
 * (or when `force` is set). All progress goes through `log`, which the CLI points at stderr.
 * @param {{
 *   source?: string|null,
 *   outDir?: string,
 *   url?: string,
 *   force?: boolean,
 *   candidates?: string[],
 *   fetcher?: typeof fetch,
 *   log?: (message: string) => void,
 * }} [options]
 * @returns {Promise<{path: string, bytes: number, downloaded: boolean}>}
 */
export const ensureSpecFile = async (options = {}) => {
  const log = options.log ?? (() => {})
  const resolved = resolveSpecSource({ ...options, allowMissing: options.force === true })
  if (!resolved.needsDownload && !options.force) {
    return { path: resolved.path, bytes: resolved.bytes ?? 0, downloaded: false }
  }
  const bytes = await downloadSpec(options.url ?? SPEC_URL, resolved.path, {
    fetcher: options.fetcher,
    log,
  })
  return { path: resolved.path, bytes, downloaded: true }
}
