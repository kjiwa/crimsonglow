# Mail

Mail is hosted by Migadu. This repository owns four things around it: the DNS records, the
webmail at `mail.crimsonglow.ca`, a spam screen, and a daily backup. How they fit into AWS:
[`ARCHITECTURE.md`](ARCHITECTURE.md).

## Webmail

`mail.crimsonglow.ca` serves [Alps](https://github.com/migadu/alps), Migadu's own webmail. Its
config is [`alps.toml.tftpl`](../terraform/webmail/alps.toml.tftpl), rendered by Terraform; the
bundle's entrypoint writes it at start and starts Alps, and the Lambda Web Adapter proxies requests
to it. Sign-in goes to Migadu's IMAP and SMTP servers, calendars and
contacts to Migadu's CalDAV and CardDAV server, and filters to its ManageSieve server. Alps stores
a user's settings in IMAP metadata, so the function holds no state beyond the login key.

[`scripts/webmail-build.sh`](../scripts/webmail-build.sh) builds the bundle with the build of
[terraform-aws-alps](https://github.com/kjiwa/terraform-aws-alps#building-without-the-module), the
commit in [`webmail/spine.ref`](../webmail/spine.ref), from Alps at the commit in
[`webmail/alps.ref`](../webmail/alps.ref). That repository holds the patches, the Lambda
entrypoint, the chunk grouping, the DMARC plugin (see [DMARC](#dmarc)) and the build's checks.
Only the build is shared: its single sign-on patch is skipped, so Alps keeps its own login, and this
repository deploys the bundle to its own function.

Alps ships a fixed set of themes. [`scripts/webmail-theme.mjs`](../scripts/webmail-theme.mjs) maps
the site's design tokens ([`site/_sass/tokens.scss`](../site/_sass/tokens.scss)) and font faces
([`site/_sass/fonts.scss`](../site/_sass/fonts.scss)), published together as `site-tokens.css`, onto
the default theme. The title and logo come from the site's title and favicon.

A token or font change reaches the webmail on the next deploy. To update Alps, change `alps.ref`; to
take a newer shared build, change `spine.ref`. Then run `make webmail`: the patches fail loudly if
upstream moved something they edit. Before moving the Alps pin back, read upstream's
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
if header :matches "subject" "*Report Domain:*crimsonglow.ca*" {
  fileinto :create "DMARC";
  stop;
}
```

The wildcards are there because reporters decorate the subject: Amazon SES writes
`Report Domain: {crimsonglow.ca}`.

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

## Spam screen

Migadu scores mail on arrival but does not learn from what you file as junk, so a second check
runs here. Every 5 minutes the `mail-screen` function reads the mail that reached INBOX in the
last window, asks the Bedrock model in `mail_screen_model`
([`terraform.tfvars`](../terraform/terraform.tfvars)) whether each message is spam, and moves spam
to Junk. It never deletes. Junk empties after 30 days; the backup keeps a copy.

- **What the model sees:** the sender, recipient, subject and date headers, the authentication
  results, and the first 8,000 characters of the text. Attachments are never sent.
- **Senders you have written to** (To and Cc in Sent), your mailboxes and the addresses in
  `alert_emails` are never screened, unless the message fails DMARC.
- **A message you move back to INBOX stays there:** only newly delivered mail is screened.
- **If a check fails** (model or mail server unavailable), the message stays in INBOX. An alarm
  emails when a run fails all its retries, and another when runs stop for 15 minutes.
- **Why a message moved:** the `/aws/lambda/mail-screen` log group holds one line per message with
  the verdict and the model's reason.

To compare models against your own INBOX and Junk, read-only:

```sh
AWS_PROFILE=AdministratorAccess-<account> node mail-screen/eval.mjs <address> <model id>...
```

`--spam <uid,...>` counts those INBOX messages as spam, and `--own <address,...>` mirrors
`alert_emails`. Anthropic models on Bedrock need the account's use-case form first, and Claude 5.5
models reject the `temperature` that [`classify.mjs`](../mail-screen/classify.mjs) sets.

## Mailboxes

Add a mailbox:

1. Create it in Migadu.
2. Add its address to `mailboxes` in [`terraform.tfvars`](../terraform/terraform.tfvars).
3. Store its IMAP password: `scripts/mail-password.sh <address>`.
4. Apply: `scripts/tf.sh apply`. The mailbox is now backed up and screened.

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
