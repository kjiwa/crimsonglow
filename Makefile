JEKYLL_ENV ?= production
SITE = site
ASSETS = $(SITE)/_site/~kjiwa/assets
SCREEN_DIST = mail-screen/dist

build:
	cd $(SITE) && JEKYLL_ENV=$(JEKYLL_ENV) bundle exec jekyll build
	npx --no-install esbuild $(ASSETS)/site.js $(ASSETS)/legacy-redirect.js $(ASSETS)/resaw-form.js \
	  --bundle --minify --allow-overwrite --outdir=$(ASSETS) --log-level=warning
	rm $(ASSETS)/resaw.js

PROOFER_FLAGS = --no-enforce-https \
  --swap-urls '^https\://crimsonglow\.ca:' \
  --ignore-urls '/^\/$$/'

# --enforce-https is off: it's a scheme check on link text, not a network
# request, so it fires even under --disable-external. Several posts predate
# HTTPS being universal and link to http:// resources as written; that's a
# content call, not a build break. External reachability (including scheme
# redirects) is covered separately by the weekly link-check workflow.
check: build
	scripts/check-redirects.sh
	cd $(SITE) && bundle exec htmlproofer ./_site --disable-external $(PROOFER_FLAGS)

check-live:
	scripts/check-headers.sh
	scripts/check-routes.sh
	scripts/check-mail.sh

# Companion to check: same flags, but external links are live-checked instead
# of skipped, and 429 (rate-limited) / 999 (LinkedIn's anti-bot response, not
# real rot) are ignored rather than failed. Used by the weekly link-check
# workflow; kept separate from check because it hits 2004-era posts' external
# links, which fail intermittently for reasons unrelated to this repo and must
# never block a build.
link-check: build
	cd $(SITE) && bundle exec htmlproofer ./_site $(PROOFER_FLAGS) --ignore-status-codes "429,999"

lint:
	shellcheck -x -P SCRIPTDIR scripts/*.sh

test:
	node --test scripts/*.test.mjs mail-screen/*.test.mjs

webmail:
	scripts/webmail-build.sh

mail-screen:
	rm -rf $(SCREEN_DIST)
	npx --no-install esbuild mail-screen/index.mjs --bundle --platform=node --target=node24 \
	  --format=cjs --outfile=$(SCREEN_DIST)/index.js --log-level=warning
	cd $(SCREEN_DIST) && zip -q -X mail-screen.zip index.js

serve: build
	python3 -m http.server -d $(SITE)/_site 8000

og-card:
	scripts/og-card.sh

.PHONY: build check check-live link-check lint test serve og-card webmail mail-screen
