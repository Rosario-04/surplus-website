"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {planHousehold}=require("../public/member-tools");
const {homeHtml,moneyHtml,debtHtml,progressPoints,historySvg,historyMetrics}=require("../public/member-plan-view");
function snapshot(answers,date="2026-10-01") {
  const {inputs,...plan}=planHousehold(answers);
  return {createdAt:date,answers:inputs,plan};
}
const data={householdType:"just_me",income:[{label:"Example employer",amount:3000,frequency:"monthly"}],billsMonthly:1100,debts:[{name:"Example card",balance:1600,minimum:65,interestRate:20}],cashSavings:400};
test("persisted answer envelope supplies actual streams and account details",()=>{
  const s=snapshot(data);
  assert.match(moneyHtml({snapshot:s}),/Example employer/);
  assert.match(debtHtml({snapshot:s}),/Example card/);
  assert.match(debtHtml({snapshot:s}),/20% APR/);
  assert.doesNotMatch(moneyHtml({snapshot:s}),/>Add a paycheck</);
});
test("aggregate debt is not mistaken for no debt or a debt-free date",()=>{
  const s=snapshot({...data,debts:[],debtTotal:2000});
  const html=debtHtml({snapshot:s});
  assert.match(html,/\$2,000/);assert.match(html,/Your accounts are not/);
  assert.doesNotMatch(html,/No debts added|Debt-free/);
  assert.match(html,/data-go="debt-payoff"/);
});
test("unknown setup balances do not become real zeroes or invented net worth",()=>{
  const s=snapshot({...data,debts:[],cashSavings:0});
  const pts=progressPoints(s,s,[{month:"2026-11-01",debtTotal:null,savingsTotal:0}]);
  assert.equal(pts[0].debt,null);assert.equal(pts[0].net,null);
  assert.equal(pts[1].debt,null);assert.equal(pts[1].savings,0);assert.equal(pts[1].net,null);
});
test("same-month edits replace setup observations without a growth claim",()=>{
  const start=snapshot({...data,debts:[],cashSavings:0});
  const now=snapshot(data,"2026-10-02");
  const html=homeHtml({started:start,snapshot:now});
  assert.doesNotMatch(html,/Debt Up|Savings Up/);
  assert.match(html,/next recorded month/);
  assert.match(html,/Projected monthly surplus/);
});
test("missing months are not drawn as paid down or filled observations",()=>{
  const points=progressPoints(null,null,[{month:"2026-01-01",debtTotal:1000},{month:"2026-03-01",debtTotal:800}]);
  const metric=historyMetrics(points).find(x=>x.id==="debt");
  const html=historySvg(points,metric);
  assert.doesNotMatch(html,/chart-line-gap|chart-area|chart-line-solid/);
});

test("V3.1 preserves snapshot and reported side income as separate periods",()=>{
  const s=snapshot(data);
  const payload={snapshot:s,started:s,checkins:[{month:"2026-11-01",sideIncome:250,debtTotal:1600,savingsTotal:400}]};
  const html=moneyHtml(payload);
  assert.match(html,/side income \$0/);
  assert.match(html,/November 1, 2026/);
  assert.match(html,/side income \$250/);
  assert.match(html,/do not rewrite this snapshot plan/);
});

test("V3.1 gives surplus supporting metrics and singular contextual action count",()=>{
  const s=snapshot(data), html=homeHtml({snapshot:s,checkins:[]},{checkins:[]});
  assert.match(html,/v31-overview-metrics/);
  assert.match(html,/Planned income/);
  assert.match(html,/Debt payments/);
  assert.match(html,/1 action</);
  assert.doesNotMatch(html,/1 actions/);
  assert.equal((html.match(/data-section-go="progress"/g)||[]).length,0);
});
