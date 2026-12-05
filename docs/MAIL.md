# Mail

Mail is hosted by Migadu. This repository owns three things around it: the DNS records, the
webmail at `mail.crimsonglow.ca`, and a daily backup. How they fit into AWS:
[`ARCHITECTURE.md`](ARCHITECTURE.md).

## Webmail

`mail.crimsonglow.ca` serves [Alps](https://github.com/migadu/alps), Migadu's own webmail. Its
config is [`alps.toml.tftpl`](../terraform/webmail/alps.toml.tftpl), rendered by Terraform;
[`webmail/run.sh`](../webmail/run.sh) writes it at start and starts Alps, and the Lambda Web
Adapter proxies requests to it. Sign-in goes to Migadu's IMAP and SMTP servers, calendars and
contacts to Migadu's CalDAV and CardDAV server, and filters to its ManageSieve server. Alps stores
a user's settings in IMAP metadata, so the function holds no state beyond the login key.

Alps ships a fixed set of themes. [`scripts/webmail-build.sh`](../scripts/webmail-build.sh) checks
out the commit in [`webmail/alps.ref`](../webmail/alps.ref), and
[`webmail/theme.mjs`](../webmail/theme.mjs) rewrites the default theme's colours, and Alps' fonts,
title and logo, from the site's design tokens
([`site/_sass/tokens.scss`](../site/_sass/tokens.scss)) and font faces
([`site/_sass/fonts.scss`](../site/_sass/fonts.scss)), published together as `site-tokens.css`.
[`webmail/paths.mjs`](../webmail/paths.mjs) adds a layer of URL encoding to mailbox and DAV path
segments, because API Gateway decodes the path once more than Alps expects and names containing
`/`, such as `[Gmail]/All Mail`, would otherwise 404.
[`webmail/vite.config.mjs`](../webmail/vite.config.mjs) merges the chunks the browser fetches
together, and the build fails if the page itself asks for more than a few assets, or if the
frontend names an absolute path to a file its build lacks.

[`webmail/plugins.mjs`](../webmail/plugins.mjs) copies [`webmail/plugins/`](../webmail/plugins), the
DMARC plugin (see [DMARC](#dmarc)), into the tree and registers it; the build runs its Go tests
before compiling.

A token or font change reaches the webmail on the next deploy. To update Alps, change `alps.ref`
and run `make webmail`; the patches fail loudly if upstream moved something they edit. Before moving
the pin back, read upstream's
[WebAuthn rollback steps](https://github.com/migadu/alps/blob/main/docs/WEBAUTHN_COORDINATION.md#deployment-and-rollback):
an older Alps reads only the old 2FA record, which can restore removed keys or hold none at all.

Limits:

- A request over about 4.5 MB in total is rejected by API Gateway with a 413: attachments are
  base64-encoded on upload and Lambda caps payloads at 6 MB. Send larger files from Migadu's
  webmail or any IMAP client.
- Two-factor sign-in is WebAuthn only (passkey or security key), with one-time recovery codes for a
  lost key; Alps has no TOTP. Both are stored in the mailbox's IMAP metadata. Alps asks for a key
  at its own login; IMAP and SMTP clients are never asked.
- Rate limits and sessions are per Lambda environment. The stage throttles total load, and the
  login cookie rebuilds a session on any environment.

Rotate the login key (signs everyone out):

```sh
scripts/tf.sh apply -replace=random_bytes.login_key
```

## DMARC

The `_dmarc` record in [`terraform.tfvars`](../terraform/terraform.tfvars) publishes `p=none` and
sends aggregate reports to the mailbox. Providers mail one XML report a day, so the inbox fills
with them unless a filter files them away. In Settings > Filters, add this rule to the existing
script (a second script would replace it):

```sieve
require ["fileinto", "mailbox"];
if header :contains "subject" "Report Domain: crimsonglow.ca" {
  fileinto :create "DMARC";
  stop;
}
```

The DMARC tab reads that folder: the last 30 days of reports by report date, the newest 200 messages
at most. It totals messages that passed DMARC, lists each sending IP with its DKIM, SPF and DMARC
results, and ends in a verdict that, once everything passes, names the policy to move to from the
one the newest report shows published. It names one only when the reports cover 14 days and none was
skipped; until then it says which is missing. Deleting a skipped message from the folder releases
the advice. Attachments it cannot read (malformed, over 5 MiB, or decompressing past 10 MiB) or
cannot trust (no end date, an end date more than two days ahead, or an impossible message count) are
skipped and counted at the foot of the page.

Move the record to `p=quarantine` once the verdict names it and Migadu is the only source listed. A
source that fails DMARC must be fixed or retired first; at `quarantine` its mail goes to spam.

## Mailboxes

Add a mailbox:

1. Create it in Migadu.
2. Add its address to `mailboxes` in [`terraform.tfvars`](../terraform/terraform.tfvars).
3. Store its IMAP password: `scripts/mail-password.sh <address>`.
4. Apply: `scripts/tf.sh apply`.

Rotate a password: change it in Migadu, then run `scripts/mail-password.sh <address>`. No apply
is needed.

Remove a mailbox: delete it from `mailboxes` and apply, then delete its SSM parameter and its
`migadu/<address>/` prefix in the archive bucket. Terraform leaves both in place.

## Backup

A daily CodeBuild job (`mail-backup`, started by EventBridge Scheduler) pulls each mailbox in
`mailboxes` with `mbsync` into the `crimsonglow-archive` bucket under `migadu/<address>/`, as a
Maildir. The rendered `mbsyncrc` sits at the bucket root. The pull never expunges, and a folder
deleted on the server keeps its archived copy (only an empty one is dropped); history lives in
S3 versions. Retention and alarm timing: [`ARCHITECTURE.md`](ARCHITECTURE.md#mail-backup).

## Alerts

Confirm the SNS subscription from the email AWS sends after the first apply; alerts do not
arrive until it is confirmed.

When the alarm fires, read the build log in the `/aws/codebuild/mail-backup` log group, fix the
cause, then run a build:

```sh
aws codebuild start-build --project-name mail-backup
```

The alarm emails again when the backup recovers.

## Restore

Needs `isync` (`mbsync`) and the AWS CLI:

```sh
scripts/mail-restore.sh <address>         # download to ~/crimsonglow-mail/, print folder counts
scripts/mail-restore.sh --push <address>  # also upload to <address>, which must be empty or new
```

- `--push` is for a lost or new mailbox. It asks you to confirm the target is empty, because
  `mbsync` does not de-duplicate and a second push doubles the mail. It also ignores the backup's
  sync state, so it re-creates deleted folders. To recover a few messages from a mailbox that
  still exists, open the Maildir in a client and copy them.
- Read offline: point any Maildir-capable client at `~/crimsonglow-mail/<address>/`.
- Another provider: run `scripts/mail-restore.sh <address>`, edit `Host` and `User` (and
  `PassCmd`) in the downloaded `~/crimsonglow-mail/mbsyncrc`, then run
  `mbsync -c ~/crimsonglow-mail/mbsyncrc restore-<address>` directly: `--push` downloads
  `mbsyncrc` again and overwrites the edit.
