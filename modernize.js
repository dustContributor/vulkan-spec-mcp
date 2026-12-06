const STATE_RE = /(Promoted|Deprecated|Obsoleted)\s+(?:to|by)\s+(Vulkan\s+[\d.]+|VK_[A-Za-z0-9_]+)/i
const CHAIN_RE = /promoted\s+to\s+(Vulkan\s+[\d.]+)/i
const NO_REPLACEMENT_RE = /Deprecated\s+without replacement/i

/**
 * Parses one extension's "Deprecation State" text.
 * Examples: "Promoted to Vulkan 1.2", "Promoted to VK_EXT_debug_utils extension",
 * "Deprecated by VK_KHR_buffer_device_address extension Which in turn was promoted to
 * Vulkan 1.2", "Deprecated without replacement".
 * @param {string|null|undefined} text
 */
export const parseDeprecationState = (text) => {
  const value = String(text ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  if (!value) return { status: 'current' }
  const match = STATE_RE.exec(value)
  if (!match) {
    if (NO_REPLACEMENT_RE.test(value)) return { status: 'deprecated_no_replacement', raw: value }
    return { status: 'current', raw: value }
  }
  const status = match[1].toLowerCase()
  const target = match[2]
  const supersededByType = /^Vulkan/i.test(target) ? 'core_version' : 'extension'
  const chain = CHAIN_RE.exec(value)
  return {
    status,
    supersededBy: target,
    supersededByType,
    promotedToCoreVersion: supersededByType === 'core_version' ? target : chain ? chain[1] : null,
  }
}

/**
 * Checks extension names against the spec's own promotion/deprecation records.
 * @param {any} dataset
 * @param {string[]|string} names
 */
export const modernizeCheck = (dataset, names) => {
  const list = Array.isArray(names) ? names : [names]
  return list.map((raw) => {
    const name = String(raw ?? '').trim()
    const fields = dataset.extensions[name] ?? dataset.extensions[name.toUpperCase()]
    if (!fields) return { name, status: 'unknown', note: 'not an indexed Vulkan extension' }
    return {
      name,
      ...parseDeprecationState(fields['Deprecation State']),
      extensionType: fields['Extension Type'] ?? null,
      ratification: fields['Ratification Status'] ?? null,
    }
  })
}
