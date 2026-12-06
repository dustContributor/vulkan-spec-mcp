import { tools as debugTools } from './debug.js'
import { tools as docsTools } from './docs.js'
import { tools as entityTools } from './entities.js'

/**
 * All tool definitions for a dataset.
 * @param {any} dataset
 */
export const tools = (dataset) => [...docsTools(dataset), ...entityTools(dataset), ...debugTools(dataset)]
