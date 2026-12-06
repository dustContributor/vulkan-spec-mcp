import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { LOG } from './config.js'
import { tools } from './handlers/index.js'

/**
 * Builds the MCP server for a loaded dataset.
 * @param {any} dataset
 */
export const createServer = (dataset) => {
  const registry = new Map(tools(dataset).map((tool) => [tool.name, tool]))

  const server = new Server(
    { name: 'vulkan-spec-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...registry.values()].map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema,
    })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name
    const tool = registry.get(name)
    if (!tool) {
      return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true }
    }
    const started = performance.now()
    try {
      const text = await tool.run(request.params.arguments ?? {})
      if (LOG.TOOLS) console.error(`[vulkan-spec-mcp] ${name} ${Math.round(performance.now() - started)} ms`)
      return { content: [{ type: 'text', text }] }
    } catch (error) {
      return { content: [{ type: 'text', text: `Error in ${name}: ${error.message}` }], isError: true }
    }
  })

  return server
}
