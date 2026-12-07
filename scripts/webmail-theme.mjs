// Prints the theme.css the shared Alps build reads, from the site's built design tokens.
// Usage: node webmail-theme.mjs <site-tokens.css>
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const declarations = (block) =>
  Object.fromEntries(
    block
      .split(";")
      .map((d) => d.split(/:(.*)/s))
      .filter(([name]) => name.trim().startsWith("--"))
      .map(([name, value]) => [name.trim().slice(2), value.trim()]),
  );

const block = (css, pattern) => {
  const found = css.match(pattern);
  if (!found) throw new Error(`site tokens: no match for ${pattern}`);
  return declarations(found[1]);
};

const mix = (a, pct, b) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
const pair = (light, dark) => `light-dark(${light}, ${dark})`;

export const themeCss = (css) => {
  const light = block(css, /:root\s*\{([^}]*)\}/);
  const dark = { ...light, ...block(css, /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/) };
  const token = (theme, name) => {
    if (!theme[name]) throw new Error(`site tokens: --${name} is missing`);
    return theme[name];
  };
  const both = (name) => pair(token(light, name), token(dark, name));
  const faces = css.match(/@font-face\s*\{[^}]*\}/g);
  if (!faces) throw new Error("site tokens: no @font-face rules");

  // Alps draws input borders with this, and they need 3:1 against the canvas.
  const border = (theme, pct) => mix(token(theme, "color-text-muted"), pct, token(theme, "color-canvas"));
  // Alps puts white text on the accent fill. The dark link colour is too light for that, so
  // the dark fill blends it toward the header blue until white on it clears 4.5:1.
  const darkFill = (pct) => mix(token(dark, "color-link"), pct, token(dark, "color-header-bg"));

  const properties = {
    bg: both("color-canvas"),
    surface: both("color-surface"),
    text: both("color-text-primary"),
    muted: both("color-text-muted"),
    border: pair(border(light, 64), border(dark, 56)),
    accent: both("color-link"),
    "alps-bg-tertiary": both("color-code-bg"),
    "alps-accent-hover": both("color-link-hover"),
    "alps-accent-fill": pair("var(--accent-color)", darkFill(65)),
    "alps-accent-fill-hover": pair("var(--accent-hover)", darkFill(55)),
    "theme-color": both("color-header-bg"),
    "font-body": token(light, "font-sans"),
    "font-display": token(light, "font-sans"),
  };
  const root = Object.entries(properties).map(([name, value]) => `  --${name}: ${value};`);
  return [...faces, ":root {", ...root, "}", ""].join("\n");
};

// import.meta.url is the real path; argv[1] keeps any symlink.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tokensPath] = process.argv.slice(2);
  if (!tokensPath) {
    console.error("usage: webmail-theme.mjs <site-tokens.css>");
    process.exit(2);
  }
  process.stdout.write(themeCss(readFileSync(tokensPath, "utf8")));
}
