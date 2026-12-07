"use strict";

const fs = require("fs");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const ai = require("../public/member-ai-fill");
const { SAMPLE_CHECKIN_PASTE } = require("./fixtures/ai-fill-sample");

test("a valid JSON check-in is accepted", () => {
  const parsed = ai.parseAiPaste(JSON.stringify({
    debtTotal: 1500,
    savingsTotal: 200,
    sideIncome: 0,
    takeHome: 3200,
    win: "Paid the card.",
    shareWin: true
  }));
  assert.equal(parsed.ok, true);
  const review = ai.reviewFill("checkin", parsed.value);
  assert.equal(review.ok, true);
  assert.equal(review.value.debtTotal, 1500);
  assert.equal(review.value.savingsTotal, 200);
  assert.equal(review.value.sideIncome, 0);
  assert.equal(review.value.takeHome, 3200);
  assert.equal(review.value.win, "Paid the card.");
  assert.equal(review.value.shareWin, true);
  assert.equal(review.rows.every(row => row.status === "filled"), true);
});

test("JSON wrapped in extra prose is extracted from the json block", () => {
  const parsed = ai.parseAiPaste("Sure, here you go.\n\n```json\n{\"debtTotal\": 40, \"savingsTotal\": 10}\n```\nI was unsure about side income.");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.debtTotal, 40);
  const review = ai.reviewFill("checkin", parsed.value);
  assert.equal(review.value.debtTotal, 40);
  assert.equal(review.rows.find(row => row.path === "sideIncome").note, ai.MISSING);
});

test("dollar signs, commas, and numeric strings are read as numbers", () => {
  const parsed = ai.parseAiPaste("{\"debtTotal\": \"$1,500.50\", \"savingsTotal\": \"2000\", \"sideIncome\": \"$0\"}");
  assert.equal(parsed.ok, true);
  const review = ai.reviewFill("checkin", parsed.value);
  assert.equal(review.ok, true);
  assert.equal(review.value.debtTotal, 1500.5);
  assert.equal(review.value.savingsTotal, 2000);
  assert.equal(review.value.sideIncome, 0);
});

test("missing fields stay empty and are marked for the member", () => {
  const review = ai.reviewFill("checkin", { debtTotal: 80 });
  assert.equal(review.ok, true);
  assert.equal(review.value.debtTotal, 80);
  ["savingsTotal", "sideIncome", "takeHome", "win", "shareWin"].forEach(pathName => {
    const row = review.rows.find(item => item.path === pathName);
    assert.equal(row.status, "missing");
    assert.equal(row.note, "Not filled, add it yourself");
    assert.equal(review.value[pathName], null);
  });
});

test("bad values are rejected and suspicious values are highlighted", () => {
  const checkin = ai.reviewFill("checkin", {
    debtTotal: "-20",
    savingsTotal: "$2,500,000",
    sideIncome: "nope",
    takeHome: 1500,
    win: "Account 123456789012",
    shareWin: "maybe"
  });
  assert.equal(checkin.ok, false);
  assert.equal(checkin.rows.find(row => row.path === "debtTotal").status, "rejected");
  assert.equal(checkin.value.debtTotal, null);
  assert.equal(checkin.rows.find(row => row.path === "savingsTotal").status, "suspicious");
  assert.match(checkin.rows.find(row => row.path === "savingsTotal").note, /\$1,000,000/);
  assert.equal(checkin.rows.find(row => row.path === "sideIncome").status, "rejected");
  assert.equal(checkin.rows.find(row => row.path === "win").status, "rejected");
  assert.match(checkin.rows.find(row => row.path === "win").note, /account numbers/i);
  assert.equal(checkin.rows.find(row => row.path === "shareWin").status, "rejected");

  const snapshot = ai.reviewFill("snapshot", {
    householdType: "cousin",
    income: [{ label: "Job", who: "cousin", amount: "$1,200", frequency: "every week", changesALot: false }],
    debts: [{ name: "Card", who: "shared", balance: 400, minimum: 40, interestRate: "140%", card: true }]
  });
  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.rows.find(row => row.path === "householdType").status, "rejected");
  assert.equal(snapshot.rows.find(row => row.path === "income.0.who").status, "rejected");
  assert.equal(snapshot.rows.find(row => row.path === "income.0.amount").status, "filled");
  assert.equal(snapshot.value.income[0].amount, 1200);
  assert.equal(snapshot.value.income[0].frequency, "weekly");
  assert.equal(snapshot.rows.find(row => row.path === "debts.0.interestRate").status, "rejected");
  assert.match(snapshot.rows.find(row => row.path === "debts.0.interestRate").note, /0 to 100/);
  assert.equal(snapshot.rows.find(row => row.path === "debts.0.who").status, "filled");
  assert.equal(snapshot.value.debts[0].who, "shared");
});

test("the sample paste is labeled sample and flags a huge balance", () => {
  const parsed = ai.parseAiPaste(SAMPLE_CHECKIN_PASTE);
  assert.equal(parsed.ok, true);
  const review = ai.reviewFill("checkin", parsed.value);
  assert.equal(review.ok, true);
  assert.match(review.value.win, /SAMPLE/);
  assert.equal(review.rows.find(row => row.path === "debtTotal").status, "suspicious");
  assert.equal(review.rows.find(row => row.path === "takeHome").note, ai.MISSING);
  assert.equal(review.value.savingsTotal, 1234);
  assert.equal(review.value.sideIncome, 0);
  assert.equal(review.value.shareWin, false);
});

test("an unreadable paste fails closed", () => {
  assert.equal(ai.parseAiPaste("I could not find any numbers.").ok, false);
  assert.equal(ai.parseAiPaste("```json\nnot json\n```").ok, false);
  const error = ai.parseAiPaste("").error;
  assert.match(error, /could not be read/i);
  assert.match(error, /what ChatGPT or Grok gave you/i);
  assert.doesNotMatch(error, /json/i);
});

test("the review shows currency and percents, and still accepts $ , and %", () => {
  const checkin = ai.reviewFill("checkin", { debtTotal: 2500000, savingsTotal: 1250.5, sideIncome: 0 });
  const html = ai.reviewHtml(checkin);
  assert.match(html, /\$2,500,000/);
  assert.match(html, /\$1,250\.50/);
  assert.match(html, /\$0/);
  const again = ai.reviewFill("checkin", { debtTotal: "$2,500,000", savingsTotal: "$1,250.50" });
  assert.equal(again.value.debtTotal, 2500000);
  assert.equal(again.value.savingsTotal, 1250.5);
  const snapshot = ai.reviewFill("snapshot", {
    debts: [{ name: "Card", who: "me", balance: 4200, minimum: 110.5, interestRate: 24.99, card: true }]
  });
  const debtHtml = ai.reviewHtml(snapshot);
  assert.match(debtHtml, /\$4,200/);
  assert.match(debtHtml, /\$110\.50/);
  assert.match(debtHtml, /24\.99%/);
  const reread = ai.reviewFill("snapshot", {
    debts: [{ interestRate: "24.99%", balance: "$4,200", minimum: "$110.50", who: "mine", name: "Card", card: "yes" }]
  });
  assert.equal(reread.value.debts[0].interestRate, 24.99);
  assert.equal(reread.value.debts[0].balance, 4200);
  assert.equal(reread.value.debts[0].minimum, 110.5);
});

test("the prompt and schema use the real check-in and snapshot fields", () => {
  const checkin = ai.buildPrompt("checkin");
  const snapshot = ai.buildPrompt("snapshot");
  assert.match(checkin, /monthly money check-in/);
  assert.match(checkin, /Never guess/);
  assert.match(checkin, /Use null/);
  assert.match(checkin, /account numbers/);
  assert.match(checkin, /```json/);
  ["debtTotal", "savingsTotal", "sideIncome", "takeHome", "win", "shareWin"].forEach(key => {
    assert.match(checkin, new RegExp(key));
    assert.ok(ai.CHECKIN_JSON_SCHEMA.properties[key]);
  });
  assert.deepEqual(ai.CHECKIN_JSON_SCHEMA.required, ["debtTotal", "savingsTotal", "sideIncome", "takeHome", "win", "shareWin"]);
  ["householdType", "moneySplit", "income", "billsMonthly", "debtTotal", "debts", "setAsidesMonthly", "matchOffered", "matchFull"].forEach(key => {
    assert.match(snapshot, new RegExp(key));
    assert.ok(ai.SNAPSHOT_JSON_SCHEMA.properties[key]);
  });
  assert.match(snapshot, /take-home each paycheck/);
  assert.match(snapshot, /"partner", or "shared"/);
  assert.match(snapshot, /APR from 0 to 100/);
  assert.equal(ai.assistantUrl("grok", checkin), "https://grok.com/");
  const chatgpt = ai.assistantUrl("chatgpt", checkin);
  if (chatgpt.includes("?q=")) {
    const encoded = chatgpt.slice("https://chatgpt.com/?q=".length);
    assert.ok(encoded.length <= 1800);
    assert.equal(decodeURIComponent(encoded), checkin);
  } else {
    assert.equal(chatgpt, "https://chatgpt.com/");
  }
  assert.equal(ai.assistantUrl("chatgpt", "x".repeat(2000)), "https://chatgpt.com/");
});

test("the helper does not store the paste and the buttons are on the check-in and snapshot", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "public", "member-ai-fill.js"), "utf8");
  assert.doesNotMatch(source, /localStorage|sessionStorage/);
  const page = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  assert.match(page, /Surplus never sees your bank login/);
  const sheet = page.slice(page.indexOf('id="aiFillSheet"'), page.indexOf("MONEY SNAPSHOT"));
  assert.doesNotMatch(sheet, /json/i);
  assert.match(sheet, /Paste what ChatGPT or Grok gave you/);
  assert.match(sheet, /Paste the AI's answer/);
  assert.match(page, /id="aiFillSheet"/);
  assert.match(page, /data-ai-copy/);
  assert.match(page, /Open ChatGPT/);
  assert.match(page, /Open Grok/);
  const view = fs.readFileSync(path.join(__dirname, "..", "public", "member-plan-view.js"), "utf8");
  assert.match(view, /data-ai-fill="checkin"/);
  assert.match(view, /data-ai-fill="snapshot"/);
  const snapshot = fs.readFileSync(path.join(__dirname, "..", "public", "member-snapshot.js"), "utf8");
  assert.match(snapshot, /data-ai-fill="snapshot"/);
  assert.match(snapshot, /function applyAiDraft/);
  assert.doesNotMatch(snapshot.slice(snapshot.indexOf("function applyAiDraft"), snapshot.indexOf("function onClick")), /scheduleSave|saveAccount|localStorage/);
});
