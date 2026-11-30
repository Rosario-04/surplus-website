"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SurplusPlanView = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const CHECKS = { weekly: 4.33, biweekly: 2.17, semimonthly: 2, monthly: 1, varies: 1 };
  const SLICE_COLORS = ["#c4a15a", "#d7c4a1", "#7f9a78", "#efe2b8", "#8d8880"];

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatMoney(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return "$0";
    const negative = number < 0;
    const rounded = Math.round(Math.abs(number) * 100) / 100;
    const [whole, fraction] = rounded.toFixed(2).split(".");
    const body = `${Number(whole).toLocaleString("en-US")}${fraction === "00" ? "" : `.${fraction}`}`;
    return `${negative ? "-$" : "$"}${body}`;
  }

  function money(value) {
    return escapeHtml(formatMoney(value));
  }

  function sum(items, read) {
    return items.reduce((total, item) => total + (Number(read(item)) || 0), 0);
  }

  function cashTotal(answers) {
    const cash = answers && answers.cashSavings;
    if (!cash || typeof cash !== "object") return 0;
    return (Number(cash.me) || 0) + (Number(cash.partner) || 0) + (Number(cash.shared) || 0);
  }

  function debtTotal(plan) {
    const items = plan && plan.household && plan.household.debts && plan.household.debts.items;
    return sum(items || [], item => item.balance);
  }

  function sideIncome(plan) {
    const monthly = plan && plan.household && plan.household.monthly;
    return Number(monthly && monthly.sideIncome) || 0;
  }

  function snapshotPoint(snapshot) {
    const plan = snapshot && snapshot.plan || {};
    return {
      debt: debtTotal(plan),
      savings: cashTotal(snapshot && snapshot.answers),
      side: sideIncome(plan),
      stage: plan.household && plan.household.stage ? plan.household.stage.number : null,
      at: snapshot && snapshot.createdAt || ""
    };
  }

  function applyCheckins(point, checkins) {
    const latest = (checkins || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month))).pop();
    if (!latest) return point;
    return {
      debt: latest.debtTotal == null ? point.debt : Number(latest.debtTotal),
      savings: latest.savingsTotal == null ? point.savings : Number(latest.savingsTotal),
      side: latest.sideIncome == null ? point.side : Number(latest.sideIncome),
      stage: point.stage,
      at: latest.month || point.at
    };
  }

  function comparison(startedSnapshot, currentSnapshot, checkins) {
    const start = snapshotPoint(startedSnapshot || currentSnapshot);
    const current = applyCheckins(snapshotPoint(currentSnapshot || startedSnapshot), checkins);
    return {
      start,
      current,
      debtDown: start.debt - current.debt,
      savingsUp: current.savings - start.savings,
      sideUp: current.side - start.side
    };
  }

  function checksEachMonth(streams) {
    const income = sum(streams, stream => stream.monthly);
    if (income <= 0) return CHECKS[streams[0] && streams[0].frequency] || 1;
    return sum(streams, stream => (Number(stream.monthly) || 0) * (CHECKS[stream.frequency] || 1)) / income;
  }

  function sheet(title, table) {
    return `<section class="snapshot-sheet"><h3>${escapeHtml(title)}</h3><div class="snapshot-table-wrap">${table}</div></section>`;
  }

  function statCard(label, value, tone) {
    return `<article class="snapshot-card${tone ? ` ${tone}` : ""}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`;
  }

  function splitRows(household) {
    const monthly = household.monthly || {};
    const goal = (Number(household.goalAmount) || 0) + (Number(household.extraToGoal) || 0);
    return [
      ["Bills", Number(monthly.mustPay) || 0],
      ["Debt payments", Number(monthly.debtMinimums) || 0],
      ["Set-asides", Number(monthly.setAsides) || 0],
      ["Goal", goal],
      ["Yours to spend", Number(household.spendingAmount) || 0]
    ];
  }

  function moneyChart(rows) {
    const slices = rows.filter(row => row[1] > 0);
    const total = sum(slices, row => row[1]);
    const label = slices.map(row => `${row[0]} ${formatMoney(row[1])}`).join(", ") || "No money assigned yet";
    const radius = 36;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const rings = total > 0 ? slices.map((row, index) => {
      const length = row[1] / total * circumference;
      const circle = `<circle r="${radius}" cx="56" cy="56" fill="none" stroke="${SLICE_COLORS[index % SLICE_COLORS.length]}" stroke-width="14" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}"></circle>`;
      offset += length;
      return circle;
    }).join("") : `<circle r="${radius}" cx="56" cy="56" fill="none" stroke="#3a3834" stroke-width="14"></circle>`;
    const legend = slices.map((row, index) => `<li><i style="background:${SLICE_COLORS[index % SLICE_COLORS.length]}"></i>${escapeHtml(row[0])}<b>${money(row[1])}</b></li>`).join("");
    return `<section class="snapshot-chart"><h3>Where the month goes</h3>
      <div class="snapshot-donut">
        <svg viewBox="0 0 112 112" role="img" aria-label="Where the monthly money goes: ${escapeHtml(label)}"><title>Where the monthly money goes</title><g transform="rotate(-90 56 56)">${rings}</g></svg>
        <ul class="snapshot-legend">${legend || "<li>Nothing to chart yet</li>"}</ul>
      </div>
    </section>`;
  }

  function coupleChart(plan) {
    if (plan.householdType !== "with_partner" || !plan.people || !plan.people.partner) return "";
    const owed = person => (Number(person.owes && person.owes.balance) || 0) + (Number(person.owes && person.owes.sharedBalance) || 0);
    const values = [
      ["You", Number(plan.people.me && plan.people.me.bringsIn && plan.people.me.bringsIn.monthly) || 0, owed(plan.people.me || {})],
      ["Partner", Number(plan.people.partner.bringsIn && plan.people.partner.bringsIn.monthly) || 0, owed(plan.people.partner)]
    ];
    const max = Math.max(1, ...values.flatMap(row => [row[1], row[2]]));
    const height = value => Math.max(value > 0 ? 3 : 0, value / max * 72);
    const bars = values.map((row, index) => {
      const x = 28 + index * 110;
      const incomeH = height(row[1]);
      const debtH = height(row[2]);
      return `<text x="${x + 20}" y="102" text-anchor="middle" fill="currentColor" font-size="11">${escapeHtml(row[0])}</text>
        <rect x="${x}" y="${88 - incomeH}" width="16" height="${incomeH}" fill="#c4a15a" rx="2"><title>${escapeHtml(row[0])} income ${money(row[1])}</title></rect>
        <rect x="${x + 22}" y="${88 - debtH}" width="16" height="${debtH}" fill="#c47b7b" rx="2"><title>${escapeHtml(row[0])} debt ${money(row[2])}</title></rect>`;
    }).join("");
    const summary = values.map(row => `${row[0]} income ${formatMoney(row[1])}, debt ${formatMoney(row[2])}`).join(". ");
    return `<section class="snapshot-chart"><h3>Income and debt</h3>
      <svg viewBox="0 0 240 112" role="img" aria-label="Income and debt by person. ${escapeHtml(summary)}"><title>Income and debt by person</title>${bars}</svg>
      <ul class="snapshot-legend"><li><i style="background:#c4a15a"></i>Income</li><li><i style="background:#c47b7b"></i>Debt</li></ul>
    </section>`;
  }

  function planSection(plan) {
    const household = plan.household || {};
    const monthly = household.monthly || {};
    const yearly = household.yearly || {};
    const streams = household.streams || [];
    const slow = Number(household.slowMonthNumber) || 0;
    const rows = splitRows(household);
    const checks = checksEachMonth(streams);
    const sameFrequency = streams.length > 0 && streams.every(stream => stream.frequency === streams[0].frequency);
    const withPartner = plan.householdType === "with_partner" && plan.people && plan.people.partner;
    const splitBody = rows.map(([label, amount]) => `<tr>
      <th scope="row">${escapeHtml(label)}</th>
      <td class="num">${money(amount / (checks || 1))}</td>
      <td class="num">${money(amount)}</td>
      <td class="num">${money(amount * 12)}</td>
    </tr>`).join("");
    const splitTotal = sum(rows, row => row[1]);
    const yearlyRows = [
      ["Must-pay bills", yearly.mustPay],
      ["Debt payments", yearly.debtMinimums],
      ["Set-asides", yearly.setAsides],
      ["Slow-month number", yearly.slowMonthNumber],
      ["Side income", yearly.sideIncome]
    ];
    const people = peopleTable(plan, withPartner, monthly, rows);
    return `<section class="my-plan-block" id="myPlanCard">
      <h2>Your plan</h2>
      <div class="snapshot-cards">
        ${statCard("Monthly income", formatMoney(monthly.takeHome))}
        ${statCard("Monthly bills", formatMoney(monthly.mustPay))}
        ${statCard("Slow-month number", formatMoney(slow), slow < 0 ? "bad" : "good")}
        ${statCard("Total debt", formatMoney(debtTotal(plan)))}
        ${statCard(`Stage ${household.stage && household.stage.number || ""}`, household.stage && household.stage.name || "Not set", "stage")}
      </div>
      ${household.note ? `<p class="snapshot-note">${escapeHtml(household.note)}</p>` : ""}
      <div class="snapshot-charts">
        ${moneyChart(rows)}
        ${coupleChart(plan)}
      </div>
      ${sheet("Paycheck split", `<table class="snapshot-table">
        <caption>Where each paycheck goes${sameFrequency ? "" : ". Per paycheck is averaged because the paychecks come on different schedules."}</caption>
        <thead><tr><th>Bucket</th><th class="num">Per paycheck</th><th class="num">Monthly</th><th class="num">Yearly</th></tr></thead>
        <tbody>${splitBody}</tbody>
        <tfoot><tr><th scope="row">Total</th><td class="num">${money(splitTotal / (checks || 1))}</td><td class="num">${money(splitTotal)}</td><td class="num">${money(splitTotal * 12)}</td></tr></tfoot>
      </table>`)}
      ${sheet("Over a year", `<table class="snapshot-table">
        <caption>Yearly totals calculated from the monthly plan</caption>
        <thead><tr><th>Item</th><th class="num">Yearly</th></tr></thead>
        <tbody>${yearlyRows.map(([label, amount]) => `<tr><th scope="row">${escapeHtml(label)}</th><td class="num">${money(amount)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><th scope="row">Total take-home</th><td class="num">${money(yearly.takeHome)}</td></tr></tfoot>
      </table>`)}
      ${people}
    </section>`;
  }

  function peopleTable(plan, withPartner, monthly, rows) {
    const me = plan.people && plan.people.me;
    if (!me) return "";
    const cell = person => ({
      income: person && person.bringsIn ? person.bringsIn.monthly : 0,
      bills: person && person.bills ? person.bills.monthly : 0,
      debt: person && person.owes ? Number(person.owes.balance) || 0 : 0,
      goal: person ? person.goalMoney : 0,
      spend: person ? person.spendingMoney : 0
    });
    const mine = cell(me);
    const theirs = cell(withPartner ? plan.people.partner : null);
    const goal = rows.find(row => row[0] === "Goal");
    const lines = [
      ["Monthly income", mine.income, theirs.income, monthly.takeHome],
      ["Bills", mine.bills, theirs.bills, monthly.mustPay],
      ["Debt", mine.debt, theirs.debt, debtTotal(plan)],
      ["Goal money", mine.goal, theirs.goal, goal ? goal[1] : 0],
      ["Yours to spend", mine.spend, theirs.spend, plan.household && plan.household.spendingAmount]
    ];
    return sheet("Each person", `<table class="snapshot-table">
      <caption>You, your partner, and the household</caption>
      <thead><tr><th></th><th class="num">You</th>${withPartner ? `<th class="num">Partner</th>` : ""}<th class="num">Household</th></tr></thead>
      <tbody>${lines.map(row => `<tr><th scope="row">${escapeHtml(row[0])}</th><td class="num">${money(row[1])}</td>${withPartner ? `<td class="num">${money(row[2])}</td>` : ""}<td class="num">${money(row[3])}</td></tr>`).join("")}</tbody>
    </table>`);
  }

  function changeLabel(delta, noun) {
    if (!delta) return "No change";
    const direction = delta > 0 ? "Up" : "Down";
    return `${direction} ${formatMoney(Math.abs(delta))}${noun || ""}`;
  }

  function sinceSection(startedSnapshot, currentSnapshot, checkins) {
    const change = comparison(startedSnapshot, currentSnapshot, checkins);
    const when = dateLabel(change.start.at);
    return `<section class="my-plan-block" id="sinceJoined">
      <h2>Since you joined</h2>
      <div class="snapshot-cards snapshot-cards-3">
        ${statCard("Debt", changeLabel(-change.debtDown, ""), change.debtDown > 0 ? "good" : change.debtDown < 0 ? "bad" : "")}
        ${statCard("Savings", changeLabel(change.savingsUp, ""), change.savingsUp > 0 ? "good" : change.savingsUp < 0 ? "bad" : "")}
        ${statCard("Side income", change.sideUp ? changeLabel(change.sideUp, " a month") : `${formatMoney(change.current.side)} a month`, change.sideUp > 0 ? "good" : "")}
      </div>
      <p class="snapshot-note">${when ? `Compared with your first snapshot on ${escapeHtml(when)}.` : "Compared with your first snapshot."} Debt down is good. Savings up is good.</p>
    </section>`;
  }

  function dateLabel(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return "";
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return `${names[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}`;
  }

  function moveList(moves, done, who) {
    return (moves || []).map((move, index) => {
      const id = `${who ? `${who}:` : ""}${move.id || `move-${index + 1}`}`;
      const finished = done && done[id];
      return `<article class="snapshot-move${finished ? " done" : ""}">
        <strong>${index + 1}. ${escapeHtml(move.title)}</strong>
        <p>${escapeHtml(move.detail)}</p>
        <button type="button" data-mark-move="${escapeHtml(id)}">${finished ? "Done this week" : "Mark done"}</button>
      </article>`;
    }).join("");
  }

  function movesSection(plan, done) {
    if (plan.follows === "each-person" && plan.people) {
      const groups = ["me", "partner"].filter(who => plan.people[who] && plan.people[who].plan).map(who => {
        const person = plan.people[who];
        return `<h3>${escapeHtml(person.label)}</h3><div class="snapshot-move-row">${moveList(person.plan.moves, done, who)}</div>`;
      }).join("");
      return `<section class="my-plan-block" id="weekMoves"><h2>This week's 3 moves</h2><p class="snapshot-note">Each person has their own 3 moves. Marking one done stays on this device until next week.</p>${groups}</section>`;
    }
    const moves = plan.household && plan.household.moves || [];
    return `<section class="my-plan-block" id="weekMoves">
      <h2>This week's 3 moves</h2>
      <p class="snapshot-note">One line each. Mark it done when you finish it. The marks reset next week.</p>
      <div class="snapshot-move-row">${moveList(moves, done)}</div>
    </section>`;
  }

  function emptyHtml() {
    return `<section class="my-plan-block my-plan-empty">
      <h2>Your plan starts with a snapshot.</h2>
      <p>It takes about 5 minutes. Rough monthly numbers are fine. You'll see your stage, how each paycheck is split, and this week's 3 moves.</p>
      <button class="btn btn-primary" type="button" data-snapshot-start>Start the snapshot</button>
    </section>`;
  }

  function homeHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    if (!snapshot || !snapshot.plan || !snapshot.plan.household) return emptyHtml();
    const plan = snapshot.plan;
    const started = payload.started || snapshot;
    return `${planSection(plan)}${sinceSection(started, snapshot, options && options.checkins)}${movesSection(plan, options && options.done)}
      <p class="snapshot-disclaimer">${escapeHtml(plan.disclaimer || "This is an educational plan, not financial, tax, or credit advice.")}</p>`;
  }

  function checkinsThisMonth(activeIds, rows) {
    const active = new Set(activeIds || []);
    const seen = new Set();
    (rows || []).forEach(row => {
      const id = row && (row.member_id || row.memberId);
      if (id && active.has(id)) seen.add(id);
    });
    return seen.size;
  }

  return {
    formatMoney,
    comparison,
    homeHtml,
    emptyHtml,
    checkinsThisMonth,
    snapshotPoint
  };
});
