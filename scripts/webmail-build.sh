#!/bin/sh
# Builds webmail/dist/alps.zip: the pinned Alps tree, restyled with the site's tokens,
# patched for API Gateway's path decoding and extended with the DMARC plugin, compiled for
# Lambda (linux/arm64) beside webmail/run.sh. Needs the built site (make build), go, node,
# npm, ruby, git and zip.

set -eu

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
readonly ROOT
ALPS_URL="https://github.com/migadu/alps"
readonly ALPS_URL
FIRST_LOAD_ASSETS=6
readonly FIRST_LOAD_ASSETS

_checkout_alps() {
  _checkout_alps_dir="$1"
  git -C "$_checkout_alps_dir" init -q
  _checkout_alps_ref=$(cat "$ROOT/webmail/alps.ref")
  git -C "$_checkout_alps_dir" fetch -q --depth 1 "$ALPS_URL" "$_checkout_alps_ref"
  git -C "$_checkout_alps_dir" checkout -q FETCH_HEAD
}

_site_title() {
  ruby -ryaml -e 'puts YAML.load_file(ARGV[0]).fetch("title")' "$ROOT/site/_config.yml"
}

_build_frontend() {
  cp "$ROOT/webmail/vite.config.mjs" "$1/frontend/vite.crimsonglow.config.mjs"
  (cd "$1/frontend" && npm ci --silent &&
    npm run build --silent -- --config vite.crimsonglow.config.mjs)
}

# The page asks for these all at once; see webmail/vite.config.mjs.
_check_first_load() {
  _check_first_load_count=$(grep -cE '(src|href)="/assets/' "$1/frontend/dist/index.html") ||
    die "index.html names no assets under /assets/"
  [ "$_check_first_load_count" -le "$FIRST_LOAD_ASSETS" ] ||
    die "first load asks for $_check_first_load_count assets; the limit is $FIRST_LOAD_ASSETS"
}

# theme.mjs deletes files that Alps' code may still name.
_check_static_paths() {
  _check_static_paths_dist="$1/frontend/dist"
  _check_static_paths_found=$(grep -ohE "[\"'\`(]/[A-Za-z0-9._-][A-Za-z0-9._/-]*\.[A-Za-z0-9]+[\"'\`)?#]" \
    "$_check_static_paths_dist/index.html" "$_check_static_paths_dist"/assets/*.js \
    "$_check_static_paths_dist"/assets/*.css) ||
    die "cannot collect file paths from the built frontend"
  _check_static_paths_missing=""
  for _check_static_paths_path in $(echo "$_check_static_paths_found" | sed 's/^.//;s/.$//' | sort -u); do
    [ -f "$_check_static_paths_dist$_check_static_paths_path" ] ||
      _check_static_paths_missing="$_check_static_paths_missing $_check_static_paths_path"
  done
  [ -z "$_check_static_paths_missing" ] ||
    die "the build names files it lacks:$_check_static_paths_missing"
}

_test_plugins() {
  (cd "$1" && go test ./plugins/dmarc/)
}

_build_binary() {
  (cd "$1" && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 \
    go build -trimpath -ldflags "-s -w" -o "$2" ./cmd/alps)
}

main() {
  for _main_cmd in git go node npm ruby zip; do
    command -v "$_main_cmd" >/dev/null 2>&1 || die "$_main_cmd is required"
  done

  _main_tokens="$ROOT/site/_site/~kjiwa/assets/site-tokens.css"
  [ -f "$_main_tokens" ] || die "build the site first: make build"

  _main_work="$(mktemp -d "${TMPDIR:-/tmp}/webmail.XXXXXX")"
  trap 'rm -rf "$_main_work"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  _main_alps="$_main_work/alps"
  _main_stage="$_main_work/stage"
  mkdir -p "$_main_alps" "$_main_stage"

  _main_title=$(_site_title)
  _checkout_alps "$_main_alps"
  node "$ROOT/webmail/theme.mjs" "$_main_alps" "$_main_tokens" \
    "$ROOT/site/~kjiwa/assets/favicon.svg" "Mail · $_main_title"
  node "$ROOT/webmail/paths.mjs" "$_main_alps"
  node "$ROOT/webmail/plugins.mjs" "$_main_alps"
  _build_frontend "$_main_alps"
  _check_first_load "$_main_alps"
  _check_static_paths "$_main_alps"
  _test_plugins "$_main_alps"
  _build_binary "$_main_alps" "$_main_stage/alps"
  cp "$ROOT/webmail/run.sh" "$_main_stage/run.sh"

  mkdir -p "$ROOT/webmail/dist"
  rm -f "$ROOT/webmail/dist/alps.zip"
  (cd "$_main_stage" && zip -q -X "$ROOT/webmail/dist/alps.zip" alps run.sh)
}

main "$@"
