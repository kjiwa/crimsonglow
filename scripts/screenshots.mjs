// Screenshots every key page at five viewports in light and dark,
// enforcing the production CSP so script/style regressions surface as console errors,
// and asserts overflow, touch target size, empty landmarks, the contents tab stop,
// focusable scroll regions, the theme-color meta and Enter in the resaw form.
//
// usage: PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
//        node scripts/screenshots.mjs <built-site-dir> <out-dir>
import { mkdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const [siteDir, outDir] = process.argv.slice(2);
if (!siteDir || !outDir) {
  console.error("usage: screenshots.mjs <built-site-dir> <out-dir>");
  process.exit(2);
}

const PAGES = {
  home: "/~kjiwa/",
  dos: "/~kjiwa/2010/09/dos-boot-sector.html",
  james: "/~kjiwa/2016/06/exploiting-apache-james-2.3.2.html",
  kde: "/~kjiwa/2004/09/introduction-to-kde-programming.html",
  slides: "/~kjiwa/2016/11/software-job-search.html",
  resaw: "/~kjiwa/tools/resaw.html",
  notfound: "/~kjiwa/404.html",
};
const VIEWPORTS = {
  phone: { width: 393, height: 852, touch: true },
  tablet: { width: 768, height: 1024 },
  laptop: { width: 1280, height: 640 },
  desktop: { width: 1440, height: 900 },
  wide: { width: 1920, height: 1080 },
};
const SCHEMES = ["light", "dark"];
const MIN_TARGET = 44;
const WIDE_REM = 80;
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".xml": "application/xml", ".txt": "text/plain",
};

const csp = readFileSync(new URL("../terraform/cloudfront.tf", import.meta.url), "utf8")
  .match(/content_security_policy\s*=\s*"([^"]+)"/)[1];

function resolveFile(urlPath) {
  const clean = normalize(decodeURIComponent(urlPath.split("?")[0])).replace(/^(\.\.[/\\])+/, "");
  let file = join(siteDir, clean);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  return existsSync(file) ? file : null;
}

const base = "https://crimsonglow.test";

// The embedded Google Slides frame cannot load under request interception and sets its own
// frame-ancestors policy; neither says anything about this site.
const GOOGLE_FRAME = /ERR_UNKNOWN_URL_SCHEME|docs\.google\.com/;

// Serves siteDir through request interception, so no local port is needed.
async function serveSite(context) {
  await context.route(`${base}/**`, (route) => {
    const file = resolveFile(new URL(route.request().url()).pathname);
    const target = file ?? join(siteDir, "~kjiwa/404.html");
    route.fulfill({
      status: file ? 200 : 404,
      body: readFileSync(target),
      headers: {
        "content-type": MIME[extname(target)] ?? "application/octet-stream",
        "content-security-policy": csp,
      },
    });
  });
}

// The highlighted contents entry must match the scroll position, not the order in which
// the observer happened to report headings, and the list must fit without its own scroll.
async function contentsProblems(page) {
  return page.evaluate(async () => {
    const rail = document.querySelector(".toc-rail");
    const links = [...document.querySelectorAll(".toc a")];
    if (!rail || !links.length || getComputedStyle(rail).position === "static") return [];
    const expected = () => {
      const passed = links
        .map((a) => document.getElementById(a.hash.slice(1)))
        .filter((h) => h.getBoundingClientRect().top <= innerHeight * 0.25);
      return passed.length ? passed[passed.length - 1].id : "";
    };
    const actual = () =>
      document.querySelector('.toc a[aria-current="location"]')?.hash.slice(1) ?? "";
    const settle = () => new Promise((r) => setTimeout(r, 250));
    const problems = [];
    await settle();
    if (actual() !== expected()) problems.push(`on load: highlighted "${actual()}", expected "${expected()}"`);
    const target = document.getElementById(links[Math.floor(links.length / 2)].hash.slice(1));
    scrollTo({ top: target.getBoundingClientRect().top + scrollY - 10, behavior: "instant" });
    await settle();
    if (actual() !== expected()) problems.push(`mid-page: highlighted "${actual()}", expected "${expected()}"`);
    scrollTo({ top: 0, behavior: "instant" });
    if (rail.scrollHeight > rail.clientHeight) problems.push("contents list needs its own scroll");
    return problems;
  });
}

// Every control a finger must hit, on a touch device, is at least MIN_TARGET tall. A link inline
// in running prose is exempt, but a heading anchor is not.
function targetProblems(minimum) {
  const found = [];
  const selector = "a[href], button, input:not([type=hidden]), select, textarea, summary";
  for (const el of document.querySelectorAll(selector)) {
    const style = getComputedStyle(el);
    const inProse = el.tagName === "A" && style.display === "inline" && !el.matches(".heading-anchor");
    if (inProse || style.visibility === "hidden") continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1 || box.bottom <= 0) continue;
    if (box.height < minimum) found.push(`${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 20)}" is ${Math.round(box.height)}px tall`);
  }
  return found;
}

function emptyLandmarkProblems() {
  const found = [];
  for (const el of document.querySelectorAll("header, nav, main, aside, footer, [role=region]")) {
    if (!el.getClientRects().length) continue;
    const media = [...el.querySelectorAll("img, svg, input")].some((m) => m.getClientRects().length);
    if (!media && el.innerText.trim() === "") found.push(`empty landmark ${el.tagName.toLowerCase()}.${el.className}`);
  }
  return found;
}

function contentsTabStopProblems(wideRem) {
  const summary = document.querySelector(".toc summary");
  if (!summary || !matchMedia(`(min-width: ${wideRem}rem)`).matches) return [];
  return summary.tabIndex < 0 ? [] : ["contents summary is in the tab order at a width that pins the list open"];
}

function scrollRegionProblems() {
  return [...document.querySelectorAll("body *")]
    .filter((el) => ["auto", "scroll"].includes(getComputedStyle(el).overflowX))
    .filter((el) => el.scrollWidth > el.clientWidth && el.tabIndex < 0)
    .map((el) => `scrolling ${el.tagName.toLowerCase()}.${el.className} is not keyboard focusable`);
}

function themeColorProblems() {
  const meta = [...document.querySelectorAll("meta[name=theme-color]")].find((m) => matchMedia(m.media).matches);
  const [r, g, b] = getComputedStyle(document.querySelector("body > header")).backgroundColor.match(/\d+/g);
  const header = "#" + [r, g, b].map((c) => Number(c).toString(16).padStart(2, "0")).join("");
  return meta?.content === header ? [] : [`theme-color is ${meta?.content}, header background is ${header}`];
}

// Enter in a field must not submit the form: that is a CSP violation and a navigation.
async function resawEnterProblems(page) {
  const before = page.url();
  await page.focus("#stock");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  return page.url() === before ? [] : [`Enter in a resaw field navigated to ${page.url()}`];
}

function report(label, overflow, messages) {
  problems += 1;
  console.error(`${label}: overflow=${overflow}px`, messages);
}

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();
mkdirSync(outDir, { recursive: true });

let problems = 0;
for (const [name, path] of Object.entries(PAGES)) {
  if (!resolveFile(path)) {
    report(name, 0, [`${path} is missing from the build`]);
    continue;
  }
  for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
    for (const scheme of SCHEMES) {
      const { touch, ...size } = viewport;
      const context = await browser.newContext({
        viewport: size,
        colorScheme: scheme,
        ...(touch && { hasTouch: true, isMobile: true }),
      });
      await serveSite(context);
      const page = await context.newPage();
      const messages = [];
      page.on(
        "console",
        (m) => m.type() === "error" && !(name === "slides" && GOOGLE_FRAME.test(m.text())) && messages.push(m.text())
      );
      page.on("pageerror", (e) => messages.push(String(e)));
      await page.goto(base + path, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      messages.push(...(await contentsProblems(page)));
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += innerHeight) {
          scrollTo({ top: y, behavior: "instant" });
          await new Promise((r) => setTimeout(r, 60));
        }
        scrollTo({ top: 0, behavior: "instant" });
        await Promise.race([
          Promise.all([...document.images].map((i) => i.decode().catch(() => {}))),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      const misaligned = await page.evaluate(() => {
        const lines = new Map();
        for (const el of document.querySelectorAll(".path li > *")) {
          const r = el.getBoundingClientRect();
          const key = Math.round(el.closest("li").getBoundingClientRect().top);
          const centers = lines.get(key) ?? [];
          centers.push(r.top + r.height / 2);
          lines.set(key, centers);
        }
        return [...lines.values()].filter((c) => Math.max(...c) - Math.min(...c) > 1).length;
      });
      if (misaligned) messages.push(`breadcrumb misaligned on ${misaligned} line(s)`);
      const pastEdge = await page.evaluate(() => {
        const prose = document.querySelector(".content > p");
        if (!prose) return 0;
        const edge = prose.getBoundingClientRect().right;
        return [...document.querySelectorAll("article > *, .content > *")].filter(
          (el) => el.getBoundingClientRect().right > edge + 1
        ).length;
      });
      if (pastEdge) messages.push(`${pastEdge} block(s) end past the text column`);
      if (touch) messages.push(...(await page.evaluate(targetProblems, MIN_TARGET)));
      messages.push(...(await page.evaluate(emptyLandmarkProblems)));
      messages.push(...(await page.evaluate(contentsTabStopProblems, WIDE_REM)));
      messages.push(...(await page.evaluate(scrollRegionProblems)));
      messages.push(...(await page.evaluate(themeColorProblems)));
      if (name === "resaw") messages.push(...(await resawEnterProblems(page)));
      await page.screenshot({ path: join(outDir, `${name}-${vpName}-${scheme}.png`), fullPage: true });
      if (messages.length || overflow > 0) {
        report(`${name} ${vpName} ${scheme}`, overflow, messages);
      }
      await context.close();
    }
  }
}
await browser.close();
console.log(problems ? `${problems} page(s) with problems` : "no console errors or horizontal overflow");
process.exit(problems ? 1 : 0);
