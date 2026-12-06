#!/bin/bash
# Starts the Vulkan spec MCP server over stdio.
# Build the search data first with: deno task prep
deno run --allow-read --allow-env main.js "$@"
