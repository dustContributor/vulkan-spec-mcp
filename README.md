# vulkan-spec-mcp

A local [MCP](https://modelcontextprotocol.io) server, written in JavaScript for Deno, that serves the Vulkan
specification, including all registered extensions, to an LLM client. It indexes `vkspec.html` into a searchable
Markdown corpus and returns **quoted spec text with section citations** instead of model recall.

The server covers the full specification, including extension appendices, VUIDs, limits and features. It is read-only,
uses stdio transport, and never uses the network at query time.

**Tested against Vulkan 1.4.370**, the registry `latest` build as of 2026-12-06. `deno task prep` follows `latest`
unless you supply a local document, so a later clone can index a newer build; `manifest.json` and `vkspec_status` report
the version and sha256 actually indexed.

## Project goals

This is a practice project: a deliberately simple Deno-only MCP server that runs from source with no required compile
step or second runtime. An optional standalone executable can be built with Deno. For a more complete implementation,
see [the official tutorial](https://docs.vulkan.org/tutorial/latest/AI_Assisted_Vulkan/introduction.html).

## AI disclaimer

This tool was made with AI. I've been writing code for many years, but I haven't reviewed this project on a line-by-line
basis. The base structure was a tiny web server I made in Deno a few years ago, but from there AI took the wheel. I
found it quite useful; however, use it at your own discretion.

## Requirements

- [Deno](https://deno.com/) 2.x (no other runtime or package manager). Either download and run Deno's executable as-is,
  or add it to your path; it's that simple.
- Network access may be needed on first use: `deno task prep` downloads the spec unless you supply a `vkspec.html`, and
  the first `deno task start`/`deno task test` fetches the pinned packages into Deno's module cache unless it is already
  warm (`deno task check` prefetches the SDK). The running server never uses the network.

## Setup

```sh
deno task prep    # downloads vkspec.html into data/ if needed, then builds data/
deno task test    # unit + end-to-end + real-spec acceptance tests
```

`data/` is generated and git-ignored. Prep uses an explicit `--html`/`VKSPEC_HTML` path first, then a `vkspec.html` in
the repository root, then `data/vkspec.html`; otherwise it downloads the registry's
[latest build](https://registry.khronos.org/vulkan/specs/latest/html/vkspec.html) into `data/`.

```sh
deno task prep --refresh                    # re-download over the copy in use, then rebuild
deno task prep --html /path/to/vkspec.html  # use a specific local document (no download)
deno task prep --out <dir>                  # write artifacts elsewhere (also settable with VKSPEC_DATA_DIR)
```

`--out`/`VKSPEC_DATA_DIR` selects the data directory used by both prep and the server. The task permits only
`registry.khronos.org`; for a mirror with `--url`/`VKSPEC_URL`, run
`deno run --allow-read --allow-write --allow-env --allow-net=<host> tools/prep.js` directly.

## Run

```sh
deno task start   # or ./run.sh
```

The server speaks MCP over stdio. Of the `VKSPEC_*` variables, the server uses only `VKSPEC_DATA_DIR` and
`VKSPEC_LOG_TOOLS` (set the latter to `1` for per-tool timing logs on stderr); `VKSPEC_HTML` and `VKSPEC_URL` affect
prep only. `deno task start` and `run.sh` grant the required read/environment access. Without an override, the server
loads `data/` next to `config.js`, so it works from any working directory. If that directory is missing, the server
exits with the exact command to run.

## MCP client configuration

Change `/home/you/git/vulkan-spec-mcp` to your checkout folder.

VS Code (`.vscode/mcp.json`):

```json
{
  "servers": {
    "vulkan-spec-mcp": {
      "type": "stdio",
      "command": "deno",
      "args": ["run", "--allow-read", "--allow-env", "/home/you/git/vulkan-spec-mcp/main.js"],
      "cwd": "/home/you/git/vulkan-spec-mcp",
      "env": {
        "VKSPEC_DATA_DIR": "/home/you/git/vulkan-spec-mcp/data"
      }
    }
  }
}
```

Claude Desktop / Cline (`mcpServers` key):

```json
{
  "mcpServers": {
    "vulkan-spec-mcp": {
      "command": "deno",
      "args": ["run", "--allow-read", "--allow-env", "/home/you/git/vulkan-spec-mcp/main.js"],
      "env": {
        "VKSPEC_DATA_DIR": "/home/you/git/vulkan-spec-mcp/data"
      }
    }
  }
}
```

> Clients launch the command without a shell, so `~` is not expanded and relative `data/` paths may resolve outside this
> repository. Use the absolute paths shown; `--allow-env` is required for `VKSPEC_DATA_DIR`. `cwd` is supported by VS
> Code and Cline but unnecessary with absolute paths, and is not documented for Claude Desktop. Without a reachable
> dataset, the server exits with `No dataset found`, which clients report as `-32000 connection closed`.

## Tools

| Tool                          | What it does                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vkspec_search`               | Ranked full-text search using natural language or identifiers. Identifier queries also return the matching definition first. Optional `chapter` and `limit`.                          |
| `vkspec_get_section`          | Reads a section by id, number, title, symbol or anchor. Supports `max_chars`/`offset` and `include_children`; symbol, enum-value and anchor ids return a definition fragment instead. |
| `vkspec_lookup_symbol`        | Exact lookup of APIs, enum values, extensions, limits, features and VUIDs; returns the declaration, members/values, `provided by` and spec text.                                      |
| `vkspec_toc`                  | Indented table of contents, optionally below a section or filtered by title.                                                                                                          |
| `vkspec_find_usages`          | Sections mentioning an exact identifier, with counts and snippets; `exclude_definition` drops the definition section.                                                                 |
| `vkspec_modernize_check`      | Extension status from the spec's promotion/deprecation records.                                                                                                                       |
| `vkspec_format_compatibility` | A format's compatibility class: block size/extent, texels per block and sibling formats.                                                                                              |
| `vkspec_explain`              | Resolves VUIDs, extensions, types, enum values, limits and features found in arbitrary text.                                                                                          |
| `vkspec_status`               | Indexed spec build: title, generator, source sha256, counts and self-check results.                                                                                                   |

### Examples

```jsonc
{ "query": "image layout transitions" }                                  // vkspec_search
{ "name": "VkBufferCreateInfo" }                                         // vkspec_lookup_symbol
{ "id": "7.4.2" }                                                        // vkspec_get_section
{ "name": "vkCreateBuffer", "limit": 5 }                                 // vkspec_find_usages
{ "names": ["VK_EXT_debug_marker", "VK_KHR_swapchain"] }                 // vkspec_modernize_check
{ "format": "VK_FORMAT_ASTC_4x4_UNORM_BLOCK" }                           // vkspec_format_compatibility
{ "text": "Validation Error: [ VUID-vkCreateBuffer-flags-00911 ] ..." }  // vkspec_explain
```

## Standalone executable

Deno allows for building a standalone executable for the current OS and architecture, after `deno task prep`:

```sh
deno task compile    # writes ./vulkan-spec-mcp; embeds code and dependencies only
./vulkan-spec-mcp    # MCP over stdio; reads ./data/ next to the executable
```

The binary embeds the JavaScript entrypoint and pinned dependencies, but **not** the generated dataset. At runtime it
reads the same seven artifacts from an on-disk `data/` directory that `deno run main.js` uses. Keep `data/` next to the
executable, or set `VKSPEC_DATA_DIR` to an absolute path; no particular cwd is required. The prep-only source document
is not needed at runtime. To pick up a newer specification, run `deno task prep`; a recompile is only needed when the
JavaScript or dependencies change. Point an MCP client at the absolute executable path; `VKSPEC_DATA_DIR` is optional.

VS Code (`.vscode/mcp.json`):

```json
{
  "servers": {
    "vulkan-spec-mcp": {
      "type": "stdio",
      "command": "/home/you/git/vulkan-spec-mcp/vulkan-spec-mcp"
    }
  }
}
```

Claude Desktop / Cline (`mcpServers` key):

```json
{
  "mcpServers": {
    "vulkan-spec-mcp": {
      "command": "/home/you/git/vulkan-spec-mcp/vulkan-spec-mcp"
    }
  }
}
```

Replace the path with the absolute location of your binary; on Windows use the `.exe` name and escaped backslashes, for
example `"C:\\tools\\vulkan-spec-mcp.exe"`. No `args`, `cwd`, or `env` entries are needed as long as `data/` sits beside
the executable. If you move the binary without its `data/` directory, add `VKSPEC_DATA_DIR` to `env`.

## How it works

```
source.js (local or downloaded vkspec.html)
        │
        ▼
tools/prep.js ──► data/{corpus.md, *.json}
        │
        ▼
main.js ──► dataset.js ──► server.js (MCP/stdio) ──► handlers/*.js, search.js, responses.js
```

- **Prep** parses the HTML once, writes the Markdown corpus and indexes, and fails the build on unrendered tags, missing
  required entities or implausible counts.
- **Sections and fragments**: each id-bearing `h2`–`h6` is a section ending at the next heading; API definitions are
  capped offsets into their enclosing `div.openblock`.
- **Anchors**: every HTML `id` maps to a corpus offset, so VUIDs, limits and features resolve exactly.
- **Search**: identifier-aware BM25 with title/path/symbol boosts, a changelog penalty and dense snippets. Identifiers
  stay whole; camel-case and singular forms are fallbacks when the literal token has no match.

## Data artifacts

| File              | Contents                                                                          |
| ----------------- | --------------------------------------------------------------------------------- |
| `vkspec.html`     | downloaded source document, kept so later preps skip the network                  |
| `manifest.json`   | spec title/version/generator, source sha256, counts, self-checks                  |
| `sections.json`   | id, level, number, title, parent, children, body offsets                          |
| `corpus.md`       | concatenated Markdown section bodies                                              |
| `symbols.json`    | API definitions: kind, prototype, members/params, `provided by`, fragment offsets |
| `members.json`    | enum/bitmask value → owning type, value, provided by                              |
| `anchors.json`    | every HTML `id` → corpus offset                                                   |
| `extensions.json` | `VK_*` extension metadata from the appendix                                       |

## Development

```sh
deno task test    # unit + e2e + acceptance
deno task check   # type-check main.js (also prefetches the MCP SDK)
deno task fmt     # format
deno task lint    # lint
deno task prep    # rebuild data/ (add --refresh to re-download the spec)
```

Layout: `main.js` (entry), `server.js` (MCP), `handlers/` (tools), `dataset.js` (load/lookups), `search.js`,
`responses.js`, `html/` (tokenizer and renderer), `source.js`, `prep.js` and `tools/prep.js` (spec acquisition and
indexing), `formats.js`, `modernize.js`, `config.js`, `utils.js`, `tests/`; `run.sh` and `test.sh` wrap the start and
test tasks.

## Limitations

- **Specification only.** No guide/tutorial/samples, SPIR-V grammar, hardware coverage (gpuinfo) or Vulkan Profiles.
- Tools only; the server exposes no MCP resources or prompts.
- Tables are flattened to pipe tables; `colspan`/`rowspan` cells are padded with empty cells.
- Long sections are paginated (`max_chars`/`offset`); definition fragments are capped at `MAX_FRAGMENT_CHARS` and point
  to the full section for the remainder.
- Superseded APIs are indexed as anchor-only entries: lookup returns the "superseded by …" warning and a short snippet
  instead of a member/parameter list (for example `VkBufferMemoryBarrier`, `VkRenderPassCreateInfo`,
  `vkCmdPipelineBarrier`).
- BM25 ranks some broad queries in narrow sections first (`create buffer` favors a buffer-collection section over the
  main Buffers chapter).
- Anchors inside table cells would map to the cell's line rather than the re-emitted row; the spec has no such anchors.
- English only.

## Attribution

The specification text is © The Khronos Group Inc., generated with Asciidoctor and downloaded from the
[Khronos registry](https://registry.khronos.org/vulkan/specs/latest/html/vkspec.html). The server indexes and quotes it
verbatim; it and the generated `data/` artifacts remain under Khronos' terms and are not relicensed here. This project
is not affiliated with or endorsed by The Khronos Group.

## License

The project's source code and documentation are licensed under the [Apache License, Version 2.0](LICENSE), copyright
2026 dustContributor. Contributions are accepted under the same license (Apache-2.0 §5).
