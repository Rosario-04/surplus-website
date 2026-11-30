"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planHousehold } = require("../public/member-tools");
const { homeHtml, comparison, checkinsThisMonth } = require("../public/member-plan-view");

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

test("the member home retires the Ladder, streaks, and Goals from navigation", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  const nav = page.slice(page.indexOf("<aside class=\"sidebar\">"), page.indexOf("<!-- MAIN -->"));
  const mobile = page.slice(page.indexOf("mobile-nav"), page.indexOf("mobile-more-overlay"));
  assert.match(nav, /My Plan/);
  assert.doesNotMatch(nav, /Goals &amp; Streak|The Ladder/);
  assert.doesNotMatch(mobile, /data-section="goals"/);
  assert.match(page, /id="myPlanHome"/);
  assert.match(page, /src="\/member-plan-view\.js"/);
  assert.equal(checkinsThisMonth(["a", "b"], [{ member_id: "a" }, { member_id: "a" }, { member_id: "c" }]), 1);
});
