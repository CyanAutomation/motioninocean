#!/usr/bin/env bash
set -euo pipefail

target="${1:-}"
if [[ ! "$target" =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Fallow audit requires a full 40-character PR base SHA.\n' >&2
  exit 2
fi

if ! target_commit="$(git rev-parse --verify "${target}^{commit}")" || [[ "$target_commit" != "$target" ]]; then
  printf 'Fallow audit could not resolve the exact PR base commit.\n' >&2
  exit 2
fi

# Keep --all: without it Git documents the chosen best base as unspecified.
if ! merge_bases="$(git merge-base --all HEAD "$target_commit")" || [[ -z "$merge_bases" ]]; then
  printf 'Fallow audit could not resolve a merge base for the PR base SHA.\n' >&2
  exit 2
fi

mapfile -t candidates <<< "$merge_bases"
if [[ "${#candidates[@]}" -ne 1 ]]; then
  printf 'Fallow audit requires exactly one unique merge base; found %s best merge bases.\n' "${#candidates[@]}" >&2
  exit 2
fi
if [[ ! "${candidates[0]}" =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Fallow audit received an invalid merge-base SHA.\n' >&2
  exit 2
fi

printf '%s\n' "${candidates[0]}"
