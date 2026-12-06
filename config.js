import { envGet } from './utils.js'

/** File name of the specification document. */
export const SPEC_FILE = 'vkspec.html'

/** Explicit source document path (VKSPEC_HTML). When set, prep uses exactly that path. */
export const SPEC_HTML = envGet('VKSPEC_HTML') ?? null

/** Where `deno task prep` downloads the specification from when no local copy exists. */
export const SPEC_URL = envGet('VKSPEC_URL') ??
  'https://registry.khronos.org/vulkan/specs/latest/html/vkspec.html'

/** Directory holding the generated artifacts. */
export const DATA_DIR = envGet('VKSPEC_DATA_DIR') ?? 'data'

/** Bumped whenever the on-disk artifact layout changes. */
export const DATA_FORMAT = 1

/** Default and maximum number of search hits. */
export const DEFAULT_SEARCH_LIMIT = 8
export const MAX_SEARCH_LIMIT = 50

/** Default and maximum number of characters returned by a section read. */
export const DEFAULT_SECTION_CHARS = 20000
export const MIN_SECTION_CHARS = 1000
export const MAX_SECTION_CHARS = 200000

/** Upper bound for a definition fragment returned by a symbol lookup. */
export const MAX_FRAGMENT_CHARS = 12000

/** Default and maximum number of table-of-contents entries. */
export const DEFAULT_TOC_LIMIT = 200
export const MAX_TOC_LIMIT = 1000

/** Default and maximum number of usage hits. */
export const DEFAULT_USAGE_LIMIT = 20
export const MAX_USAGE_LIMIT = 100

/** Characters per search snippet. */
export const SNIPPET_CHARS = 300

/** BM25 parameters. */
export const BM25_K1 = 1.2
export const BM25_B = 0.75

/** Score multipliers applied to sections that are change logs rather than content. */
export const CHANGELOG_PENALTY =
  /^(\d+(\.\d+)*\.?\s*)?(version history|revision history|change log|changelog|glossary)$/i

/** Words ignored when scoring a query. */
export const STOPWORDS = new Set([
  'a',
  'about',
  'after',
  'against',
  'all',
  'also',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'because',
  'been',
  'before',
  'being',
  'below',
  'between',
  'both',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'doing',
  'during',
  'each',
  'few',
  'for',
  'from',
  'further',
  'had',
  'has',
  'have',
  'having',
  'he',
  'her',
  'here',
  'his',
  'how',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'me',
  'more',
  'most',
  'must',
  'my',
  'no',
  'nor',
  'not',
  'now',
  'of',
  'on',
  'once',
  'only',
  'or',
  'other',
  'our',
  'out',
  'over',
  'own',
  'same',
  'shall',
  'she',
  'should',
  'so',
  'some',
  'spec',
  'specification',
  'such',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'to',
  'under',
  'until',
  'up',
  'very',
  'vulkan',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
])

/** Runtime logging switches (all logging goes to stderr). */
export const LOG = Object.freeze({
  STARTUP: true,
  TOOLS: envGet('VKSPEC_LOG_TOOLS') === '1',
})
