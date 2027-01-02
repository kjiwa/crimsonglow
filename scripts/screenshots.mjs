// Screenshots every key page at six viewports in light and dark,
// enforcing the production CSP so script/style regressions surface as console errors,
// and asserts overflow, touch target size, empty landmarks, the contents tab stop,
// focusable scroll regions, unbroken table values, even rows of fields, the theme-color meta, Enter in the resaw form
// and the byline of a dated page. A print pass in both orientations then asserts that each page drops its navigation, prints its address,
// keeps a figure with its caption, clips nothing and prints no drawing's type too small to read.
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
  uncle: "/~kjiwa/2026/12/five-kinds-of-uncle.html",
  resaw: "/~kjiwa/tools/resaw.html",
  notfound: "/~kjiwa/404.html",
};
const VIEWPORTS = {
  small: { width: 320, height: 568, touch: true },
  phone: { width: 393, height: 852, touch: true },
  tablet: { width: 768, height: 1024, touch: true },
  laptop: { width: 1280, height: 640 },
  desktop: { width: 1440, height: 900 },
  wide: { width: 1920, height: 1080 },
};
const SCHEMES = ["light", "dark"];
// A4 paper less half-inch margins, in CSS pixels: narrower than Letter, so what fits here fits both.
const PAPER = { width: 697, height: 1026 };
const SHEETS = { portrait: PAPER, landscape: { width: PAPER.height, height: PAPER.width } };
const UNDATED = ["home", "notfound"];
const MIN_TARGET = 44;
// The smallest type a drawing may print, in CSS pixels: 5.6 points.
const MIN_PRINT_TYPE = 7.5;
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".xml": "application/xml", ".txt": "text/plain",
};

const csp = readFileSync(new URL("../terraform/cloudfront.tf", import.meta.url), "utf8")
  .match(/content_security_policy\s*=\s*"([^"]+)"/)[1];

const config = readFileSync(new URL("../site/_config.yml", import.meta.url), "utf8");
const author = config.match(/^author:\n\s+name: (.+)$/m)[1];
const host = config.match(/^url: "https:\/\/(.+)"$/m)[1];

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

// Every control a finger must hit, on a touch device, is at least MIN_TARGET wide and tall, the skip link
// above the page included. A link inline in running prose is exempt, but a heading anchor is not.
function targetProblems(minimum) {
  const found = [];
  for (const details of document.querySelectorAll("details")) details.open = true;
  const selector = "a[href], button, input:not([type=hidden]), select, textarea, summary";
  for (const el of document.querySelectorAll(selector)) {
    const style = getComputedStyle(el);
    const inProse = el.tagName === "A" && style.display === "inline" && !el.matches(".heading-anchor");
    if (inProse || style.visibility === "hidden") continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue;
    if (box.width < minimum || box.height < minimum) {
      found.push(`${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 20)}" is ${box.width.toFixed(1)}x${box.height.toFixed(1)}px`);
    }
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

function contentsTabStopProblems() {
  const rail = document.querySelector(".toc-rail");
  const summary = document.querySelector(".toc summary");
  if (!rail || !summary || getComputedStyle(rail).position === "static") return [];
  return summary.tabIndex < 0 ? [] : ["contents summary is in the tab order where the layout pins the list open"];
}

// A region that scrolls on either axis takes focus, unless its links already carry focus into it.
function scrollRegionProblems() {
  const scrolls = (el, axis, size, client) =>
    ["auto", "scroll"].includes(getComputedStyle(el)[axis]) && el[size] > el[client];
  return [...document.querySelectorAll("body *")]
    .filter(
      (el) =>
        scrolls(el, "overflowX", "scrollWidth", "clientWidth") ||
        scrolls(el, "overflowY", "scrollHeight", "clientHeight")
    )
    .filter((el) => el.tabIndex < 0 && !el.querySelector("a[href]"))
    .map((el) => `scrolling ${el.tagName.toLowerCase()}.${el.className} is not keyboard focusable`);
}

// A number split across lines reads as two, so each body cell keeps its value on one line.
function brokenValueProblems() {
  return [...document.querySelectorAll("tbody :is(th, td):not([colspan])")]
    .filter((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
    })
    .map((cell) => `table value "${cell.textContent.trim()}" is split across lines`);
}

function unevenFieldProblems() {
  const rows = new Map();
  for (const field of document.querySelectorAll(".fields > .field")) {
    const top = Math.round(field.getBoundingClientRect().top);
    rows.set(top, (rows.get(top) ?? 0) + 1);
  }
  const counts = [...rows.values()];
  return new Set(counts).size > 1 ? [`fields wrap unevenly into rows of ${counts.join(", ")}`] : [];
}

function themeColorProblems() {
  const meta = [...document.querySelectorAll("meta[name=theme-color]")].find((m) => matchMedia(m.media).matches);
  const [r, g, b] = getComputedStyle(document.querySelector("body > header")).backgroundColor.match(/\d+/g);
  const header = "#" + [r, g, b].map((c) => Number(c).toString(16).padStart(2, "0")).join("");
  return meta?.content === header ? [] : [`theme-color is ${meta?.content}, header background is ${header}`];
}

// Enter in a field must not submit the form: form-action 'none' would block the navigation
// and log a CSP violation, so count the submit event itself.
async function resawEnterProblems(page) {
  await page.evaluate(() => {
    window.submits = 0;
    addEventListener("submit", () => (window.submits += 1), true);
  });
  for (const input of await page.locator("#resaw input").all()) await input.press("Enter");
  await page.waitForTimeout(250);
  const submits = await page.evaluate(() => window.submits);
  return submits ? [`Enter in a resaw field submitted the form ${submits} time(s)`] : [];
}

function bylineProblems(author) {
  const byline = document.querySelector("article .byline");
  return byline?.innerText.includes(author) ? [] : [`no byline naming ${author}`];
}

// What the print rules in main.scss are there for.
function printProblems(address) {
  const found = [];
  const navigation = "body > header, .rail, .toc-rail, .site-footer, .heading-anchor, .copy-button, .skip-link";
  for (const el of document.querySelectorAll(navigation)) {
    if (el.getClientRects().length) found.push(`${el.tagName.toLowerCase()}.${el.className} prints`);
  }
  const display = getComputedStyle(document.querySelector("article")).display;
  if (display !== "block") found.push(`article prints as ${display}, which Firefox breaks only between rows`);
  if (address && !document.querySelector("article .byline")?.innerText.includes(address)) {
    found.push(`the byline does not print ${address}`);
  }
  const loose = [...document.querySelectorAll(".content :is(svg, .kin-figure) + .caption")].filter(
    (caption) => !caption.closest("figure")
  );
  if (loose.length) found.push(`${loose.length} caption(s) under a drawing outside a figure`);
  const unprinted = [...document.querySelectorAll(".content .kin-chart")].filter(
    (chart) => [...chart.querySelectorAll("svg.kin")].filter((svg) => svg.getClientRects().length).length !== 1
  );
  if (unprinted.length) found.push(`${unprinted.length} chart(s) do not print exactly one drawing`);
  const whole = ".content :is(figure:not(.highlight), .derivation, tr, h2, h3, h4, h5)";
  const breakable = [...document.querySelectorAll(whole)].filter((el) => getComputedStyle(el).breakInside !== "avoid");
  if (breakable.length) found.push(`${breakable.length} figure(s), derivation(s), row(s) or heading(s) may break inside`);
  const unbreakable = [...document.querySelectorAll(".content figure.highlight")].filter(
    (el) => getComputedStyle(el).breakInside === "avoid"
  );
  if (unbreakable.length) found.push(`${unbreakable.length} code listing(s) cannot break, so each leaves its page`);
  for (const el of document.querySelectorAll(".content :is(pre, .derivation), .table-scroll")) {
    if (el.scrollWidth > el.clientWidth) found.push(`${el.tagName.toLowerCase()}.${el.className} is clipped`);
  }
  return found;
}

// A drawing shrinks to fit the paper, taking its words with it. Its scale is read off the screen transform, so a
// turned drawing measures as an upright one does.
function smallTypeProblems(minimum) {
  const found = [];
  for (const svg of document.querySelectorAll("svg.kin")) {
    if (!svg.getClientRects().length) continue;
    const sizes = [...svg.querySelectorAll("text")].map((text) => {
      const { a, b } = text.getScreenCTM();
      return parseFloat(getComputedStyle(text).fontSize) * Math.hypot(a, b);
    });
    const smallest = Math.min(...sizes);
    if (smallest < minimum) found.push(`"${svg.ariaLabel.split(".")[0]}" prints type at ${smallest.toFixed(1)}px`);
  }
  return found;
}

function report(label, messages) {
  problems += 1;
  console.error(`${label}:`, messages);
}

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch();

// A page of the site in a context of its own, with its console errors collected into messages.
async function openPage(name, path, options) {
  const context = await browser.newContext(options);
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
  return { context, page, messages };
}
mkdirSync(outDir, { recursive: true });

let problems = 0;
for (const [name, path] of Object.entries(PAGES)) {
  if (!resolveFile(path)) {
    report(name, [`${path} is missing from the build`]);
    continue;
  }
  const dated = !UNDATED.includes(name);
  for (const [vpName, viewport] of Object.entries(VIEWPORTS)) {
    for (const scheme of SCHEMES) {
      const { touch, ...size } = viewport;
      const { context, page, messages } = await openPage(name, path, {
        viewport: size,
        colorScheme: scheme,
        ...(touch && { hasTouch: true, isMobile: true }),
      });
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
      if (overflow > 0) messages.push(`page overflows by ${overflow}px`);
      messages.push(...(await page.evaluate(emptyLandmarkProblems)));
      messages.push(...(await page.evaluate(contentsTabStopProblems)));
      messages.push(...(await page.evaluate(scrollRegionProblems)));
      if (name === "resaw") {
        messages.push(...(await page.evaluate(brokenValueProblems)));
        messages.push(...(await page.evaluate(unevenFieldProblems)));
      }
      messages.push(...(await page.evaluate(themeColorProblems)));
      if (dated) messages.push(...(await page.evaluate(bylineProblems, author)));
      await page.screenshot({ path: join(outDir, `${name}-${vpName}-${scheme}.png`), fullPage: true });
      // These two change the page, so they follow the screenshot.
      if (touch) messages.push(...(await page.evaluate(targetProblems, MIN_TARGET)));
      if (name === "resaw") messages.push(...(await resawEnterProblems(page)));
      if (messages.length) report(`${name} ${vpName} ${scheme}`, messages);
      await context.close();
    }
  }
  for (const [orientation, viewport] of Object.entries(SHEETS)) {
    const { context, page, messages } = await openPage(name, path, { viewport });
    await page.emulateMedia({ media: "print" });
    messages.push(...(await page.evaluate(printProblems, dated ? host + path : null)));
    messages.push(...(await page.evaluate(smallTypeProblems, MIN_PRINT_TYPE)));
    if (messages.length) report(`${name} print ${orientation}`, messages);
    await context.close();
  }
}
await browser.close();
console.log(problems ? `${problems} page(s) with problems` : "no problems");
process.exit(problems ? 1 : 0);
