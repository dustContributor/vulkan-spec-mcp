#!/usr/bin/env bash
set -e

deno test --allow-read --allow-write --allow-env --allow-run "$@"
