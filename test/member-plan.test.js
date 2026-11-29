"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  planHousehold,
  planMoneySnapshot,
  snapshotInputError,
  planDebtPayoff,
  VARIABLE_PAY_PLAN_SHARE,
  PLAN_VERSION
} = require("../public/member-tools");

function cents(dollars) {
  return Math.round(Number(dollars) * 100);
}

function stringsOf(value, found) {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) value.forEach(item => stringsOf(item, found));
  else if (value && typeof value === "object") Object.values(value).forEach(item => stringsOf(item, found));
  return found;
}

const threeStreams = {
  householdType: "Me + partner",
  moneySplit: "We share everything",
  asOf: "2026-11-01",
  goal: "cushion",
  cashSavings: 400,
  income: [
    { label: "Trevi job", who: "me", amount: 900, frequency: "weekly", changesALot: true },
    { label: "Side business", who: "me", kind: "side", amount: 400, frequency: "varies: monthly average", changesALot: false },
    { label: "Partner's job", who: "partner", amount: 1800, frequency: "every 2 weeks", changesALot: false }
  ],
  bills: [
    { label: "Rent", monthly: 1600 },
    { label: "Groceries", monthly: 500 }
  ],
  setAsides: [{ label: "Truck repairs", monthly: 25 }],
  debts: [
    { name: "Trevi card", who: "me", type: "card", balance: 2000, minimum: 50, interestRate: 22 },
    { name: "Partner truck", who: "partner", type: "car", balance: 8000, minimum: 250, interestRate: 6 },
    { name: "Shared card", who: "shared", type: "card", balance: 1200, minimum: 40 }
  ],
  retirementMatch: {
    me: { offered: "no", gettingFull: "no" },
    partner: { offered: "yes", gettingFull: "not sure" }
  }
};

test("the plan share for uneven pay is 85 percent", () => {
  assert.equal(VARIABLE_PAY_PLAN_SHARE, 0.85);
  assert.equal(PLAN_VERSION, 1);
  assert.equal(planMoneySnapshot, planHousehold);
});

test("three income streams become one monthly household plan", () => {
  const plan = planHousehold(threeStreams);
  assert.equal(plan.householdTypeLabel, "Me + partner");
  assert.equal(plan.moneySplitLabel, "We share everything");
  assert.equal(plan.follows, "household");
  assert.equal(plan.moneySplitAssumed, false);
  assert.equal(plan.separatePlans, null);

  const trevi = plan.household.streams[0];
  const side = plan.household.streams[1];
  const partner = plan.household.streams[2];
  assert.equal(cents(trevi.monthly), Math.round(90000 * 433 / 100));
  assert.equal(cents(trevi.plannedMonthly), Math.round(cents(trevi.monthly) * 85 / 100));
  assert.equal(cents(trevi.extraMonthly), cents(trevi.monthly) - cents(trevi.plannedMonthly));
  assert.equal(cents(trevi.yearly), cents(trevi.monthly) * 12);
  assert.equal(side.frequencyLabel, "Varies: monthly average");
  assert.equal(side.monthly, 400);
  assert.equal(side.plannedMonthly, 400);
  assert.equal(side.yearly, 4800);
  assert.equal(cents(partner.monthly), Math.round(180000 * 217 / 100));
  assert.equal(partner.plannedMonthly, partner.monthly);

  const planned = cents(trevi.plannedMonthly) + 40000 + cents(partner.plannedMonthly);
  const slow = planned - 210000 - 34000 - 2500;
  assert.equal(cents(plan.household.slowMonthNumber), slow);
  assert.equal(cents(plan.household.monthly.slowMonthNumber), slow);
  assert.equal(cents(plan.household.yearly.slowMonthNumber), slow * 12);
  assert.equal(cents(plan.household.yearly.mustPay), 210000 * 12);
  assert.equal(cents(plan.household.yearly.sideIncome), 40000 * 12);
  assert.equal(plan.household.monthly.sideIncomeTaxSetAside, 100);
  assert.equal(plan.household.cushions.payChangesALot, true);
  assert.equal(plan.household.cushions.fullMonths, 6);
  assert.equal(plan.household.cushions.starter, 1050);
  assert.equal(plan.household.stage.number, 2);
  assert.equal(plan.household.moves.length, 3);
  assert.equal(plan.household.moves[0].id, "build-starter-cushion");
  assert.equal(plan.household.moves[1].id, "get-the-match");
  assert.equal(plan.household.moves[2].id, "side-income-tax-set-aside");
  assert.match(plan.household.moves[2].detail, /\$100 a month/);
});

test("debt payoff order covers mine, partner, and shared debts once", () => {
  const plan = planHousehold({ ...threeStreams, cashSavings: 5000 });
  assert.equal(plan.household.stage.number, 3);
  assert.deepEqual(plan.household.debts.order.map(debt => debt.name), [
    "Shared card",
    "Trevi card",
    "Partner truck"
  ]);
  assert.deepEqual(plan.household.debts.order.map(debt => debt.who), ["shared", "me", "partner"]);
  assert.equal(plan.household.debts.order[0].interestRate, 24);
  assert.equal(plan.household.debts.items.find(debt => debt.name === "Shared card").rateAssumed, true);
  const balances = plan.household.debts.items.reduce((sum, debt) => sum + cents(debt.balance), 0);
  assert.equal(balances, 1120000);
  assert.equal(plan.people.me.owes.balance, 2000);
  assert.equal(plan.people.partner.owes.balance, 8000);
  assert.equal(plan.people.me.owes.sharedBalance, 1200);
  assert.equal(plan.people.partner.owes.sharedBalance, 1200);

  const extra = cents(plan.household.goalAmount);
  const direct = planDebtPayoff({
    strategy: "avalanche",
    extraMonthly: plan.household.goalAmount,
    debts: [
      { name: "Shared card", balance: 1200, apr: 24, minimum: 40 },
      { name: "Trevi card", balance: 2000, apr: 22, minimum: 50 },
      { name: "Partner truck", balance: 8000, apr: 6, minimum: 250 }
    ]
  });
  assert.equal(plan.household.debts.payoffMonths, direct.months);
  assert.equal(extra, cents(plan.people.me.goalMoney) - cents(plan.people.me.extraToGoal)
    + cents(plan.people.partner.goalMoney) - cents(plan.people.partner.extraToGoal));
  assert.ok(direct.months > 0);
  const due = new Date(Date.UTC(2026, 10 + direct.months, 1));
  const dueMonth = `${due.getUTCFullYear()}-${String(due.getUTCMonth() + 1).padStart(2, "0")}`;
  assert.equal(plan.household.debts.debtFreeMonth, dueMonth);
  assert.match(plan.household.debts.debtFreeLabel, /20\d\d/);
});

test("shared income splits bills and goal money, and the parts add up", () => {
  const plan = planHousehold(threeStreams);
  const meBills = cents(plan.people.me.bills.monthly);
  const partnerBills = cents(plan.people.partner.bills.monthly);
  assert.equal(meBills + partnerBills, 210000);
  assert.equal(
    cents(plan.people.me.setAsides) + cents(plan.people.partner.setAsides),
    2500
  );
  assert.equal(
    cents(plan.people.me.owes.paymentShare) + cents(plan.people.partner.owes.paymentShare),
    34000
  );
  assert.equal(
    cents(plan.people.me.slowMonthNumber) + cents(plan.people.partner.slowMonthNumber),
    cents(plan.household.slowMonthNumber)
  );
  const meBring = cents(plan.people.me.bringsIn.plannedMonthly);
  const partnerBring = cents(plan.people.partner.bringsIn.plannedMonthly);
  assert.ok(meBills > 0 && partnerBills > 0);
  assert.ok(Math.abs(meBills / 210000 - meBring / (meBring + partnerBring)) < 0.01);
  plan.people.me.bills.items.forEach((item, index) => {
    const other = plan.people.partner.bills.items[index];
    assert.equal(cents(item.yourShare) + cents(other.yourShare), cents(item.monthly));
  });
  assert.equal(plan.people.me.bringsIn.streams.length, 2);
  assert.equal(plan.people.partner.bringsIn.streams[0].label, "Partner's job");
});

test("splitting some bills is kept for later and is not a plan mode yet", () => {
  const plan = planHousehold({
    householdType: "with_partner",
    moneySplit: "split_some",
    income: [
      { label: "My job", who: "me", amount: 3000, frequency: "monthly" },
      { label: "Partner job", who: "partner", amount: 2000, frequency: "monthly" }
    ],
    bills: [
      { label: "Rent", monthly: 1000, who: "me" },
      { label: "Internet", monthly: 100, who: "partner" },
      { label: "Groceries", monthly: 400, who: "split", splitPercent: 25 }
    ],
    debts: [
      { name: "My card", who: "me", balance: 500, minimum: 25, interestRate: 12 },
      { name: "Shared loan", who: "shared", balance: 300, minimum: 20, interestRate: 5 }
    ]
  });
  assert.equal(plan.moneySplit, "share_everything");
  assert.equal(plan.moneySplitLabel, "We share everything");
  assert.match(plan.notes.join(" "), /not in this version/);
  assert.equal(plan.inputs.bills.find(bill => bill.label === "Rent").who, "me");
  assert.equal(plan.inputs.bills.find(bill => bill.label === "Internet").who, "partner");
  assert.equal(plan.people.me.bills.monthly + plan.people.partner.bills.monthly, 1500);
  assert.ok(plan.people.me.bills.monthly > 0 && plan.people.partner.bills.monthly > 0);
  assert.notEqual(plan.people.me.bills.monthly, 1100);
});

test("a quick snapshot works from a paycheck, a bill total, and an optional debt total", () => {
  const quick = planHousehold({
    householdType: "Just me",
    income: [{ label: "Warehouse", amount: 800, frequency: "weekly", changesALot: true }],
    billsMonthly: 2200,
    debtTotal: 4000
  });
  assert.equal(quick.detailLevel, "quick");
  assert.equal(quick.completeness.ready, true);
  assert.equal(quick.completeness.level, "quick");
  assert.ok(quick.completeness.nudges.some(line => /each bill/i.test(line)));
  assert.equal(quick.household.monthly.mustPay, 2200);
  assert.equal(quick.household.yearly.mustPay, 26400);
  assert.equal(quick.household.debts.items[0].name, "Debts");
  assert.equal(quick.household.debts.items[0].balance, 4000);
  assert.equal(quick.household.debts.items[0].minimum, 0);
  assert.equal(quick.household.stage.number >= 1, true);
  assert.equal(quick.inputs.bills.length, 0);
  assert.equal(quick.inputs.billsMonthly, 2200);
  assert.equal(quick.inputs.debtTotal, 4000);

  const detailed = planHousehold({
    householdType: "Just me",
    income: [{ label: "Warehouse", amount: 800, frequency: "weekly", changesALot: true }],
    billsMonthly: 2200,
    bills: [{ label: "Rent", monthly: 1400 }, { label: "Groceries", monthly: 400 }],
    debtTotal: 4000,
    debts: [{ name: "Card", type: "card", balance: 1500, minimum: 45, interestRate: 22 }],
    setAsides: [{ label: "Truck repairs", monthly: 20 }]
  });
  assert.equal(detailed.detailLevel, "detailed");
  assert.equal(detailed.household.monthly.mustPay, 1800);
  assert.equal(detailed.household.monthly.debtMinimums, 45);
  assert.equal(detailed.household.debts.items[0].name, "Card");
  assert.equal(detailed.inputs.billsMonthly, null);
  assert.equal(detailed.inputs.debtTotal, null);
  assert.notEqual(detailed.household.slowMonthNumber, quick.household.slowMonthNumber);

  const empty = planHousehold({ householdType: "Just me" });
  assert.equal(empty.detailLevel, "incomplete");
  assert.equal(empty.completeness.ready, false);
  assert.ok(empty.completeness.nudges.some(line => /paycheck/i.test(line)));
});

test("the variable-pay percent lives in one constant", () => {
  const source = require("fs").readFileSync(require("path").join(__dirname, "..", "public", "member-tools.js"), "utf8");
  const engine = source.slice(source.indexOf("const PLAN_VERSION"));
  assert.equal(engine.match(/\b85\b/g).length, 1);
  assert.match(engine, /const VARIABLE_PAY_PLAN_SHARE = 0\.85/);
  assert.match(engine, /VARIABLE_PAY_PLAN_PERCENT/);
});

test("keep-money-separate builds two plans and a household total", () => {
  const plan = planHousehold({
    ...threeStreams,
    moneySplit: "We keep money separate",
    cashSavings: { me: 200, partner: 20000, shared: 500 },
    bills: [
      { label: "Rent", monthly: 1600, who: "split", splitPercent: 50 },
      { label: "Groceries", monthly: 500, who: "me" }
    ]
  });
  assert.equal(plan.follows, "each-person");
  assert.equal(plan.household.stage.reference, true);
  assert.deepEqual(plan.household.moves, []);
  assert.match(plan.household.note, /own plan/);
  assert.equal(plan.people.me.plan.moves.length, 3);
  assert.equal(plan.people.partner.plan.moves.length, 3);
  assert.equal(plan.people.me.bills.monthly, 1300);
  assert.equal(plan.people.partner.bills.monthly, 800);
  assert.equal(
    cents(plan.people.me.plan.slowMonthNumber) + cents(plan.people.partner.plan.slowMonthNumber),
    cents(plan.household.slowMonthNumber)
  );
  assert.equal(plan.people.me.plan.cushions.fullMonths, 6);
  assert.equal(plan.people.partner.plan.cushions.fullMonths, 3);
  assert.equal(plan.people.me.plan.cushions.starter, 1000);
  assert.ok(plan.people.me.plan.stage.number <= 2);
  assert.notEqual(plan.people.partner.plan.stage.number, 1);
  assert.equal(plan.people.me.plan.debts.order.some(debt => debt.name === "Partner truck"), false);
  assert.equal(plan.people.partner.plan.debts.order.some(debt => debt.name === "Trevi card"), false);
  assert.ok(plan.people.me.plan.debts.items.some(debt => debt.name === "Shared card (your half)"));
  assert.equal(
    cents(plan.people.me.plan.debts.items.find(debt => debt.sharedHalf || /your half/.test(debt.name)).balance)
      + cents(plan.people.partner.plan.debts.items.find(debt => /your half/.test(debt.name)).balance),
    120000
  );
  const householdNames = plan.household.debts.order.map(debt => debt.name);
  assert.equal(householdNames.filter(name => name === "Shared card").length, 1);
  assert.equal(plan.household.stage.number >= 1, true);
  assert.equal(cents(plan.household.monthly.takeHome) > cents(plan.people.me.plan.monthly.takeHome), true);
});

test("a just-me plan ignores a partner's income and debts", () => {
  const plan = planHousehold({
    householdType: "Just me",
    income: [
      { label: "My job", who: "me", amount: 2000, frequency: "monthly" },
      { label: "Partner job", who: "partner", amount: 9000, frequency: "monthly" }
    ],
    bills: [{ label: "Rent", monthly: 1000 }],
    debts: [
      { name: "My card", who: "me", balance: 400, minimum: 25, interestRate: 19 },
      { name: "Partner card", who: "partner", balance: 9000, minimum: 200, interestRate: 20 }
    ],
    cashSavings: 50
  });
  assert.equal(plan.people.partner, undefined);
  assert.equal(plan.household.monthly.plannedTakeHome, 2000);
  assert.equal(plan.household.monthly.debtMinimums, 25);
  assert.equal(plan.household.slowMonthNumber, 975);
  assert.equal(plan.household.cushions.fullMonths, 3);
  assert.equal(plan.household.cushions.starter, 1000);
  assert.equal(plan.household.stage.number, 2);
  assert.match(plan.notes.join(" "), /left out/);
});

test("steady pay keeps the smaller cushion, and a blank card rate uses 24 percent", () => {
  const steady = planHousehold({
    householdType: "just_me",
    income: [{ label: "Salary", amount: 4000, frequency: "monthly", changesALot: false }],
    bills: [{ label: "Rent", monthly: 1500 }],
    cashSavings: 1000
  });
  assert.equal(steady.household.cushions.starter, 1000);
  assert.equal(steady.household.cushions.full, 4500);
  assert.equal(steady.household.stage.number, 4);

  const card = planHousehold({
    householdType: "just_me",
    income: [{ label: "Job", amount: 4000, frequency: "monthly" }],
    bills: [{ label: "Rent", monthly: 1000 }],
    cashSavings: 5000,
    debts: [
      { name: "Card", type: "card", balance: 800, minimum: 25 },
      { name: "Student", type: "student", balance: 2000, minimum: 50 }
    ]
  });
  assert.equal(card.household.debts.order[0].name, "Card");
  assert.equal(card.household.debts.order[0].interestRate, 24);
  assert.equal(card.household.debts.items.find(debt => debt.name === "Student").expensive, false);
  assert.equal(card.household.stage.number, 3);
});

test("a known rate under 10 percent is not expensive, and 10 percent is", () => {
  function stageFor(rate) {
    return planHousehold({
      householdType: "just_me",
      income: [{ label: "Job", amount: 3000, frequency: "monthly" }],
      bills: [{ label: "Rent", monthly: 1000 }],
      cashSavings: 2000,
      debts: [{ name: "Loan", type: "personal", balance: 1000, minimum: 40, interestRate: rate }]
    }).household.stage.number;
  }
  assert.equal(stageFor(9.99), 4);
  assert.equal(stageFor(10), 3);
});

test("yearly inputs and a single paycheck field are not used as amounts", () => {
  const clean = planHousehold({
    householdType: "just_me",
    income: [{ label: "Job", amount: 2500, frequency: "monthly" }],
    bills: [{ label: "Rent", monthly: 1000 }],
    setAsides: [{ label: "Tools", monthly: 30, yearly: 99999 }]
  });
  const poisoned = planHousehold({
    householdType: "just_me",
    paycheck: 1,
    usualCheck: 1,
    lowestCheck: 1,
    yearly: 50000,
    income: [{ label: "Job", amount: 2500, frequency: "monthly", yearly: 80000 }],
    bills: [{ label: "Rent", monthly: 1000, perYear: 12000 }],
    setAsides: [{ label: "Tools", monthly: 30, yearly: 99999 }]
  });
  assert.equal(poisoned.household.slowMonthNumber, clean.household.slowMonthNumber);
  assert.equal(poisoned.household.monthly.setAsides, 30);
  assert.equal(poisoned.inputs.income.length, 1);
  assert.equal(poisoned.inputs.income[0].amount, 2500);
  assert.equal(JSON.stringify(poisoned.inputs).includes("yearly"), false);
  assert.equal(snapshotInputError({ paycheck: 900 }), "Add each paycheck as its own income line. A household can have more than one.");
  assert.match(snapshotInputError({ income: [{ yearly: 1000 }] }), /monthly amount/);
  assert.equal(snapshotInputError({ income: [{ amount: 100, frequency: "monthly" }] }), "");
});

test("the slow month can be short, and extra uneven pay fills that gap before the goal", () => {
  const plan = planHousehold({
    householdType: "just_me",
    income: [{ label: "Hours", amount: 400, frequency: "monthly", changesALot: true }],
    bills: [{ label: "Rent", monthly: 500 }]
  });
  assert.equal(plan.household.stage.number, 1);
  assert.equal(plan.household.monthly.plannedTakeHome, 340);
  assert.equal(plan.household.slowMonthNumber, -160);
  assert.equal(plan.people.me.extraToGoal, 0);
  assert.equal(plan.people.me.short, 100);
  assert.equal(plan.household.moves[0].lessonId, "2-1");
});

test("labels stay plain and the plan stays an education tool", () => {
  const plan = planHousehold(threeStreams);
  const text = stringsOf(plan, []).join("\n");
  assert.match(plan.disclaimer, /not financial, tax, or credit advice/);
  assert.match(plan.household.note, /85%/);
  assert.match(plan.household.debts.items.find(debt => debt.name === "Shared card").rateNote, /24%/);
  for (const phrase of ["APR", "sinking fund", "avalanche", "snowball", "usual check", "lowest check", "per year"]) {
    assert.equal(text.toLowerCase().includes(phrase.toLowerCase()), false, phrase);
  }
});

test("moves stay at three and point at a real lesson", () => {
  const plan = planHousehold({
    householdType: "with_partner",
    moneySplit: "share_everything",
    goal: "home",
    cashSavings: 20000,
    income: [
      { label: "My job", who: "me", amount: 4000, frequency: "monthly" },
      { label: "Partner job", who: "partner", amount: 3000, frequency: "monthly" }
    ],
    bills: [{ label: "Rent", monthly: 1500 }]
  });
  assert.equal(plan.household.stage.number, 5);
  assert.equal(plan.household.moves.length, 3);
  assert.equal(plan.household.moves[0].lessonId, "6-1");
  plan.household.moves.forEach(move => {
    assert.match(move.lessonId, /^\d+-\d+$/);
    assert.ok(move.title && move.detail);
  });
});
