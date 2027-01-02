# crimsonglow.ca

Source for [crimsonglow.ca](https://crimsonglow.ca): a Jekyll site, an Alps webmail, a spam
screen and a daily backup for its mailbox, and the Terraform that runs them on AWS.

## Repository

| Path | Holds |
|---|---|
| [`site/`](site/) | Jekyll source; `_site/` is the built output |
| [`terraform/`](terraform/) | AWS infrastructure: S3, CloudFront, Route 53, IAM, webmail, spam screen, mail backup |
| [`webmail/`](webmail/) | Alps webmail: the pinned Alps commit and the pinned [terraform-aws-alps](https://github.com/kjiwa/terraform-aws-alps) commit whose build produces the bundle |
| [`mail-screen/`](mail-screen/) | The Lambda function that moves spam from INBOX to Junk, its tests and its model eval |
| [`scripts/`](scripts/) | POSIX `sh` checks and tooling, plus Python and Node helpers |
| [`docs/`](docs/) | [`ARCHITECTURE.md`](docs/ARCHITECTURE.md): what is deployed. [`MAIL.md`](docs/MAIL.md): webmail, spam screen, backup, restore |
| [`.github/`](.github/) | CI, deploy, weekly link check, Terraform checks, Dependabot |
| [`LICENSE`](LICENSE), [`LICENSE-CONTENT`](LICENSE-CONTENT) | Licenses; see [License](#license) |

Inside `site/`:

| Path | Holds |
|---|---|
| `_posts/`, `_tools/`, `_layouts/`, `_includes/`, `_data/`, `_sass/` | Required at the Jekyll source root, so they sit beside `~kjiwa/` |
| `_sass/tokens.scss` | Design tokens: the source of colours and font stacks for the site and the webmail. `theme-color` in `_layouts/default.html` and `~kjiwa/assets/favicon.svg` carry literal copies |
| `_data/redirects.yml` | Legacy path to target; the single source for the JavaScript fallback and the edge router |
| `robots.txt` | Must live at the host root to be honoured by crawlers |
| `~kjiwa/` | Pages and assets, served at `/~kjiwa/`; `assets/resaw.js` is the resaw calculator's solver, tested by `scripts/resaw.test.mjs` |

In a shell, quote it or prefix it (`cd "./~kjiwa"`): a bare `~kjiwa` expands to a home directory.

## Prerequisites

- Ruby matching [`site/.ruby-version`](site/.ruby-version), and Bundler. `site/Gemfile.lock`
  covers `arm64-darwin`, `x86_64-linux` and `aarch64-linux`, so `bundle install` works on Apple
  Silicon and mainstream glibc Linux without `bundle lock --add-platform`. musl distros such as
  Alpine are not covered.
- [`shellcheck`](https://www.shellcheck.net/) to lint scripts.
- Terraform matching `required_version` in [`terraform/providers.tf`](terraform/providers.tf),
  the AWS CLI and an authenticated [`gh`](https://cli.github.com/) to manage the infrastructure.
  The AWS CLI needs SSO profiles named `AdministratorAccess-<account>` and
  `ReadOnlyAccess-<account>`, where `<account>` is `account_id` in
  [`terraform.tfvars`](terraform/terraform.tfvars).
- Node, matching [`ci.yml`](.github/workflows/ci.yml), to build the site, run the tests and build
  the webmail bundle and the spam screen; run `npm ci` first.
- Go, matching [`ci.yml`](.github/workflows/ci.yml), plus `git`, `jq` and `zip`, to build the
  webmail bundle.
- `curl` and `dig` for the live checks.
- `python3` for `make serve` and the social share card.
- ImageMagick 6 or 7 and an Arial-metric font to regenerate the social share card only; see
  [`scripts/og-card.sh`](scripts/og-card.sh) for fonts and override variables.

  ```sh
  brew install imagemagick                                # macOS
  sudo apt install imagemagick fonts-liberation           # Debian, Ubuntu
  sudo dnf install ImageMagick liberation-sans-fonts      # Fedora, RHEL
  sudo pacman -S imagemagick ttf-liberation               # Arch
  ```

## Commands

| Command | Does |
|---|---|
| `make build` | Build the site with Jekyll, then bundle and minify its JavaScript in `_site/` with [esbuild](https://esbuild.github.io/) |
| `make check` | Build, then validate redirect targets and internal links and images |
| `make lint` | Run `shellcheck` over `scripts/*.sh` |
| `make test` | Run the Node tests in `scripts/` and `mail-screen/` |
| `make webmail` | Build `webmail/dist/alps.zip`; run `make build` first, it reads the built design tokens |
| `make mail-screen` | Build `mail-screen/dist/mail-screen.zip` |
| `make check-live` | Query the live host: headers, routes, mail DNS. Not part of CI. `CHECK_CONNECT_TO=<host>` sends its HTTP requests to another origin, such as a CloudFront domain, before DNS points at it |
| `make link-check` | Build, then validate internal and external links; the weekly workflow runs it |
| `make og-card` | Regenerate `site/~kjiwa/assets/og-card.png` |
| `make serve` | Serve `site/_site` at <http://localhost:8000/~kjiwa/> |

[CI](.github/workflows/ci.yml) runs `make lint test check`, `make webmail` and `make mail-screen` on every push to
`main` and every pull request, so run them before you open one. Preview with `make serve`, not
`jekyll serve`: Jekyll's dev server hides every path starting with `~` by design
(`NondisclosureName => [".ht*", "~*"]` in
[`serve.rb`](https://github.com/jekyll/jekyll/blob/main/lib/jekyll/commands/serve.rb)), so
`/~kjiwa/` would always 404.

To screenshot eight pages at phone, tablet, laptop, desktop and wide (1920px) widths in light and
dark under the production CSP, and to check how each page prints, down to the size of a drawing's type, with
[Playwright](https://playwright.dev) and a built site:

```sh
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright/index.mjs \
  node scripts/screenshots.mjs site/_site <out-dir>
```

A post's front matter holds `title`, `description` and, optionally, `repo`: a GitHub `owner/name`
that the post links as its source. A page with a date, so every post, shows a byline under its
title: the author, the month and, in print, the page's address. A post whose figures are drawn by
the site's stylesheet sets `feed.excerpt_only`, so the feed carries its description and not the
unstyled figures. A tool in `_tools/` is a page that does something rather than a write-up; it takes
`title`, `description` and `date`, and the home page lists it under `tools/`.

## Infrastructure

The Terraform is applied by hand; what it creates and why:
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

```sh
scripts/tf.sh plan
scripts/tf.sh apply
```

[`scripts/tf.sh`](scripts/tf.sh) runs `terraform` in `terraform/` with the
`AdministratorAccess-<account>` profile for state-changing subcommands and
`ReadOnlyAccess-<account>` for the rest, which plans without taking the state lock. `AWS_PROFILE` overrides the choice. After
an `apply` it runs [`scripts/ci-vars.sh`](scripts/ci-vars.sh), which publishes the outputs CI
reads as GitHub variables.

A provider bump must keep the `darwin_arm64` hashes in `terraform/.terraform.lock.hcl`. Before
merging one, run this; it reports no changes when they are present, and otherwise adds them for
you to commit:

```sh
terraform -chdir=terraform providers lock -platform=darwin_arm64 -platform=linux_amd64
```

The `terraform` workflow runs two jobs. `pre-commit` runs `terraform fmt`, `validate` with a
read-only lock file and `tflint` on `terraform/`, and `actionlint` on the workflows, with the
Terraform version read from [`.terraform-version`](.terraform-version). `trivy` scans the
configuration; an accepted finding is a `#trivy:ignore:<id>` comment above its resource, with the
reason. Run the first locally with `pre-commit run --all-files`.

[`scripts/lambda-deploy.sh`](scripts/lambda-deploy.sh) `<function> <zip>` uploads a build to a
Lambda function with ambient AWS credentials; CI runs it for the webmail and the spam screen on
every deploy.

## Deploy

A push to `main` deploys through CI; see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#deploying).
Preview a site sync without changing anything:

```sh
SITE_BUCKET=$(scripts/tf.sh output -raw site_bucket) \
DISTRIBUTION_ID=$(scripts/tf.sh output -raw distribution_id) \
AWS_PROFILE=ReadOnlyAccess-<account> \
  scripts/deploy.sh --dry-run
```

The AWS account ID in `terraform.tfvars` is committed on purpose: AWS does not treat it as
secret, and the deploy role's trust policy admits just this repository's `main` branch.

## License

Code (scripts, Terraform, Jekyll layouts, styles, build configuration) is MIT licensed,
Copyright (c) 2026 Kamil Jiwa; see [LICENSE](LICENSE). Written content (posts and pages under
`site/_posts/`, `site/_tools/` and `site/~kjiwa/`) is CC BY 4.0, Copyright (c) 2004-2026 Kamil Jiwa; see
[LICENSE-CONTENT](LICENSE-CONTENT). Third-party assets keep their own licenses: IBM Plex fonts
(OFL, [text](site/~kjiwa/assets/fonts/LICENSE-IBM-Plex.txt)) and the Material Symbols mail glyph
(Apache-2.0).
