// Headless verification of the in-page editing loop against the harness.
// Needs Playwright: set PLAYWRIGHT_PATH to its index.js if it isn't installed here, and CHROME_PATH to use a local Chrome.
// Serve the repo root first: npx http-server . -p 8080 -c-1
const pw = (await import(process.env.PLAYWRIGHT_PATH ?? "playwright")).default;
const { chromium } = pw;

const URL = "http://127.0.0.1:8080/demo/parent.html";
const results = [];
const check = (name, cond, extra = "") => {
  results.push({ name, ok: !!cond, extra });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
};

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}
);
const page = await browser.newPage();
page.on("console", (m) => {
  if (m.text().startsWith("Web Studio")) return; // quiet the SDK's own logs
});

await page.goto(URL, { waitUntil: "networkidle" });

const frame = page.frameLocator("#frame");

// wait for the SDK handshake to wire up inline editing
await frame.locator("h1.agility-inline-edit").waitFor({ timeout: 8000 });
const editable = async () =>
  ["true", "plaintext-only"].includes(await frame.locator('h1[data-agility-field="title"]').getAttribute("contenteditable"));
check("SDK connected + plain-text field is contentEditable", await editable());

// HTML field must NOT be inline-editable (stays with sidebar)
const bodyEditable = await frame.locator('[data-agility-field="body"]').getAttribute("contenteditable");
check("HTML field is left to the sidebar (not contentEditable)", bodyEditable === null);

// ---- clicking in and out without typing sends nothing ----
const fieldInputCount = async () => (await page.locator("#log").innerText()).match(/field-input/g)?.length ?? 0;
const before = await fieldInputCount();
await frame.locator('h1[data-agility-field="title"]').click();
await page.locator("#f-subtitle").click();
await page.waitForTimeout(400);
check("clicking a field without typing sends no field-input", (await fieldInputCount()) === before);

// ---- page -> form : edit the title in the page, expect the sidebar box to update ----
const titleEl = frame.locator('h1[data-agility-field="title"]');
await titleEl.click();
// select only the text node (not the injected edit-button child), so typing replaces the text
await titleEl.evaluate((el) => {
  const textNode = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
  const range = document.createRange();
  range.selectNodeContents(textNode);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
});
await page.keyboard.type("Live in-page edit works"); // typing replaces the selection
await page.waitForTimeout(500); // debounce (300ms) + margin

const sidebarTitle = await page.locator("#f-title").inputValue();
check('page -> form: sidebar "title" box reflects the in-page edit',
  sidebarTitle === "Live in-page edit works", `sidebar="${sidebarTitle}"`);

const logText = await page.locator("#log").innerText();
check("field-input message was received by the CMS",
  /field-input\s+title = "Live in-page edit works"/.test(logText));

// blur to commit, then verify the page text itself
await page.locator("#f-subtitle").click();
const pageTitle = (await titleEl.innerText()).trim();
check("page shows the edited text", pageTitle === "Live in-page edit works", `page="${pageTitle}"`);

// ---- form -> page : type in the sidebar subtitle box, expect the page to update ----
const sub = page.locator("#f-subtitle");
await sub.fill("Updated from the sidebar box");
await page.waitForTimeout(400);
const pageSubtitle = (await frame.locator('[data-agility-field="subtitle"]').innerText()).trim();
check("form -> page: page subtitle reflects the sidebar edit",
  pageSubtitle === "Updated from the sidebar box", `page="${pageSubtitle}"`);

// ---- select-all then type: the selection mustn't reach the edit button, or the text is lost ----
for (const [how, select] of [
  ["triple-click", () => titleEl.click({ clickCount: 3 })],
  ["Ctrl+A", async () => { await titleEl.click(); await page.keyboard.press("Control+A"); }],
]) {
  await select();
  await page.keyboard.type(`Replaced by ${how}`);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  const shown = (await titleEl.innerText()).trim();
  check(`select all by ${how}, then type: the text is replaced, not lost`,
    shown === `Replaced by ${how}` && (await page.locator("#f-title").inputValue()) === `Replaced by ${how}`,
    `page="${shown}"`);
}

// ---- Escape cancels: the text goes back to what it was when editing started ----
{
  const original = (await titleEl.innerText()).trim();
  await titleEl.click({ clickCount: 3 });
  await page.keyboard.type("A typo nobody wants");
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const shown = (await titleEl.innerText()).trim();
  check("Escape puts the original text back in the page and the form",
    shown === original && (await page.locator("#f-title").inputValue()) === original, `page="${shown}"`);
}

// ---- opt-in: with the CMS not offering inline edit, nothing becomes editable ----
await page.goto(URL + "?inline=off", { waitUntil: "networkidle" });
await frame.locator("h1.agility-field").waitFor({ timeout: 8000 });
check("inline edit stays off when the CMS doesn't turn it on", !(await editable()));

// ---- turned on after the page was decorated, then off again ----
await page.evaluate(() => window.sendToFrame("ready", { apiKeys: {}, features: { inlineEdit: true } }));
await page.waitForTimeout(400);
check("turned on later, already-decorated fields become editable", await editable());
await page.evaluate(() => window.sendToFrame("ready", { apiKeys: {}, features: { inlineEdit: false } }));
await page.waitForTimeout(400);
check("turned off again, fields stop being editable", !(await editable()));

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
