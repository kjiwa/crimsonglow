import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { themeCss } from "./webmail-theme.mjs";

const TOKENS =
  '@font-face{font-family:"Plex";src:url("/a/plex.woff2")}' +
  ":root{--color-canvas: #fff;--color-surface: #eee;--color-code-bg: #ddd;--color-text-primary: #111;" +
  "--color-text-muted: #555;--color-link: #007;--color-link-hover: #00f;--color-header-bg: #008;" +
  '--font-sans: "Plex", sans-serif}' +
  "@media(prefers-color-scheme: dark){:root{--color-canvas: #000;--color-link: #8af}}";

test("pairs the light and dark tokens, and dark falls back to light", () => {
  const css = themeCss(TOKENS);
  assert.match(css, /--bg: light-dark\(#fff, #000\);/);
  assert.match(css, /--surface: light-dark\(#eee, #eee\);/);
  assert.match(css, /--theme-color: light-dark\(#008, #008\);/);
  assert.match(css, /--font-body: "Plex", sans-serif;/);
});

test("derives the borders and the dark accent fill", () => {
  const css = themeCss(TOKENS);
  assert.match(css, /--border: light-dark\(color-mix\(in srgb, #555 64%, #fff\), color-mix\(in srgb, #555 56%, #000\)\);/);
  assert.match(css, /--alps-accent-fill: light-dark\(var\(--accent-color\), color-mix\(in srgb, #8af 65%, #008\)\);/);
});

test("keeps the font faces for the build to serve", () => {
  assert.ok(themeCss(TOKENS).startsWith('@font-face{font-family:"Plex";src:url("/a/plex.woff2")}\n'));
});

test("fails on a missing token or font face", () => {
  assert.throws(() => themeCss(TOKENS.replace("--color-link-hover: #00f;", "")), /--color-link-hover is missing/);
  assert.throws(() => themeCss(TOKENS.replace(/@font-face\{[^}]*\}/, "")), /no @font-face/);
});

test("prints the theme when run through a symlinked path", () => {
  const dir = mkdtempSync(join(tmpdir(), "webmail-theme-"));
  try {
    symlinkSync(fileURLToPath(new URL(".", import.meta.url)), join(dir, "scripts"));
    writeFileSync(join(dir, "tokens.css"), TOKENS);
    const args = [join(dir, "scripts/webmail-theme.mjs"), join(dir, "tokens.css")];
    assert.equal(execFileSync("node", args, { encoding: "utf8" }), themeCss(TOKENS));
  } finally {
    rmSync(dir, { recursive: true });
  }
});
