"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const view = require("../public/member-plan-view");

test("gradient areas stop at gaps and selection points retain exact record indexes", () => {
  const points = view.progressPoints(null, null, [
    { month: "2026-01-01", debtTotal: 1000 },
    { month: "2026-02-01", debtTotal: 925.25 },
    { month: "2026-04-01", debtTotal: 800 },
    { month: "2026-05-01", debtTotal: 700 }
  ]);
  const metric = view.historyMetrics(points).find(item => item.id === "debt");
  const html = view.historySvg(points, metric);
  assert.equal((html.match(/class="history-area"/g) || []).length, 2);
  assert.equal((html.match(/class="chart-line-solid"/g) || []).length, 2);
  assert.equal((html.match(/data-history-index=/g) || []).length, 4);
  assert.match(html, /\$925.25/);
  assert.doesNotMatch(html, /chart-line-gap/);
});

test("financial number exposes final formatting immediately and skips unchanged values", () => {
  let count = 0, mediaListener;
  const preference = { matches: false, addEventListener(_, callback) { mediaListener = callback; } };
  class Element {
    constructor() { this.children = []; this.dataset = {}; this.classList = { add() {} }; this.isConnected = true; this.textContent = ""; this.style = {}; }
    append(...children) { this.children.push(...children); }
    replaceChildren() { this.children = []; this.textContent = ""; }
    setAttribute() {}
    getClientRects() { return [{}]; }
    remove() {}
    animate() { count++; return { finished: new Promise(() => {}), cancel() { this.cancelled = true; } }; }
  }
  const context = { window: {}, matchMedia: () => preference, document: { createElement: () => new Element() } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../public/member-motion.js"), "utf8"), context);
  const motion = context.window.SurplusMotion, node = new Element();
  node.textContent = "$1,234.56";
  motion.number(node, "-$9,876.54");
  assert.equal(node.children[0].textContent, "-$9,876.54");
  assert.equal(node.dataset.motionValue, "-$9,876.54");
  assert.ok(count > 0);
  const before = count;
  motion.number(node, "-$9,876.54");
  assert.equal(count, before);
  preference.matches = true; mediaListener();
  motion.number(node, "$0.01");
  assert.equal(node.children[0].textContent, "$0.01");
  assert.equal(count, before);
});

test("initial monthly comparisons do not cross a missing calendar month", () => {
  const { inputs, ...plan } = require("../public/member-tools").planHousehold({
    householdType: "just_me", monthlyTakeHome: 3000, billsMonthly: 1200, debtTotal: 1000, cashSavings: 500
  });
  const snapshot = { createdAt: "2026-01-01", answers: inputs, plan };
  const html = view.progressHtml({ snapshot, started: snapshot, checkins: [
    { month: "2026-01-01", debtTotal: 1000, savingsTotal: 500 },
    { month: "2026-03-01", debtTotal: 800, savingsTotal: 700 }
  ] }, { now: new Date("2026-03-02") });
  assert.match(html, /No recorded value for the previous calendar month/);
  assert.doesNotMatch(html, /Previous calendar month, January/);
});

test("household chart counts joint debt once, without inventing personal shares", () => {
  const { inputs, ...plan } = require("../public/member-tools").planHousehold({
    householdType: "with_partner", moneySplit: "separate",
    income: [{ who: "me", amount: 3200, frequency: "monthly" }, { who: "partner", amount: 1800, frequency: "monthly" }],
    billsMonthly: 2100, debts: [{ name: "Personal card", who: "me", balance: 4500, minimum: 100 }, { name: "Joint loan", who: "shared", balance: 7000, minimum: 180 }]
  });
  const html = view.moneyHtml({ snapshot: { createdAt: "2026-01-01", answers: inputs, plan } });
  assert.match(html, /You income \$3,200, debt \$4,500/);
  assert.match(html, /Partner income \$1,800, debt \$0/);
  assert.match(html, /Shared income \$0, debt \$7,000/);
  assert.match(html, /Household income \$5,000, debt \$11,500/);
  assert.doesNotMatch(html, /\$18,500/);
});

test("sparse multi-year axes retain year context without duplicate rounded ticks", () => {
  const points = view.progressPoints(null, null, [
    { month: "2025-08-01", debtTotal: 11500, savingsTotal: 500 },
    { month: "2026-09-01", debtTotal: 11500, savingsTotal: 500 },
    { month: "2026-10-01", debtTotal: 11000, savingsTotal: 900 },
    { month: "2026-11-01", debtTotal: 10500, savingsTotal: 1250 }
  ]);
  const metric = view.historyMetrics(points).find(item => item.id === "net");
  const mobile = view.historyAxes(points, metric, 228);
  assert.equal((mobile.match(/class="inspect-xlabel/g) || []).length, 2);
  assert.match(mobile, /25/); assert.match(mobile, /26/);
  const desktop = view.historyAxes(points, metric, 640);
  const ticks = [...desktop.matchAll(/class="inspect-ylabel"[^>]*>([^<]+)</g)].map(match => match[1]);
  assert.equal(new Set(ticks).size, ticks.length);
  assert.ok(ticks.some(value => value.includes("10.5K")));
});
