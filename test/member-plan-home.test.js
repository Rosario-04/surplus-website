"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planHousehold } = require("../public/member-tools");
const { homeHtml, comparison, checkinsThisMonth, progressHtml, milestones, progressPoints, readMonthlyAmount } = require("../public/member-plan-view");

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
  assert.match(html, /Your plan/);
  assert.match(html, /Slow-month number/);
  assert.match(html, /Paycheck split/);
  assert.match(html, /Per paycheck/);
  assert.match(html, /Over a year/);
  assert.match(html, /Each person/);
  assert.match(html, />You</);
  assert.match(html, />Partner</);
  assert.match(html, />Household</);
  assert.match(html, /Since you joined/);
  assert.match(html, /This week's 3 moves/);
  assert.match(html, /educational plan, not financial, tax, or credit advice/);
  assert.match(html, /Where the monthly money goes/);
  assert.doesNotMatch(html, /per year|yearly amount|enter a yearly/i);
  assert.equal((html.match(/<th scope="row">Total<\/th>/g) || []).length >= 1, true);
});

test("this week's moves sit above the detailed tables, which are collapsed by default", () => {
  const html = homeHtml({ started: first, snapshot: latest });
  assert.match(html, /<details[^>]*id="myPlanTables"[^>]*>/);
  assert.doesNotMatch(html, /<details[^>]*id="myPlanTables"[^>]*\sopen/);
  const movesIndex = html.indexOf("This week's 3 moves");
  const sinceIndex = html.indexOf("Since you joined");
  const tablesIndex = html.indexOf('id="myPlanTables"');
  const heroIndex = html.indexOf('id="myPlanCard"');
  assert.ok(heroIndex >= 0 && heroIndex < movesIndex, "hero card renders before the moves checklist");
  assert.ok(movesIndex < tablesIndex, "moves render before the collapsed detail tables");
  assert.ok(sinceIndex < tablesIndex, "progress since joining renders before the collapsed detail tables");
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
  assert.match(html, /First \$1,000 cushion/);
  assert.match(html, /This month's check-in is not a yearly total|not the year/);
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
  assert.match(nav, /My Plan/);
  assert.doesNotMatch(nav, /Goals &amp; Streak|The Ladder/);
  assert.doesNotMatch(mobile, /data-section="goals"/);
  assert.match(page, /id="myPlanHome"/);
  assert.match(page, /id="section-progress"/);
  assert.match(page, />Progress</);
  const admin = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-admin.html"), "utf8");
  assert.match(admin, /Monday check-ins/);
  assert.match(admin, /id="checkinsThisMonth"/);
  assert.match(page, /src="\/member-plan-view\.js"/);
  assert.equal(checkinsThisMonth(["a", "b"], [{ member_id: "a" }, { member_id: "a" }, { member_id: "c" }]), 1);
});
