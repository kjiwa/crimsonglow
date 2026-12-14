#!/bin/sh
# Uploads a zip as a Lambda function's code and waits for the update to finish,
# using ambient AWS credentials.

set -eu

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

main() {
  [ "$#" -eq 2 ] || die "usage: $(basename "$0") <function> <zip>"
  _main_function="$1"
  _main_zip="$2"

  [ -n "$_main_function" ] || die "the function name is empty; run scripts/ci-vars.sh"
  [ -f "$_main_zip" ] || die "$_main_zip is missing; build it first"

  aws lambda update-function-code --function-name "$_main_function" \
    --zip-file "fileb://$_main_zip" --query CodeSha256 --output text
  aws lambda wait function-updated --function-name "$_main_function"
}

main "$@"
