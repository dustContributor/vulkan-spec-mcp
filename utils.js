/**
 * Environment lookup that never throws when `--allow-env` is absent.
 * @param {string} key
 * @returns {string|undefined}
 */
export const envGet = (key) => {
  try {
    return Deno.env.get(key)
  } catch {
    return undefined
  }
}

/**
 * Escapes a string so it can be embedded in a RegExp.
 * @param {string} value
 * @returns {string}
 */
export const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Collapses runs of whitespace into single spaces and trims the result.
 * @param {string} value
 * @returns {string}
 */
export const collapseWhitespace = (value) => value.replace(/[\s\u00a0]+/g, ' ').trim()

/**
 * Binary search over a sorted array of offsets.
 * Returns the index of the last element that is <= offset (0 when offset precedes all).
 * @param {number[]} starts ascending offsets
 * @param {number} offset
 * @returns {number}
 */
export const sectionAtOffset = (starts, offset) => {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= offset) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * Clamps a number into [min, max].
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

/**
 * Orders results by score descending, then by section index ascending (deterministic).
 * @param {{score:number, index:number}[]} items
 * @returns {{score:number, index:number}[]}
 */
export const byScore = (items) => {
  items.sort((a, b) => (b.score - a.score) || (a.index - b.index))
  return items
}

/**
 * Removes inline Markdown markers so a snippet reads as plain text.
 * @param {string} value
 * @returns {string}
 */
export const stripMarkdown = (value) =>
  value
    .replace(/```[a-z+]*\n/g, '')
    .replace(/[`*]/g, '')
    .replace(/\|/g, ' ')
    .replace(/\^{([^}]*)}/g, '^$1')
    .replace(/_{([^}]*)}/g, '_$1')
    .replace(/^[-#>\s]+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Formats a byte count for human-readable messages.
 * @param {number} bytes
 * @returns {string}
 */
export const formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Returns the last path segment of a filesystem path.
 * @param {string} path
 * @returns {string}
 */
export const baseName = (path) => path.split(/[\\/]/).pop() ?? path
