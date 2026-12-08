"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planDebtPayoff, priceJob, planSinkingFunds } = require("../public/member-tools");

test("snowball clears the smaller zero-interest debt first and rolls its minimum", () => {
  const result = planDebtPayoff({
    strategy: "snowball",
    extraMonthly: 50,
    debts: [
      { name: "Card", balance: 200, apr: 0, minimum: 50 },
      { name: "Loan", balance: 800, apr: 0, minimum: 50 }
    ]
  });
  assert.deepEqual(result.order, ["Card", "Loan"]);
  assert.deepEqual(result.payoffOrder, ["Card", "Loan"]);
  assert.equal(result.months, 7);
  assert.equal(result.totalInterest, 0);
  assert.equal(result.totalPaid, 1000);
  assert.equal(result.warning, "");
});

test("avalanche costs less interest than snowball when the expensive debt is larger", () => {
  const debts = [
    { name: "Card", balance: 5000, apr: 24, minimum: 100 },
    { name: "Store", balance: 500, apr: 2, minimum: 25 }
  ];
  const snowball = planDebtPayoff({ strategy: "snowball", extraMonthly: 200, debts });
  const avalanche = planDebtPayoff({ strategy: "avalanche", extraMonthly: 200, debts });
  assert.deepEqual(snowball.order, ["Store", "Card"]);
  assert.deepEqual(avalanche.order, ["Card", "Store"]);
  assert.ok(avalanche.totalInterest < snowball.totalInterest);
  assert.equal(snowball.payoffOrder[0], "Store");
  assert.equal(avalanche.payoffOrder[0], "Card");
  assert.equal(snowball.warning, "");
  assert.equal(avalanche.warning, "");
});

test("a debt with no payment warns instead of pretending it will be paid off", () => {
  const result = planDebtPayoff({
    strategy: "avalanche",
    extraMonthly: 0,
    debts: [{ name: "Card", balance: 1000, apr: 18, minimum: 0 }]
  });
  assert.equal(result.months, null);
  assert.match(result.warning, /50 years/);
});

test("job price adds labor, travel, materials, and overhead", () => {
  const result = priceJob({
    hourly: 50,
    laborHours: 4,
    travelHours: 1,
    materials: 80,
    overheadPct: 20
  });
  assert.equal(result.labor, 250);
  assert.equal(result.quote, 396);
  assert.equal(result.effectiveHourly, 79.2);
});

test("job price ignores negative inputs", () => {
  const result = priceJob({ hourly: -10, laborHours: 2, materials: -5, overheadPct: -1 });
  assert.equal(result.quote, 0);
  assert.equal(result.effectiveHourly, 0);
});

test("the member dashboard links the new calculators and labels them as education", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  for (const id of ["section-debt-payoff", "section-job-price", "section-sinking-funds"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /not credit, tax, or financial advice/i);
  assert.match(html, /not a bid and not tax advice/i);
  assert.match(html, /not a savings product and not financial advice/i);
  assert.match(html, /data-extra-tool/);
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  for (const key of ["debtPayoff", "jobPrice", "sinkingFunds"]) {
    assert.match(server, new RegExp(`"${key}"`));
  }
});

test("sinking funds split the remaining gap across the months left", () => {
  const result = planSinkingFunds([
    { name: "Truck repair", target: 1200, saved: 200, months: 10 },
    { name: "Tools", target: 300, saved: 300, months: 6 },
    { name: "Insurance", target: 600, saved: 0, months: 0 }
  ]);
  assert.equal(result.rows[0].monthly, 100);
  assert.equal(result.rows[1].monthly, 0);
  assert.equal(result.rows[2].monthly, null);
  assert.equal(result.totalMonthly, 100);
});

test("duplicate debt labels do not suppress an individual payoff", () => {
  const result = planDebtPayoff({debts:[{name:"Card",balance:50,minimum:50,apr:0},{name:"Card",balance:100,minimum:100,apr:0}]});
  assert.equal(result.months,1);
  assert.deepEqual(result.payoffOrder,["Card","Card"]);
});
test("rebuilt tools retain save controls and share live result markup", () => {
  const html=fs.readFileSync(path.join(__dirname,"..","public","surplus-member.html"),"utf8");
  for (const id of ["toolHubSearch","debtPayoffResults","jobPriceResult","sinkingFundsResult","saveDebtPayoffButton","saveJobPriceButton","saveSinkingFundsButton"]) assert.ok(html.includes('id="'+id+'"'),id);
  for (const name of ["debtComparisonMarkup","jobPriceMarkup","sinkingFundsMarkup"]) assert.ok(html.split(name+"(").length>=4,name);
});
