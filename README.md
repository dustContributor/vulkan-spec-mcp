# vulkan-spec-mcp

A local [MCP](https://modelcontextprotocol.io) server, written in JavaScript for Deno, that serves the Vulkan
specification (with all registered extensions) to an LLM client.

It downloads the published `vkspec.html` from the Khronos registry (unless a local copy already exists), indexes it into
a searchable Markdown corpus plus JSON indexes, then answers with **quoted spec text and a section citation** instead of
model recall:

- the full specification with extension appendices, VUIDs, limits and features
- read-only, with no network access at query time, stdio transport

**Tested against Vulkan 1.4.370**, the registry `latest` build as of 2026-12-06. `deno task prep` follows `latest`
unless you supply a local document, so a later clone can index a newer build; `manifest.json` (and `vkspec_status`)
always report the version and sha256 actually indexed.

## Project goals

This project is **a toy project** made for practice. The goal was to have a very simple MCP that ran on Deno alone, so
there is no compile step and no second runtime to install.

For a more complete Vulkan MCP you can check out
[the official tutorial](https://docs.vulkan.org/tutorial/latest/AI_Assisted_Vulkan/02_environment_setup/01_introduction.html)
instead.

## AI disclaimer

This tool was made with AI. I've been writing code for many years, but I haven't reviewed this project on a line-by-line
basis. The base structure was a tiny web server I made in Deno a few years ago, but from there AI took the wheel. I
found it quite useful; however, use it at your own discretion.

## Requirements

- [Deno](https://deno.com/) 2.x (no other runtime or package manager)
- network access on first use: `deno task prep` downloads the spec unless you supply a `vkspec.html`, and the first
  `deno task start`/`deno task test` fetches the pinned MCP SDK and test packages into Deno's module cache unless it is
  already warm (`deno task check` prefetches the SDK). The running server never uses the network.

## Setup

```sh
deno task prep    # downloads vkspec.html into data/ if needed, then builds data/
deno task test    # unit + end-to-end + real-spec acceptance tests
```

`data/` is generated and git-ignored. `deno task prep` uses a `vkspec.html` in the repository root if present, then
`data/vkspec.html`; when neither exists it downloads the registry's
[`latest` build](https://registry.khronos.org/vulkan/specs/latest/html/vkspec.html) into `data/`. A `vkspec.html` you
place in the repository root yourself is not git-ignored (only `/data/` is), so keep it out of commits.

```sh
deno task prep --refresh                    # re-download over the copy in use, then rebuild
deno task prep --html /path/to/vkspec.html  # use a specific local document (no download)
deno task prep --url <url>                  # download from a mirror (needs a direct deno run, see below)
deno task prep --out <dir>                  # write artifacts elsewhere (env VKSPEC_DATA_DIR)
```

The task itself only permits the `registry.khronos.org` host; to use a mirror with `--url` or `VKSPEC_URL`, run
`deno run --allow-read --allow-write --allow-env --allow-net=<host> tools/prep.js` directly. `VKSPEC_HTML` pins the
source path, `VKSPEC_DATA_DIR` (or `--out`) selects the data directory used by both prep and the server.

`manifest.json` records the exact spec version and source sha256 that the index was built from.

## Run

```sh
deno task start   # or ./run.sh
```

The server speaks MCP over stdio and only reads its own `VKSPEC_DATA_DIR`/`VKSPEC_LOG_TOOLS` variables (set the latter
to `1` for per-tool timing logs on stderr); it never uses the network. `deno task start` and `run.sh` grant read and
environment access, so `VKSPEC_DATA_DIR` works there. If `data/` is missing the server exits with the exact command to
run.

## MCP client configuration

Both examples refer to `main.js` and `data/` by absolute path, so the entry does not depend on what working directory
the client launches the process in. Change `/home/you/git/vulkan-spec-mcp` to your checkout.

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

`cwd` is a documented field for VS Code's editor-managed `.vscode/mcp.json` (it defaults to the workspace folder when
the server runs inside a workspace); the absolute `main.js` argument plus `VKSPEC_DATA_DIR` keep the entry correct for
clients that ignore `cwd`.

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

> Clients launch the command without a shell, so `~` is **not** expanded and the child's working directory is the
> editor's, not this repository. Use an absolute path to `main.js` and set `VKSPEC_DATA_DIR` to the absolute `data/`
> path; that works for every client. `--allow-env` is what lets the server read the variable; the examples grant it, and
> without it the override is silently ignored and the server falls back to `data` relative to its working directory.
>
> `cwd` is documented for VS Code's editor-managed `.vscode/mcp.json` and supported by Cline, but it is not part of
> Claude Desktop's documented configuration, and VS Code's newer workspace-root portable form does not support it.
> Setting it as well is harmless. Without an absolute `main.js` and a reachable data path the server exits 1 with
> `No dataset found in data`, which clients report as `-32000 connection closed`.

## Tools

| Tool                          | What it does                                                                                                                                                                                                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vkspec_search`               | Ranked full-text search. Natural language or exact identifiers; an identifier query also returns the matching API definition first. Optional `chapter` filter and `limit`.                                                                                            |
| `vkspec_get_section`          | Reads one section by id, heading number (`"7.4.2"`), title, symbol name or anchor id. Paginated with `max_chars`/`offset`; `include_children` for whole chapters. A symbol, enum-value or anchor id returns a definition fragment and ignores the pagination options. |
| `vkspec_lookup_symbol`        | Exact lookup of a struct, command, enum, bitmask, handle, typedef, enum value/bit flag, extension, limit, feature or VUID. Returns declaration, members/values, `provided by`, and the spec text (parameter bullets + valid usage).                                   |
| `vkspec_toc`                  | Indented table of contents (top level or below any section), with optional title filter.                                                                                                                                                                              |
| `vkspec_find_usages`          | Every section mentioning an exact identifier, with occurrence counts and snippets; `exclude_definition` drops the definition section.                                                                                                                                 |
| `vkspec_modernize_check`      | Checks extension names against the spec's promotion/deprecation records (promoted → replacement/core version, deprecated, obsoleted, current).                                                                                                                        |
| `vkspec_format_compatibility` | A `VkFormat`'s compatibility class: block size/extent, texels per block, and every sibling format.                                                                                                                                                                    |
| `vkspec_explain`              | Auto-detects VUIDs, extensions, types, enum values, limits and features in arbitrary text (validation-layer stderr, struct dumps) and resolves them in one call.                                                                                                      |
| `vkspec_status`               | Which spec build is served (title, generator, source sha256, counts, self-check results).                                                                                                                                                                             |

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

## How it works

```
registry.khronos.org/vulkan/specs/latest/html/vkspec.html
        │  download (only when no local copy exists)
        ▼
data/vkspec.html ──► tools/prep.js ──► data/{manifest,sections,symbols,...}.json + corpus.md
                     (source.js, prep.js, html/)

data/*.json + corpus.md ──► main.js ──► dataset.js (load + lookups)
                            └──► server.js (MCP SDK, stdio) ──► handlers/*.js (tools) ──► search.js / responses.js
```

- **Prep** obtains the document (`source.js`: local copy or download into `data/`), tokenizes the Asciidoctor HTML once
  and writes Markdown section bodies plus indexes. Self-checks fail the build on unrendered tags, missing required
  symbols/anchors/members or implausible counts.
- **Sections**: one per `h2`–`h6` heading with an id; a section's body ends at the next heading of any level, so parent
  chapters do not duplicate child text.
- **Definition fragments**: each API prototype is stored as offsets into the enclosing `div.openblock` (prototype +
  parameter bullets + valid usage), capped at `MAX_FRAGMENT_CHARS`.
- **Anchors**: every HTML `id` maps to a corpus offset, so VUIDs, `limits-*` and `features-*` resolve exactly;
  `maxMemoryAllocationCount` also resolves through the `limits-*` name index.
- **Search**: identifier-aware BM25 over the corpus (parameters live in `config.js`). Identifiers are kept whole;
  camel-case parts and singular forms are fallbacks used only when the literal token has no match.
  Title/path/symbol/member/anchor boosts, changelog penalty, densest-window snippets.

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

Layout: `main.js` (entry), `server.js` (MCP wiring), `handlers/` (one module per tool group), `dataset.js` (load +
lookups), `search.js`, `responses.js` (text formatting), `html/` (tokenizer, symbol classifier, Markdown renderer),
`source.js` (locate/download the spec), `prep.js` + `tools/prep.js` (index builder), `formats.js`, `modernize.js`,
`config.js` (paths, limits, scoring constants), `utils.js` (shared helpers), `tests/`; `run.sh` and `test.sh` wrap the
start and test tasks.

## Limitations

- **Specification only.** No guide/tutorial/samples, no SPIR-V grammar, no hardware coverage (gpuinfo) or Vulkan
  Profiles — those live in other corpora.
- Tools only: the server exposes no MCP resources or prompts.
- Tables are flattened to pipe tables; `colspan`/`rowspan` cells are padded with empty cells.
- Section reads are paginated (`max_chars`/`offset`); definition fragments are capped at `MAX_FRAGMENT_CHARS` and point
  at the full section for the rest.
- `vkspec_get_section` with a symbol, enum-value or anchor id returns a definition fragment and ignores
  `max_chars`/`offset`/`include_children`.
- Superseded API definitions are indexed as anchor-only entries: `vkspec_lookup_symbol` returns the "superseded by …"
  warning and a short snippet rather than a member/parameter list (for example `VkBufferMemoryBarrier`,
  `VkRenderPassCreateInfo`, `vkCmdPipelineBarrier`).
- Ranking is BM25 over the whole corpus, so a broad query can rank a narrower section first (`create buffer` favors a
  buffer-collection section over the main Buffers chapter).
- Anchors inside table cells would map to the cell's line rather than the re-emitted row; the spec has no such anchors.
- English only.
- The dataset reflects whichever `vkspec.html` was downloaded or supplied at prep time; `manifest.json` records its
  version and sha256.
- Network access is used only to download the spec (`deno task prep`) and to populate Deno's module cache on first use;
  the running server has no network access.

## Attribution

The specification text is © The Khronos Group Inc. and is generated with Asciidoctor. This project downloads a local
copy from the [Khronos registry](https://registry.khronos.org/vulkan/specs/latest/html/vkspec.html), indexes it and
quotes it verbatim. It is not affiliated with or endorsed by The Khronos Group.

## License

This repository is licensed under the [Apache License, Version 2.0](LICENSE) — see [`LICENSE`](LICENSE) for the full
text, including the copyright, warranty and liability terms. Copyright 2026 dustContributor. Contributions are accepted
under the same license (Apache-2.0 §5).

The license covers this project's source code and documentation only. The Vulkan specification that the server
downloads, indexes and quotes — including the generated `data/` artifacts — is © The Khronos Group Inc. and remains
under Khronos' own terms; it is a separate work that is not relicensed here (see [Attribution](#attribution)).
