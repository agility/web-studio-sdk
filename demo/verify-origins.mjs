// Headless check of who the SDK talks to, and of how a link field's value reaches the page.
// Needs Playwright: set PLAYWRIGHT_PATH to its index.js if it isn't installed here, and CHROME_PATH to use a local Chrome.
// Serve the repo root twice first, so the demo site and the outside page are on two origins:
//   npx http-server . -p 8080 -c-1
//   npx http-server . -p 8081 -c-1
// Set SDK_BUNDLE to the path of another build of dist/index.js to run the same checks against it.
import { readFileSync } from "node:fs";

const pw = (await import(process.env.PLAYWRIGHT_PATH ?? "playwright")).default;
const { chromium } = pw;

const SITE = "http://127.0.0.1:8080"; // the demo site, and the harness it allows
const OUTSIDE = "http://127.0.0.1:8081"; // a page the demo site has not allowed

const results = [];
const check = (name, cond, extra = "") => {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
};

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}
);
const context = await browser.newContext();
if (process.env.SDK_BUNDLE) {
  const body = readFileSync(process.env.SDK_BUNDLE, "utf8");
  await context.route("**/dist/index.js", (route) =>
    route.fulfill({ body, contentType: "application/javascript" })
  );
  console.log(`(using the SDK build at ${process.env.SDK_BUNDLE})\n`);
}

const childOf = (page) => page.frames().find((f) => f.url().endsWith("/demo/child.html"));

// what the demo site's page looks like right now
const readSite = (page) =>
  childOf(page).evaluate(() => {
    const text = (name) => {
      const el = document.querySelector(`[data-agility-field="${name}"]`);
      if (!el) return null;
      const clone = el.cloneNode(true);
      clone.querySelectorAll(".agility-field-edit").forEach((b) => b.remove());
      return clone.textContent.trim();
    };
    const cta = document.querySelector('[data-agility-field="cta"]');
    const links = [...cta.querySelectorAll("a")];
    const img = document.querySelector('[data-agility-field="image"] img:not(.agility-field-edit img)');
    return {
      title: text("title"),
      bodyHtml: document.querySelector('[data-agility-field="body"]').innerHTML,
      ctaText: text("cta"),
      links: links.map((a) => ({
        attributes: Object.fromEntries([...a.attributes].map((at) => [at.name, at.value])),
        text: a.textContent,
        childElements: a.children.length,
      })),
      // anything in the link field other than links and the SDK's own edit button
      ctaOtherElements: [...cta.querySelectorAll("*")].filter(
        (el) => el.tagName !== "A" && !el.closest(".agility-field-edit")
      ).length,
      ctaHasEditButton: !!cta.querySelector(".agility-field-edit"),
      imgSrc: img?.getAttribute("src"),
      imgAlt: img?.getAttribute("alt"),
      editButtons: document.querySelectorAll(".agility-field-edit").length,
      previewClass: document.body.classList.contains("agility-live-preview"),
      scriptRan: window.__ran ?? null,
    };
  });

// ===== 1. a page that is not Content Manager frames the site =====
{
  const page = await context.newPage();
  await page.goto(`${OUTSIDE}/demo/outside.html`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);

  const before = await readSite(page);
  let received = await page.evaluate(() => window.received.map((m) => m.messageType));
  check("outside page: the SDK sends it nothing (no ready, no guid)", received.length === 0, `received=[${received}]`);

  await page.evaluate(() => {
    window.sendToFrame("ready", { features: { inlineEdit: true } });
    window.sendToFrame("content-change", {
      contentID: 456,
      values: {
        title: "Changed from outside",
        subtitle: "Changed from outside",
        body: "<p>Changed from outside</p>",
        cta: '<a href="#"><img src=x onerror="window.__ran=1"></a>',
        image: { url: "https://cdn.aglty.io/content-manager/images/other.svg", label: "Changed from outside" },
      },
    });
  });
  await page.waitForTimeout(700);

  const after = await readSite(page);
  received = await page.evaluate(() => window.received.map((m) => m.messageType));
  check("outside page: still nothing after it sends ready", received.length === 0, `received=[${received}]`);
  check("outside page: its content-change leaves the text field alone", after.title === before.title, `title="${after.title}"`);
  check("outside page: its content-change leaves the html field alone", after.bodyHtml === before.bodyHtml);
  check("outside page: its content-change leaves the link field alone",
    after.links.length === 1 && after.links[0].attributes.href === "/pricing" && after.ctaOtherElements === 0);
  check("outside page: the site is not decorated for editing", after.editButtons === 0 && !after.previewClass,
    `editButtons=${after.editButtons}`);
  check("outside page: no script from the message ran in the site", after.scriptRan === null, `ran=${after.scriptRan}`);
  await page.close();
}

// ===== 2. the allowed page (the harness, standing in for Content Manager) frames the site =====
{
  const page = await context.newPage();
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.__fromSdk = [];
    window.addEventListener("message", (e) => {
      if (e.data && e.data.source === "agility-preview-center") window.__fromSdk.push(e.data.messageType);
    });
  });
  await page.goto(`${SITE}/demo/parent.html`, { waitUntil: "networkidle" });
  const frame = page.frameLocator("#frame");
  let connected = true;
  await frame.locator("h1.agility-inline-edit").waitFor({ timeout: 8000 }).catch(() => (connected = false));
  check("allowed page: the SDK connects and decorates the site", connected);

  const fromSdk = await page.evaluate(() => window.__fromSdk);
  check("allowed page: receives ready", fromSdk.includes("ready"));
  check("allowed page: receives decorator-map-updated", fromSdk.includes("decorator-map-updated"));

  const push = async (changes) => {
    await page.evaluate((c) => {
      Object.assign(window.demoValues, c);
      window.pushContentChange();
    }, changes);
    await page.waitForTimeout(300);
    return readSite(page);
  };

  let site = await push({
    title: "New title",
    body: "<p>New <em>rich</em> text</p>",
    cta: '<a href="/contact" target="_blank" rel="noopener" title="Contact us" class="x" onclick="window.__ran=1">Contact</a>',
    image: { url: "https://cdn.aglty.io/content-manager/images/other.svg", label: "Other image" },
  });
  check("content-change updates a text field", site.title === "New title", `title="${site.title}"`);
  check("content-change updates an html field", site.bodyHtml.includes("<em>rich</em>"));
  check("content-change updates an image field",
    site.imgSrc === "https://cdn.aglty.io/content-manager/images/other.svg?w=40" && site.imgAlt === "Other image",
    `src="${site.imgSrc}"`);
  {
    // an html field keeps rendering as markup even when its value begins and ends with a link
    const twoLinks = await push({ body: '<a href="/one">One</a> and <a href="/two">Two</a>' });
    check("content-change renders an html field that starts with a link as markup",
      (twoLinks.bodyHtml.match(/<a /g) || []).length === 2 && !twoLinks.bodyHtml.includes("&lt;a"));
    site = await push({ body: "<p>New <em>rich</em> text</p>" });
  }
  {
    const a = site.links[0]?.attributes ?? {};
    check("content-change updates a link field: address, target, rel, title and text",
      site.links.length === 1 && a.href === "/contact" && a.target === "_blank" && a.rel === "noopener" &&
      a.title === "Contact us" && site.links[0].text === "Contact",
      JSON.stringify(site.links[0]));
    check("link field: no other attribute is carried over", Object.keys(a).sort().join() === "href,rel,target,title");
    check("link field: keeps its edit button", site.ctaHasEditButton);
  }

  // ----- a sibling frame on the allowed origin is still not the parent -----
  await page.evaluate(() => {
    const sibling = document.createElement("iframe");
    sibling.srcdoc = `<script>
      parent.frames[0].postMessage({ source: "agility-instance", guid: "demo-guid", messageType: "content-change",
        arg: { contentID: 456, values: { title: "Changed by a sibling frame" } } }, "*")
    <\/script>`;
    document.body.appendChild(sibling);
  });
  await page.waitForTimeout(500);
  site = await readSite(page);
  check("a frame that is not the parent is ignored, even on an allowed origin", site.title === "New title", `title="${site.title}"`);

  // ----- link values that carry more than a link -----
  site = await push({ cta: '<a href="#"><img src=x onerror="window.__ran=1"></a>' });
  await page.waitForTimeout(400);
  site = await readSite(page);
  check("link with an image inside: only a plain link reaches the page",
    site.links.length === 1 && site.links[0].childElements === 0 && site.ctaOtherElements === 0 && site.scriptRan === null,
    `ran=${site.scriptRan}`);

  for (const href of [
    "javascript:window.__ran=2",
    "  JaVaScRiPt:window.__ran=3",
    "java\tscript:window.__ran=4",
    "data:text/html,<script>parent.__ran=5</script>",
    "vbscript:x",
  ]) {
    site = await push({ cta: `<a href="${href.replace(/"/g, "&quot;")}">Click</a>` });
    const hasHref = "href" in (site.links[0]?.attributes ?? { href: 1 });
    // click it too: nothing should happen
    await childOf(page).evaluate(() => document.querySelector('[data-agility-field="cta"] a')?.click());
    await page.waitForTimeout(150);
    site = await readSite(page);
    check(`link to ${JSON.stringify(href.slice(0, 24))}: shown as text with no address`,
      site.links.length === 1 && !hasHref && site.links[0].text === "Click" && site.scriptRan === null,
      `ran=${site.scriptRan}`);
  }

  for (const href of ["https://example.com/a?b=1", "http://example.com/", "mailto:someone@example.com", "tel:+15555550100", "/about", "about#team", "#top"]) {
    site = await push({ cta: `<a href="${href}">Go</a>` });
    check(`link to ${href}: address kept`, site.links[0]?.attributes.href === href, `href="${site.links[0]?.attributes.href}"`);
  }

  site = await push({ cta: '<a href="/a">one</a><img src=x onerror="window.__ran=6"><a href="/b">two</a>' });
  await page.waitForTimeout(400);
  site = await readSite(page);
  check("a value that is more than one link is shown as text",
    site.links.length === 0 && site.ctaOtherElements === 0 && site.ctaText.startsWith("<a href") && site.scriptRan === null,
    `ran=${site.scriptRan}`);

  await page.close();
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
