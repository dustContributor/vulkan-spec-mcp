import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { LOG } from './config.js'
import { loadDataset } from './dataset.js'
import { createServer } from './server.js'

const main = async () => {
  let dataset
  try {
    dataset = loadDataset()
  } catch (error) {
    console.error(`[vulkan-spec-mcp] ${error.message}`)
    Deno.exit(1)
  }

  const server = createServer(dataset)
  await server.connect(new StdioServerTransport())

  if (LOG.STARTUP) {
    const spec = dataset.manifest?.spec?.title ?? 'Vulkan specification'
    const symbols = Object.keys(dataset.symbols).length
    console.error(`[vulkan-spec-mcp] serving ${spec} — ${dataset.sections.length} sections, ${symbols} symbols`)
  }
}

main().catch((error) => {
  console.error('[vulkan-spec-mcp] fatal:', error)
  Deno.exit(1)
})
