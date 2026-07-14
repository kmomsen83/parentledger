import puppeteer from "puppeteer";

const url = process.argv[2] || "https://parentledger.org/";
const logs = [];
const errors = [];

const browser = await puppeteer.launch({ headless: true });
const page = await browser.newPage();
page.on("console", (msg) => {
  const text = msg.text();
  logs.push(`[${msg.type()}] ${text}`);
});
page.on("pageerror", (err) => errors.push(`PAGE: ${err.message}`));
page.on("requestfailed", (req) => {
  errors.push(`REQ FAIL: ${req.url()} — ${req.failure()?.errorText}`);
});

await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });
await new Promise((r) => setTimeout(r, 20000));

const bodyText = await page.evaluate(() => document.body.innerText);
const htmlSnippet = await page.evaluate(() => document.body.innerHTML.slice(0, 2000));
const hasStartupFailed = bodyText.includes("Startup failed");
const hasContinuePhone = bodyText.includes("Continue with Phone");
const hasRetry = bodyText.includes("Retry");

console.log("URL:", url);
console.log("Startup failed visible:", hasStartupFailed);
console.log("Continue with Phone visible:", hasContinuePhone);
console.log("Retry visible:", hasRetry);
console.log("Body snippet:", bodyText.slice(0, 800).replace(/\n/g, " | "));
if (!bodyText.trim()) console.log("HTML snippet:", htmlSnippet.slice(0, 500));
console.log("\n--- Console ---");
for (const line of logs.slice(-40)) console.log(line);
console.log("\n--- Errors ---");
for (const line of errors) console.log(line);

await browser.close();
