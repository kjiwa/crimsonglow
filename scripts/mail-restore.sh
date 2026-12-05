#!/bin/sh
# Downloads the mail backup for <address> and its mbsyncrc into
# ~/crimsonglow-mail/ and prints per-folder message counts. With --push, also
# uploads the Maildir to an empty or new mailbox with `mbsync restore-<address>`.
# Uses ReadOnlyAccess to download and AdministratorAccess (SSM password read)
# to push, unless AWS_PROFILE is set.

set -eu

# shellcheck source=common.sh
. "$(dirname "$0")/common.sh"

readonly ARCHIVE_BUCKET="crimsonglow-archive"
readonly MAIL_DIR="$HOME/crimsonglow-mail"

_download() {
  mkdir -p "$MAIL_DIR/$1"
  aws s3 cp --only-show-errors "s3://$ARCHIVE_BUCKET/mbsyncrc" "$MAIL_DIR/mbsyncrc"
  aws s3 sync --only-show-errors --delete "s3://$ARCHIVE_BUCKET/migadu/$1" "$MAIL_DIR/$1"
  # S3 holds no empty directories, so mailboxes with no messages lose cur/new/tmp.
  find "$MAIL_DIR/$1" -name .uidvalidity -exec sh -c 'cd "$(dirname "$1")" && mkdir -p cur new tmp' sh {} \;
}

# mbsync does not de-duplicate against the server: pushing into a mailbox that already
# holds the mail doubles it.
_confirm_empty_target() {
  printf 'Pushing into a mailbox that already has this mail duplicates every message.\n' >&2
  printf 'Type %s to confirm the target is empty or new: ' "$1" >&2
  IFS= read -r _confirm_empty_target_answer
  [ "$_confirm_empty_target_answer" = "$1" ] || die "not confirmed; nothing pushed"
}

# The backup's sync state records every message as already on the server, so a push
# that trusts it would not re-create mail or folders that were later deleted there.
_drop_sync_state() {
  find "$MAIL_DIR/$1" \( -name .mbsyncstate -o -name .uidvalidity \) -exec rm -f {} +
}

_print_counts() {
  find "$MAIL_DIR/$1" -type d -name cur | sort | while IFS= read -r _print_counts_cur; do
    _print_counts_folder=$(dirname "$_print_counts_cur")
    _print_counts_n=$(find "$_print_counts_folder/cur" "$_print_counts_folder/new" -type f 2>/dev/null | wc -l)
    printf '%8d  %s\n' "$_print_counts_n" "${_print_counts_folder#"$MAIL_DIR/$1/"}"
  done
}

main() {
  _main_push=0
  if [ "${1:-}" = "--push" ]; then
    _main_push=1
    shift
  fi
  [ "$#" -eq 1 ] || die "usage: $(basename "$0") [--push] <address>"
  _main_address="$1"

  if [ "$_main_push" -eq 1 ]; then
    command -v mbsync >/dev/null 2>&1 || die "mbsync is required for --push but not installed"
  fi

  if [ "$_main_push" -eq 1 ]; then
    use_profile AdministratorAccess
  else
    use_profile ReadOnlyAccess
  fi

  _download "$_main_address"
  _print_counts "$_main_address"

  if [ "$_main_push" -eq 1 ]; then
    _confirm_empty_target "$_main_address"
    _drop_sync_state "$_main_address"
    mbsync -c "$MAIL_DIR/mbsyncrc" "restore-$_main_address"
  fi
}

main "$@"
