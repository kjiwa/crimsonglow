#!/bin/sh
# Builds webmail/dist/alps.zip with the terraform-aws-alps build at the commit in
# webmail/spine.ref: Alps at webmail/alps.ref, styled from the site's tokens, with the
# DMARC plugin and the stock sign-in page. Needs the built site (make build), git, go,
# jq, node, npm, ruby and zip.

set -eu

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
readonly ROOT
SPINE_URL="https://github.com/kjiwa/terraform-aws-alps"
readonly SPINE_URL
ASSETS="$ROOT/site/_site/~kjiwa/assets"
readonly ASSETS

_site_title() {
  ruby -ryaml -e 'puts YAML.load_file(ARGV[0]).fetch("title")' "$ROOT/site/_config.yml"
}

_fetch_spine() {
  _fetch_spine_ref=$(cat "$ROOT/webmail/spine.ref")
  git -C "$1" init -q
  git -C "$1" fetch -q --depth 1 "$SPINE_URL" "$_fetch_spine_ref"
  git -C "$1" checkout -q FETCH_HEAD
  _fetch_spine_head=$(git -C "$1" rev-parse HEAD)
  [ "$_fetch_spine_head" = "$_fetch_spine_ref" ] || die "checked out a commit other than $_fetch_spine_ref"
}

_write_settings() {
  _write_settings_title=$(_site_title)
  _write_settings_ref=$(cat "$ROOT/webmail/alps.ref")
  jq -n --arg title "Mail · $_write_settings_title" --arg alps_ref "$_write_settings_ref" \
    '{title: $title, alps_ref: $alps_ref, login_title: true, skip_patches: ["patch-30-sso"]}' \
    >"$1/settings.json"
}

# The inputs are the spine's build directory plus this site's settings, theme, icon and
# fonts. Only the plugins copied here are compiled in.
_assemble_inputs() {
  _assemble_inputs_spine="$1"
  _assemble_inputs_dir="$2"
  cp -R "$_assemble_inputs_spine/build/." "$_assemble_inputs_dir"
  rm -rf "$_assemble_inputs_dir/plugins"
  mkdir "$_assemble_inputs_dir/plugins"
  cp -R "$_assemble_inputs_spine/build/plugins/dmarc" "$_assemble_inputs_dir/plugins/dmarc"
  node "$ROOT/scripts/webmail-theme.mjs" "$ASSETS/site-tokens.css" >"$_assemble_inputs_dir/theme.css"
  cp "$ROOT/site/~kjiwa/assets/favicon.svg" "$_assemble_inputs_dir/icon.svg"
  cp -R "$ASSETS/fonts" "$_assemble_inputs_dir/fonts"
  _write_settings "$_assemble_inputs_dir"
}

main() {
  for _main_cmd in git go jq node npm ruby zip; do
    command -v "$_main_cmd" >/dev/null 2>&1 || die "$_main_cmd is required"
  done
  [ -f "$ASSETS/site-tokens.css" ] || die "build the site first: make build"

  _main_work="$(mktemp -d "${TMPDIR:-/tmp}/webmail.XXXXXX")"
  trap 'rm -rf "$_main_work"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  mkdir "$_main_work/spine" "$_main_work/inputs"

  _fetch_spine "$_main_work/spine"
  _assemble_inputs "$_main_work/spine" "$_main_work/inputs"
  rm -f "$ROOT/webmail/dist/alps.zip"
  # Set, these would make the shared build deploy or download its own toolchains.
  (unset FUNCTION_NAME NODE_VERSION GO_VERSION &&
    sh "$_main_work/inputs/build.sh" "$ROOT/webmail/dist/alps.zip")
}

main "$@"
