"use strict";

const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planHousehold } = require("../public/member-tools");

const chrome = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/local/bin/google-chrome"]
  .find(candidate => candidate && fs.existsSync(candidate));
const puppeteerPath = path.join(__dirname, "..", "node_modules", "puppeteer-core");

function pack(input, createdAt) {
  const plan = planHousehold(input);
  return { createdAt, answers: plan.inputs, plan };
}

const household = {
  householdType: "with_partner",
  moneySplit: "share_everything",
  income: [
    { label: "Paycheck", who: "me", amount: 2950, frequency: "monthly" },
    { label: "Partner paycheck", who: "partner", amount: 2000, frequency: "monthly" }
  ],
  billsMonthly: 1800,
  debts: [
    { name: "Visa", who: "me", type: "card", balance: 4200, minimum: 110, interestRate: 24.9 },
    { name: "Car loan", who: "shared", type: "auto", balance: 7200, minimum: 290, interestRate: 6.9 }
  ],
  cashSavings: { me: 400, shared: 180 }
};
const started = pack(household, "2026-06-01T00:00:00.000Z");
const latest = pack(household, "2026-11-20T00:00:00.000Z");
const checkins = [
  { month: "2026-09-01", debtTotal: 19600, savingsTotal: 430, sideIncome: 0 },
  { month: "2026-10-01", debtTotal: 19050, savingsTotal: 600, sideIncome: 200 },
  { month: "2026-11-01", debtTotal: 18500, savingsTotal: 780, sideIncome: 540 }
];

function listen(server) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The layout server did not start.")), 15000);
    server.stdout.on("data", () => {});
    server.stderr.on("data", chunk => {
      const text = String(chunk);
      if (/listening|started|347|EADDRINUSE/i.test(text)) resolve();
    });
    const probe = setInterval(() => {
      const request = http.get("http://127.0.0.1:3491/surplus-member.html", response => {
        response.resume();
        if (response.statusCode && response.statusCode < 500) {
          clearInterval(probe);
          clearTimeout(timer);
          resolve();
        }
      });
      request.on("error", () => {});
    }, 200);
    server.on("exit", code => {
      clearInterval(probe);
      clearTimeout(timer);
      reject(new Error(`Layout server exited (${code}).`));
    });
  });
}

test("member pages clear the measured top bar and tab bar", { timeout: 180000 }, async (t) => {
  assert.ok(chrome, "Chrome is required for the member layout test.");
  assert.ok(fs.existsSync(puppeteerPath), "puppeteer-core is required for the member layout test.");
  const puppeteer = require("puppeteer-core");
  const server = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      HOST: "127.0.0.1",
      PORT: "3491",
      DEV_MEMBER_FIXTURE: "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => server.kill());
  await listen(server);

  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: "new",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    const apply = () => {
      document.documentElement.style.setProperty("--safe-top", "59px");
      document.documentElement.style.setProperty("--safe-bottom", "84px");
    };
    apply();
    document.addEventListener("DOMContentLoaded", apply);
  });
  await page.setRequestInterception(true);
  page.on("request", request => {
    const url = request.url();
    if (url.includes("/api/member/snapshot") && request.method() === "GET") {
      return request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, started, snapshot: latest })
      });
    }
    if (url.includes("/api/member/checkins") && request.method() === "GET") {
      return request.respond({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, checkins })
      });
    }
    return request.continue();
  });

  const pages = [
    ["Summary", async () => page.evaluate(() => navigateTo("home"))],
    ["Money", async () => page.evaluate(() => navigateTo("money"))],
    ["Debt", async () => page.evaluate(() => navigateTo("debt"))],
    ["Progress", async () => page.evaluate(() => navigateTo("progress"))],
    ["Learn", async () => page.evaluate(() => navigateTo("modules"))],
    ["lesson", async () => page.evaluate(() => openModuleDetail(1))],
    ["Community", async () => page.evaluate(() => navigateTo("community"))],
    ["Tools", async () => page.evaluate(() => navigateTo("spreadsheets"))],
    ["Settings", async () => page.evaluate(() => navigateTo("settings"))],
    ["check-in", async () => {
      await page.evaluate(() => navigateTo("progress"));
      await page.waitForSelector("[data-checkin-open]", { timeout: 8000 });
      await page.click("[data-checkin-open]");
      await page.waitForSelector("#checkinForm:not([hidden])", { timeout: 8000 });
    }]
  ];

  async function prepare(width, height) {
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await page.goto(`http://127.0.0.1:3491/surplus-member.html?layout=${width}`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--safe-top", "59px");
      document.documentElement.style.setProperty("--safe-bottom", "84px");
    });
    await page.waitForFunction(() => {
      const root = document.documentElement;
      const top = parseFloat(getComputedStyle(root).getPropertyValue("--topbar-h"));
      const tab = parseFloat(getComputedStyle(root).getPropertyValue("--tabbar-h"));
      return root.dataset.barsMeasured === "1" && top > 20 && tab > 20 && document.body.innerText.includes("Good evening");
    }, { timeout: 8000 });
  }

  async function cuts(strict) {
    return page.evaluate(strictMode => {
      const scroller = document.querySelector(".main").getBoundingClientRect();
      const pills = [".topbar", ".mobile-nav"].map(selector => document.querySelector(selector).getBoundingClientRect());
      const section = document.querySelector(".section.active");
      const hits = [];
      section.querySelectorAll("button, [data-inspect-metric], [data-inspect-range], .ios-estimate p, .inspect-switch, h1, h2, h3, p, li, label, a").forEach(node => {
        const closed = node.closest("details:not([open])");
        if (closed && !node.closest("summary")) return;
        if (node.closest(".topbar, .mobile-nav, .plan-sheet, .wizard-overlay, [hidden]")) return;
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed") return;
        const rect = node.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) return;
        const visibleTop = Math.max(rect.top, scroller.top);
        const visibleBottom = Math.min(rect.bottom, scroller.bottom);
        if (visibleBottom - visibleTop < 2) return;
        const primary = node.matches(".ios-checkin, .ios-estimate, .ios-estimate p, .inspect-switch, .inspect-ranges, .inspect-switch button, [data-inspect-metric], [data-inspect-range], .v3-category, .v3-tool, .ios-mcard, .ios-row, .ios-continue, h1, h2");
        const bisected = rect.top < scroller.top - 1 || rect.bottom > scroller.bottom + 1;
        if (strictMode && primary && bisected && !node.closest(".lesson-reader, #lessonControls, .module-side")) {
          hits.push(`clipped by ${Math.round(Math.max(scroller.top - rect.top, rect.bottom - scroller.bottom))}px ${node.innerText.trim().slice(0, 42)}`);
          return;
        }
        pills.forEach(pill => {
          const overlapY = Math.min(visibleBottom, pill.bottom) - Math.max(visibleTop, pill.top);
          const overlapX = Math.min(rect.right, pill.right) - Math.max(rect.left, pill.left);
          if (overlapY > 2 && overlapX > 2) hits.push(`under pill by ${Math.round(overlapY)}px ${node.innerText.trim().slice(0, 42)}`);
        });
      });
      return hits.slice(0, 6);
    }, strict);
  }

  async function edges() {
    return page.evaluate(() => {
      const scroller = document.querySelector(".main");
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      const tab = document.querySelector(".mobile-nav").getBoundingClientRect();
      const section = document.querySelector(".section.active");
      const boxes = [...section.querySelectorAll("h1,h2,h3,p,li,button,a,label,input,dt,dd,svg,strong")].flatMap(node => {
        const closedDetails = node.closest("details:not([open])");
        if (closedDetails && !node.closest("summary")) return [];
        if (node.closest(".topbar, .mobile-nav, .plan-sheet, .wizard-overlay, .mobile-more-overlay, [hidden]")) return [];
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.position === "fixed") return [];
        let ancestor = node.parentElement;
        while (ancestor && ancestor !== section) {
          const ancestorStyle = getComputedStyle(ancestor);
          if (ancestorStyle.position === "fixed" || ancestorStyle.display === "none") return [];
          ancestor = ancestor.parentElement;
        }
        const rect = node.getBoundingClientRect();
        if (rect.width < 4 || rect.height < 4) return [];
        return [{ node, top: rect.top, bottom: rect.bottom, text: (node.innerText || node.textContent || node.tagName).trim().slice(0, 40), position: style.position }];
      });
      const first = boxes.reduce((best, box) => box.top < best.top ? box : best);
      const last = boxes.reduce((best, box) => box.bottom > best.bottom ? box : best);
      return {
        firstTop: first.top,
        firstText: first.text,
        lastBottom: last.bottom,
        lastText: last.text,
        lastPosition: last.position,
        lastInScroller: scroller.contains(last.node),
        lastOffset: last.node.offsetTop,
        mainTop: Math.round(scroller.getBoundingClientRect().top),
        mainBottom: Math.round(scroller.getBoundingClientRect().bottom),
        lastAncestors: (() => {
          const names = [];
          let ancestor = last.node;
          while (ancestor && ancestor !== scroller.parentElement && names.length < 8) {
            names.push(`${ancestor.tagName}.${String(ancestor.className).slice(0, 40)}:${getComputedStyle(ancestor).position}`);
            ancestor = ancestor.parentElement;
          }
          return names.join(" > ");
        })(),
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        barBottom: bar.bottom,
        tabTop: tab.top,
        scrollTop: scroller.scrollTop,
        className: document.documentElement.className,
        scrollBound: document.documentElement.dataset.scrollBound || "",
        color: getComputedStyle(document.querySelector(".topbar")).backgroundColor,
        alpha: (() => {
          const color = getComputedStyle(document.querySelector(".topbar")).backgroundColor;
          const parts = color.replace(/rgba?\(|\)/g, "").split(",").map(part => Number(part.trim()));
          return parts.length === 4 ? parts[3] : 1;
        })()
      };
    });
  }

  for (const [width, height] of [[375, 667], [390, 844], [430, 932]]) {
    await prepare(width, height);
    for (const [name, open] of pages) {
      await open();
      await page.waitForFunction(() => document.querySelector(".section.active")?.innerText?.trim().length > 20, { timeout: 8000 });
      if (name === "Summary") await page.waitForSelector(".ios-checkin", { timeout: 8000 });
      if (name === "Debt") await page.waitForSelector(".ios-estimate", { timeout: 8000 });
      if (name === "Progress") await page.waitForSelector("[data-inspect-metric]", { timeout: 8000 });
      await page.evaluate(() => document.querySelector(".main").scrollTop = 0);
      const top = await edges();
      assert.ok(top.firstTop >= top.barBottom - 1, `${name} at ${width}x${height} starts under the top bar (${top.firstTop} < ${top.barBottom}).`);
      const cutAtTop = await cuts(true);
      assert.deepEqual(cutAtTop, [], `${name} at ${width}x${height} is cut at the top of the page: ${JSON.stringify(cutAtTop)}`);
      await page.evaluate(() => {
        const scroller = document.querySelector(".main");
        const section = document.querySelector(".section.active");
        if (scroller.scrollHeight <= scroller.clientHeight + 2) {
          const spacer = document.createElement("div");
          spacer.dataset.layoutSpacer = "1";
          spacer.style.height = "480px";
          section.appendChild(spacer);
        }
        scroller.scrollTop = scroller.scrollHeight;
      });
      const bottom = await edges();
      assert.ok(bottom.lastBottom <= bottom.tabTop + 1, `${name} at ${width}x${height} ends under the tab bar (${bottom.lastBottom} > ${bottom.tabTop}) scroll ${bottom.scrollTop}/${bottom.scrollHeight}/${bottom.clientHeight} offset ${bottom.lastOffset} main ${bottom.mainTop}-${bottom.mainBottom}: ${bottom.lastText}.`);
      const cutAtBottom = await cuts(false);
      assert.deepEqual(cutAtBottom, [], `${name} at ${width}x${height} is cut at the bottom of the page: ${JSON.stringify(cutAtBottom)}`);
      await page.evaluate(() => new Promise(resolve => {
        document.querySelector(".main").scrollTop = 80;
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }));
      const scrolled = await edges();
      assert.ok(scrolled.alpha >= 0.85, `${name} at ${width}x${height} top bar alpha is ${scrolled.alpha} at scroll ${scrolled.scrollTop}, class ${scrolled.className}, bound ${scrolled.scrollBound}, color ${scrolled.color}.`);
      await page.evaluate(() => document.querySelector("[data-layout-spacer]")?.remove());
    }
  }
});
