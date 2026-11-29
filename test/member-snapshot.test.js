"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  stepsFor,
  payloadFromDraft,
  canContinue,
  freshDraft,
  readyToSave
} = require("../public/member-snapshot");
const { planHousehold } = require("../public/member-tools");

function sample() {
  return {
    householdType: "with_partner",
    moneySplit: "share_everything",
    income: [
      { label: "Trevi job", who: "me", amount: "900", frequency: "weekly", changesALot: true },
      { label: "Side business", who: "me", amount: "200", frequency: "varies", changesALot: false },
      { label: "Partner job", who: "partner", amount: "1600", frequency: "biweekly", changesALot: false }
    ],
    billsMonthly: "1800",
    debtTotal: "2500",
    debts: [
      { name: "Card", who: "me", balance: "900", minimum: "40", interestRate: "", unknownRate: true, card: true },
      { name: "Truck", who: "partner", balance: "4000", minimum: "180", interestRate: "6", unknownRate: false, card: false },
      { name: "Shared card", who: "shared", balance: "500", minimum: "25", interestRate: "19", unknownRate: false, card: true }
    ],
    setAsidesMonthly: "",
    matchOffered: "",
    matchFull: ""
  };
}

test("a partner household gets a split question and a just-me household does not", () => {
  assert.deepEqual(stepsFor({ householdType: "just_me" }), ["household", "income", "bills", "debts", "result"]);
  assert.deepEqual(stepsFor({ householdType: "with_partner" }), ["household", "split", "income", "bills", "debts", "result"]);
});

test("the snapshot payload is monthly and keeps three income lines and mixed debts", () => {
  const payload = payloadFromDraft(sample());
  assert.equal(payload.householdType, "with_partner");
  assert.equal(payload.moneySplit, "share_everything");
  assert.equal(payload.income.length, 3);
  assert.equal(payload.income[2].who, "partner");
  assert.equal(payload.billsMonthly, 1800);
  assert.equal(payload.debtTotal, undefined);
  assert.deepEqual(payload.debts.map(debt => debt.who), ["me", "partner", "shared"]);
  assert.equal(payload.debts[0].type, "card");
  assert.equal(payload.debts[0].interestRate, undefined);
  assert.equal(JSON.stringify(payload).includes("yearly"), false);
  assert.equal(canContinue(sample(), "income"), true);
  assert.equal(canContinue(freshDraft(), "bills"), false);
  assert.equal(readyToSave(sample()), true);

  const plan = planHousehold(payload);
  assert.equal(plan.detailLevel, "detailed");
  assert.equal(plan.household.moves.length, 3);
  assert.equal(plan.people.partner.bringsIn.streams[0].label, "Partner job");
  assert.match(plan.disclaimer, /not financial, tax, or credit advice/);
  assert.ok(plan.household.yearly.takeHome > plan.household.monthly.takeHome);
});

test("separate money and a rough quick start both produce a plan", () => {
  const separate = payloadFromDraft({
    ...sample(),
    moneySplit: "separate",
    debts: [],
    debtTotal: "800"
  });
  assert.equal(separate.moneySplit, "separate");
  assert.equal(separate.debts, undefined);
  const plan = planHousehold(separate);
  assert.equal(plan.follows, "each-person");
  assert.equal(plan.people.me.plan.moves.length, 3);
  assert.equal(plan.people.partner.plan.moves.length, 3);

  const quick = payloadFromDraft({
    householdType: "just_me",
    moneySplit: "",
    income: [{ label: "Hours", who: "me", amount: "700", frequency: "weekly", changesALot: false }],
    billsMonthly: "0",
    debtTotal: "",
    debts: []
  });
  assert.equal(quick.billsMonthly, 0);
  assert.equal(planHousehold(quick).detailLevel, "quick");
});

test("the member page replaces the old wizard with the snapshot", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  assert.match(html, /Take your 5-minute snapshot/);
  assert.match(html, /id="snapshotBanner"/);
  assert.match(html, /src="\/member-snapshot\.js"/);
  assert.doesNotMatch(html, /Which paths are/);
  assert.doesNotMatch(html, /id="wizardPaths"/);
  const script = fs.readFileSync(path.join(__dirname, "..", "public", "member-snapshot.js"), "utf8");
  assert.match(script, /educational plan, not financial, tax, or credit advice/);
  assert.match(script, /\/api\/member\/snapshot/);
  assert.match(script, /Take-home each paycheck/);
  assert.doesNotMatch(script, /per year|yearly amount/i);
});
