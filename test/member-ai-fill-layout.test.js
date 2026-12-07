"use strict";

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planHousehold } = require("../public/member-tools");
const { SAMPLE_CHECKIN_PASTE } = require("./fixtures/ai-fill-sample");

const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/local/bin/google-chrome"]
  .find(candidate => candidate && fs.existsSync(candidate));

function pack(input, createdAt) {
  const plan = planHousehold(input);
  return { createdAt, answers: plan.inputs, plan };
}

const started = pack({
  householdType: "just_me",
  income: [{ label: "Paycheck", who: "me", amount: 2000, frequency: "monthly" }],
  billsMonthly: 800
}, "2026-06-01T00:00:00.000Z");

test("the Fill with AI review starts below its header", { timeout: 120000 }, async (t) => {
  assert.ok(chrome, "Chrome is required for the Fill with AI layout test.");
  const puppeteer = require("puppeteer-core");
  const server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      HOST: "127.0.0.1",
      PORT: "3492",
      DEV_MEMBER_FIXTURE: "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => server.kill());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The layout server did not start.")), 15000);
    const probe = setInterval(() => {
      const request = http.get("http://127.0.0.1:3492/surplus-member.html", response => {
        response.resume();
        clearInterval(probe);
        clearTimeout(timer);
        resolve();
      });
      request.on("error", () => {});
    }, 200);
  });

  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: "new",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on("request", request => {
    const url = request.url();
    if (url.includes("/api/member/snapshot") && request.method() === "GET") {
      return request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, started, snapshot: started })
      });
    }
    if (url.includes("/api/member/checkins") && request.method() === "GET") {
      return request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, checkins: [] }) });
    }
    return request.continue();
  });

  for (const [width, height] of [[375, 667], [390, 844], [430, 932]]) {
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(`http://127.0.0.1:3492/surplus-member.html?ai=${width}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.body.innerText.includes("Good evening"), { timeout: 8000 });
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--safe-top", "59px");
      document.documentElement.style.setProperty("--safe-bottom", "84px");
      navigateTo("progress");
    });
    await page.waitForSelector("[data-ai-fill='checkin']", { timeout: 8000 });
    await page.evaluate(() => document.querySelector("[data-ai-fill='checkin']").click());
    await page.waitForSelector("#aiFillSheet:not([hidden])");
    await page.$eval("[data-ai-paste]", (node, value) => { node.value = value; }, SAMPLE_CHECKIN_PASTE);
    await page.evaluate(() => document.querySelector("[data-ai-read]").click());
    await page.waitForSelector("[data-ai-view=review]:not([hidden])");
    const box = await page.evaluate(() => {
      const body = document.querySelector("[data-ai-body]");
      body.scrollTop = 0;
      const head = document.querySelector("[data-ai-head]").getBoundingClientRect();
      const row = document.querySelector(".ai-fill-label").getBoundingClientRect();
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      return { rowTop: row.top, headBottom: head.bottom, barBottom: bar.bottom, text: document.querySelector(".ai-fill-label").textContent };
    });
    assert.ok(box.rowTop >= box.headBottom - 1, `${width}x${height} review "${box.text}" is under the sheet header (${box.rowTop} < ${box.headBottom}).`);
    assert.ok(box.rowTop >= box.barBottom - 1, `${width}x${height} review is under the page top bar (${box.rowTop} < ${box.barBottom}).`);
    await page.evaluate(() => document.querySelector("[data-ai-close]").click());
  }
});
