// Captures the live dashboard (after kicking off a round) for verification + README asset.
import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.env.URL || "http://localhost:5173";
const OUT = process.env.OUT || "docs/dashboard.png";

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
  defaultViewport: { width: 1400, height: 1400, deviceScaleFactor: 2 },
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForSelector(".card", { timeout: 15000 }).catch(() => console.warn("no .card found"));
if (!process.env.SKIP_RUN) {
  try {
    await page.click(".run");
  } catch {
    console.warn("could not click run");
  }
}
await new Promise((r) => setTimeout(r, process.env.SKIP_RUN ? 4000 : 7000));
await page.screenshot({ path: OUT, fullPage: true });
await browser.close();
console.log("saved", OUT);
