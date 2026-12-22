#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)
source_url=https://github.com/anthropics/skills.git
revision=c82f95bc9d46711013adb11f692bcd915f559ce0
destination="$repo_root/.atlante/anthropic-skills"

if [[ -e "$destination" ]]; then
  if [[ -f "$destination/.atlante-revision" && $(cat "$destination/.atlante-revision") == "$revision" ]]; then
    printf 'Skill Anthropic disponibili in %s/skills\n' "$destination"
    exit 0
  fi
  printf 'Il percorso esiste già con una revisione diversa: %s\n' "$destination" >&2
  exit 1
fi

mkdir -p -- "$(dirname -- "$destination")"
checkout=$(mktemp -d "$repo_root/.atlante/anthropic-skills.XXXXXX")
trap 'rm -rf -- "$checkout"' EXIT
git -C "$checkout" init -q
git -C "$checkout" fetch --depth=1 "$source_url" "$revision"
mkdir "$checkout/catalog"
git -C "$checkout" archive FETCH_HEAD | tar -xf - -C "$checkout/catalog"
test -d "$checkout/catalog/skills"
printf '%s\n' "$revision" > "$checkout/catalog/.atlante-revision"
mv -T -- "$checkout/catalog" "$destination"
printf 'Skill Anthropic disponibili in %s/skills\n' "$destination"
