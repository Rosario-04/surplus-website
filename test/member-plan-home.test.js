"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planHousehold } = require("../public/member-tools");
const { homeHtml, moneyHtml, debtHtml, comparison, checkinsThisMonth, progressHtml, milestones, progressPoints, readMonthlyAmount } = require("../public/member-plan-view");

function snapshot(input, createdAt) {
  const plan = planHousehold(input);
  return {
    createdAt,
    answers: plan.inputs,
    plan
  };
}

const first = snapshot({
  householdType: "with_partner",
  moneySplit: "share_everything",
  income: [
    { label: "Trevi job", who: "me", amount: 900, frequency: "weekly", changesALot: true },
    { label: "Partner job", who: "partner", amount: 1600, frequency: "biweekly" }
  ],
  billsMonthly: 1800,
  debtTotal: 4000,
  cashSavings: 200
}, "2026-10-01T00:00:00.000Z");

const latest = snapshot({
  householdType: "with_partner",
  moneySplit: "share_everything",
  income: [
    { label: "Trevi job", who: "me", amount: 900, frequency: "weekly", changesALot: true },
    { label: "Side business", who: "me", kind: "side", amount: 200, frequency: "varies" },
    { label: "Partner job", who: "partner", amount: 1600, frequency: "biweekly" }
  ],
  billsMonthly: 1800,
  debtTotal: 2500,
  cashSavings: 800
}, "2026-11-20T00:00:00.000Z");

test("the home plan uses tables, cards, and this week's moves", () => {
  const html = homeHtml({ started: first, snapshot: latest });
  const money = moneyHtml({ started: first, snapshot: latest });
  assert.match(html, /you can spend this month|short/);
  assert.match(html, /Your next steps/);
  assert.match(html, /Since you joined/);
  assert.match(html, /educational plan, not financial, tax, or credit advice/);
  assert.match(money, /Paycheck split/);
  assert.match(money, /Per paycheck/);
  assert.match(money, /Over a year/);
  assert.match(money, /Each person/);
  assert.match(money, />You</);
  assert.match(money, />Partner</);
  assert.match(money, />Household</);
  assert.match(money, /Where the monthly money goes/);
  assert.match(money, /Slow-month number/);
  assert.doesNotMatch(html + money, /per year|yearly amount|enter a yearly/i);
  assert.equal((money.match(/<th scope="row">Total<\/th>/g) || []).length >= 1, true);
});

test("since you joined compares the first snapshot with the latest one", () => {
  const change = comparison(first, latest);
  assert.equal(change.debtDown, 1500);
  assert.equal(change.savingsUp, 600);
  assert.ok(change.sideUp > 0);
  const html = homeHtml({ started: first, snapshot: latest });
  assert.match(html, /Down \$1,500/);
  assert.match(html, /Up \$600/);
  assert.match(html, /October 1, 2026/);
});

test("a missing snapshot asks for the 5-minute start", () => {
  const html = homeHtml({ snapshot: null, started: null });
  assert.match(html, /Your plan starts with a snapshot/);
  assert.match(html, /data-snapshot-start/);
});

test("the progress page charts debt and net worth and names milestones", () => {
  const html = progressHtml({
    started: first,
    snapshot: latest,
    checkins: [
      { month: "2026-10-01", debtTotal: 3200, savingsTotal: 500, sideIncome: 0 },
      { month: "2026-11-01", debtTotal: 2500, savingsTotal: 800, sideIncome: 200 }
    ]
  }, { now: new Date("2026-11-30T12:00:00") });
  assert.match(html, /Debt still owed/);
  assert.match(html, /Cash savings/);
  assert.match(html, /Side income this month/);
  assert.match(html, /Debt and net worth/);
  assert.match(html, /Net worth/);
  assert.match(html, /First side-job dollar/);
  assert.doesNotMatch(html, /Not yet/);
  assert.match(html, /This month's check[\u2011-]in is not a yearly total|not the year/);
  assert.match(html, /v31-checkin-icon[\s\S]*<svg/);
  const home = homeHtml({ started: first, snapshot: latest, checkins: [] });
  const ringStart = home.indexOf('class="ios-ring"');
  const ring = ringStart >= 0 ? home.slice(ringStart, home.indexOf("</svg>", ringStart)) : "";
  assert.ok(ring);
  assert.doesNotMatch(ring, /<text/);
  assert.doesNotMatch(html, /per year|yearly amount/i);
  const reached = milestones(first, latest, [{ month: "2026-11-01", debtTotal: 2500, savingsTotal: 1200, sideIncome: 50 }]);
  const points = progressPoints(first, latest, [
    { month: "2026-11-01", debtTotal: 2500, savingsTotal: 800, sideIncome: 200 },
    { month: "2026-09-01", debtTotal: 3600, savingsTotal: 400, sideIncome: 0 }
  ]);
  assert.deepEqual(points.map(point => point.sort), ["2026-09", "2026-10", "2026-11"]);
  assert.equal(reached.find(item => item.title === "First $1,000 cushion").done, true);
  assert.equal(reached.find(item => item.title === "First side-job dollar").done, true);
});

test("the debt page uses the latest check-in and the months between records", () => {
  const owed = snapshot({
    householdType: "solo",
    income: [{ label: "Job", who: "me", amount: 3000, frequency: "monthly" }],
    billsMonthly: 1000,
    debts: [{ name: "Card", who: "me", type: "card", balance: 10000, minimum: 100, interestRate: 20 }]
  }, "2026-01-15T00:00:00.000Z");
  const html = debtHtml({ started: owed, snapshot: owed }, {
    checkins: [
      { month: "2026-03-01", debtTotal: 10000, savingsTotal: 100 },
      { month: "2026-06-01", debtTotal: 9000, savingsTotal: 100 },
      { month: "2026-09-01", debtTotal: 8000, savingsTotal: 100 },
      { month: "2026-12-01", debtTotal: 7000, savingsTotal: 100 }
    ]
  });
  assert.match(html, /You owe/);
  assert.match(html, /\$7,000/);
  assert.match(html, /Latest check[\u2011-]in/);
  assert.match(html, /Account balances below are from the plan/);
  assert.match(html, /Open Debt Payoff Planner/);
  assert.match(html, /Rough estimate/);
  assert.match(html, /Sep 2028/);
  assert.match(html, /Doesn't include interest/);
  assert.doesNotMatch(html, /\$1,000 a month/);
});

test("a failed check-in read does not open an editable form, and bad amounts are rejected", () => {
  const html = progressHtml({ snapshot: latest, started: first, checkins: null, checkinsError: "Your check-ins could not be loaded." });
  assert.match(html, /could not be loaded/);
  assert.doesNotMatch(html, /id="checkinForm"/);
  assert.deepEqual(readMonthlyAmount(""), { ok: true, value: null });
  assert.deepEqual(readMonthlyAmount("$1,500"), { ok: true, value: 1500 });
  assert.equal(readMonthlyAmount("15 dollars").ok, false);
  const home = fs.readFileSync(path.join(__dirname, "..", "public", "member-plan-home.js"), "utf8");
  assert.match(home, /checkinResponse\.ok/);
  assert.match(home, /readMonthlyAmount/);
});

test("the member home retires the Ladder, streaks, and Goals from navigation", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  const nav = page.slice(page.indexOf("<aside class=\"sidebar\">"), page.indexOf("<!-- MAIN -->"));
  const mobile = page.slice(page.indexOf("mobile-nav"), page.indexOf("mobile-more-overlay"));
  assert.match(nav, /Summary/);
  assert.match(nav, /Money/);
  assert.match(nav, /Debt/);
  assert.doesNotMatch(nav, /Goals &amp; Streak|The Ladder/);
  assert.doesNotMatch(mobile, /data-section="goals"/);
  assert.match(page, /mobile-app-header[\s\S]*id="accountAvatar"/);
  assert.match(page, /id="myPlanHome"/);
  assert.match(page, /id="section-progress"/);
  assert.match(page, />Progress</);
  assert.doesNotMatch(page, />Trends</);
  const admin = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-admin.html"), "utf8");
  assert.match(admin, /Monday check-ins/);
  assert.match(admin, /id="checkinsThisMonth"/);
  assert.match(page, /src="\/member-plan-view\.js"/);
  assert.equal(checkinsThisMonth(["a", "b"], [{ member_id: "a" }, { member_id: "a" }, { member_id: "c" }]), 1);
});
