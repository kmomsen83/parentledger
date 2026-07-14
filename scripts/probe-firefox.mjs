import { firefox } from "playwright";

const url = process.argv[2] || "https://parentledger.org/";
const logs = [];
const errors = [];
const failedReqs = [];

const browser = await firefox.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

page.on("console", (msg) => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on("pageerror", (err) => errors.push(`PAGE: ${err.message}`));
page.on("requestfailed", (req) => {
  failedReqs.push(`${req.url()} — ${req.failure()?.errorText}`);
});

await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
await page.waitForTimeout(60000);

const bodyText = await page.innerText("body").catch(() => "");
const hasStartupFailed = bodyText.includes("Startup failed");
const hasRetry = bodyText.includes("Retry");
const hasPhone = bodyText.includes("Continue with Phone") || bodyText.includes("ParentLedger");

console.log("Browser: Firefox (Playwright)");
console.log("URL:", url);
console.log("Startup failed:", hasStartupFailed);
console.log("Retry visible:", hasRetry);
console.log("App UI hint:", hasPhone);
console.log("Body:", bodyText.slice(0, 600).replace(/\n/g, " | "));

console.log("\n--- Failed requests (firebase/gstatic) ---");
for (const line of failedReqs.filter((u) => /firebase|gstatic/i.test(u))) {
  console.log(line);
}

console.log("\n--- All console (last 50) ---");
for (const line of logs.slice(-50)) console.log(line);

console.log("\n--- Errors ---");
for (const line of errors) console.log(line);

await browser.close();
