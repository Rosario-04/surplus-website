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
    return `<section class="snapshot-sheet"><h3>${escapeHtml(title)}</h3><p class="table-scroll-hint">Swipe sideways for every column.</p><div class="snapshot-table-wrap">${table}</div></section>`;
  }

  function statCard(label, value, tone, count) {
    const numeric = Number(count);
    const countAttr = Number.isFinite(numeric) ? ` data-count="${numeric}"` : "";
    return `<article class="snapshot-card${tone ? ` ${tone}` : ""}"><span>${escapeHtml(label)}</span><strong${countAttr}>${escapeHtml(value)}</strong></article>`;
  }

  function gradient(id, from, to) {
    return `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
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
    const stops = [["#f3e6c0", "#b99a55"], ["#f4ecdc", "#c9b48a"], ["#d9e7d4", "#6f8f68"], ["#f8f3e2", "#d9c7a4"], ["#e6e2dc", "#8d8880"]];
    const radius = 36;
    let offset = 0;
    const defs = slices.map((row, index) => gradient(`planSlice${index}`, stops[index % stops.length][0], stops[index % stops.length][1])).join("");
    const rings = total > 0 ? slices.map((row, index) => {
      const length = row[1] / total * 100;
      const tip = `${row[0]} ${formatMoney(row[1])}`;
      const circle = `<circle class="chart-seg chart-dot" pathLength="100" r="${radius}" cx="56" cy="56" fill="none" stroke="url(#planSlice${index})" stroke-width="16" stroke-dasharray="${length} ${100 - length}" stroke-dashoffset="${-offset}" data-tip="${escapeHtml(tip)}" tabindex="0"><title>${escapeHtml(tip)}</title></circle>`;
      offset += length;
      return circle;
    }).join("") : `<circle r="${radius}" cx="56" cy="56" fill="none" stroke="currentColor" stroke-opacity="0.2" stroke-width="16"></circle>`;
    const legend = slices.map((row, index) => `<li><i style="background:${SLICE_COLORS[index % SLICE_COLORS.length]}"></i><span>${escapeHtml(row[0])}</span><b>${money(row[1])}</b></li>`).join("");
    return `<section class="snapshot-chart"><h3>Where the month goes</h3>
      <div class="snapshot-donut">
        <svg viewBox="0 0 112 112" role="img" aria-label="Where the monthly money goes: ${escapeHtml(label)}"><title>Where the monthly money goes</title><defs>${defs}</defs><g transform="rotate(-90 56 56)">${rings}</g></svg>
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
      const incomeTip = `${row[0]} income ${formatMoney(row[1])}`;
      const debtTip = `${row[0]} debt ${formatMoney(row[2])}`;
      return `<text x="${x + 22}" y="104" text-anchor="middle" fill="currentColor" font-size="11">${escapeHtml(row[0])}</text>
        <rect class="chart-bar chart-dot" x="${x}" y="${88 - incomeH}" width="18" height="${incomeH}" fill="url(#planIncomeBar)" rx="5" data-tip="${escapeHtml(incomeTip)}" tabindex="0"><title>${escapeHtml(incomeTip)}</title></rect>
        <rect class="chart-bar chart-dot" x="${x + 24}" y="${88 - debtH}" width="18" height="${debtH}" fill="url(#planDebtBar)" rx="5" data-tip="${escapeHtml(debtTip)}" tabindex="0"><title>${escapeHtml(debtTip)}</title></rect>`;
    }).join("");
    const summary = values.map(row => `${row[0]} income ${formatMoney(row[1])}, debt ${formatMoney(row[2])}`).join(". ");
    return `<section class="snapshot-chart"><h3>Income and debt</h3>
      <svg viewBox="0 0 240 116" role="img" aria-label="Income and debt by person. ${escapeHtml(summary)}"><title>Income and debt by person</title><defs>${gradient("planIncomeBar", "#f3e6c0", "#b99a55")}${gradient("planDebtBar", "#f0c8c8", "#c47b7b")}</defs>${bars}</svg>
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
    const stageNumber = household.stage && household.stage.number || "";
    const stageName = household.stage && household.stage.name || "Not set";
    const debt = debtTotal(plan);
    return `<section class="my-plan-block plan-reveal" id="myPlanCard">
      <div class="plan-hero-head">
        <div>
          <p class="plan-kicker">Household</p>
          <h2>Your plan</h2>
        </div>
        <p class="plan-stage-pill">Stage ${escapeHtml(String(stageNumber))} · ${escapeHtml(stageName)}</p>
      </div>
      <div class="plan-hero-number">
        <span>Slow-month number</span>
        <strong class="${slow < 0 ? "bad" : "good"}" data-count="${slow}">${money(slow)}</strong>
        <p>What's left in a slow month after bills, debt payments, and set-asides.</p>
      </div>
      <div class="snapshot-cards plan-stats">
        ${statCard("Monthly income", formatMoney(monthly.takeHome), "", monthly.takeHome)}
        ${statCard("Monthly bills", formatMoney(monthly.mustPay), "", monthly.mustPay)}
        ${statCard("Total debt", formatMoney(debt), "", debt)}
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
    return `<section class="my-plan-block plan-reveal" id="sinceJoined">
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
      return `<section class="my-plan-block plan-reveal" id="weekMoves"><h2>This week's 3 moves</h2><p class="snapshot-note">Each person has their own 3 moves. Marking one done stays on this device until next week.</p>${groups}</section>`;
    }
    const moves = plan.household && plan.household.moves || [];
    return `<section class="my-plan-block plan-reveal" id="weekMoves">
      <h2>This week's 3 moves</h2>
      <p class="snapshot-note">One line each. Mark it done when you finish it. The marks reset next week.</p>
      <div class="snapshot-move-row">${moveList(moves, done)}</div>
    </section>`;
  }

  function emptyHtml() {
    return `<section class="my-plan-block my-plan-empty plan-welcome">
      <p class="plan-kicker">Welcome</p>
      <h2>Your plan starts with a snapshot.</h2>
      <p>It takes about 5 minutes. Rough monthly numbers are fine. You'll see your stage, how each paycheck is split, and this week's 3 moves.</p>
      <ol class="plan-welcome-steps">
        <li><span>1</span>One paycheck, plus any other monthly income</li>
        <li><span>2</span>Bills and debts, tagged yours, your partner's, or shared</li>
        <li><span>3</span>Your stage, the paycheck split, and this week's 3 moves</li>
      </ol>
      <button class="btn btn-primary" type="button" data-snapshot-start>Start the snapshot</button>
    </section>`;
  }

  function homeHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    if (!snapshot || !snapshot.plan || !snapshot.plan.household) return emptyHtml();
    const plan = snapshot.plan;
    const started = payload.started || snapshot;
    const checkins = options && options.checkins;
    const nudge = Array.isArray(checkins) && checkinDue(checkins, options && options.now)
      ? `<div class="snapshot-banner plan-next"><div><strong>This month's check-in</strong><p>About 2 minutes. Debt left, cash savings, and side income for this month.</p></div><button class="btn btn-primary" type="button" data-open-progress>Start</button></div>`
      : "";
    return `${nudge}${planSection(plan)}${sinceSection(started, snapshot, checkins)}${movesSection(plan, options && options.done)}
      <p class="snapshot-disclaimer">${escapeHtml(plan.disclaimer || "This is an educational plan, not financial, tax, or credit advice.")}</p>`;
  }

  function monthKey(date) {
    const value = date || new Date();
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-01`;
  }

  function checkinDue(checkins, now) {
    const key = monthKey(now || new Date()).slice(0, 7);
    return !(checkins || []).some(row => String(row.month || "").startsWith(key));
  }

  function latestCheckin(checkins) {
    return (checkins || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month))).pop() || null;
  }

  function progressPoints(startedSnapshot, currentSnapshot, checkins) {
    const start = snapshotPoint(startedSnapshot || currentSnapshot);
    const byMonth = new Map();
    const startMonth = String(start.at || "").slice(0, 7);
    if (startMonth) {
      byMonth.set(startMonth, {
        sort: startMonth,
        label: dateLabel(`${startMonth}-01`) || "Start",
        debt: start.debt,
        savings: start.savings,
        net: start.savings - start.debt
      });
    }
    (checkins || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month))).forEach(row => {
      const key = String(row.month || "").slice(0, 7);
      if (!key) return;
      const previous = [...byMonth.values()].filter(point => point.sort < key).sort((a, b) => a.sort.localeCompare(b.sort)).pop() || start;
      const debt = row.debtTotal == null ? previous.debt : Number(row.debtTotal);
      const savings = row.savingsTotal == null ? previous.savings : Number(row.savingsTotal);
      byMonth.set(key, {
        sort: key,
        label: dateLabel(row.month) || row.month,
        debt,
        savings,
        net: savings - debt
      });
    });
    return [...byMonth.values()].sort((a, b) => a.sort.localeCompare(b.sort));
  }

  function lineChart(points) {
    const width = 360;
    const height = 190;
    const pad = 28;
    const values = points.flatMap(point => [point.debt, point.net]);
    const min = Math.min(0, ...values);
    const max = Math.max(1, ...values);
    const x = index => pad + (points.length === 1 ? (width - pad * 2) / 2 : index * (width - pad * 2) / (points.length - 1));
    const y = value => height - pad - ((value - min) / (max - min)) * (height - pad * 2);
    const path = key => points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(" ");
    const area = points.length > 1
      ? `${path("net")} L${x(points.length - 1).toFixed(1)},${(height - pad).toFixed(1)} L${x(0).toFixed(1)},${(height - pad).toFixed(1)} Z`
      : "";
    const dots = (key, color) => points.map((point, index) => {
      const name = key === "debt" ? "Debt" : "Net worth";
      const tip = `${point.label}: ${name} ${formatMoney(point[key])}`;
      return `<circle class="chart-dot" tabindex="0" cx="${x(index).toFixed(1)}" cy="${y(point[key]).toFixed(1)}" r="4" fill="${color}" data-tip="${escapeHtml(tip)}"><title>${escapeHtml(tip)}</title></circle>`;
    }).join("");
    const labels = points.map((point, index) => `<text x="${x(index).toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="currentColor" font-size="11">${escapeHtml(point.label.split(" ")[0].slice(0, 3))}</text>`).join("");
    const summary = points.map(point => `${point.label}: debt ${formatMoney(point.debt)}, net worth ${formatMoney(point.net)}`).join(". ");
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Debt and net worth over time. ${escapeHtml(summary)}">
      <title>Debt and net worth over time</title>
      <defs>
        ${gradient("planDebtStroke", "#f3d0d0", "#c47b7b")}
        ${gradient("planNetStroke", "#f3e6c0", "#b99a55")}
        <linearGradient id="planNetFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b99a55" stop-opacity="0.34"/><stop offset="1" stop-color="#b99a55" stop-opacity="0"/></linearGradient>
      </defs>
      <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" stroke="currentColor" stroke-opacity="0.16"></line>
      ${area ? `<path class="chart-area" d="${area}" fill="url(#planNetFill)" stroke="none"></path>` : ""}
      <path class="chart-line" pathLength="1" d="${path("debt")}" fill="none" stroke="url(#planDebtStroke)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></path>
      <path class="chart-line" pathLength="1" d="${path("net")}" fill="none" stroke="url(#planNetStroke)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="animation-delay:.12s"></path>
      ${dots("debt", "#c47b7b")}${dots("net", "#c4a15a")}${labels}
    </svg>`;
  }

  function milestones(startedSnapshot, currentSnapshot, checkins) {
    const change = comparison(startedSnapshot, currentSnapshot, checkins);
    const sideEver = Math.max(change.start.side, change.current.side, ...((checkins || []).map(row => Number(row.sideIncome) || 0)));
    const before = startedSnapshot && startedSnapshot.plan && startedSnapshot.plan.household && startedSnapshot.plan.household.debts && startedSnapshot.plan.household.debts.items || [];
    const now = currentSnapshot && currentSnapshot.plan && currentSnapshot.plan.household && currentSnapshot.plan.household.debts && currentSnapshot.plan.household.debts.items || [];
    const cleared = before.filter(debt => Number(debt.balance) > 0 && now.some(item => item.name === debt.name && item.who === debt.who && Number(item.balance) === 0));
    const debtFree = change.start.debt > 0 && change.current.debt <= 0;
    const stageUp = Number(change.current.stage) > Number(change.start.stage);
    return [
      { title: "First $1,000 cushion", done: change.current.savings >= 1000, detail: change.current.savings >= 1000 ? "Cash savings reached $1,000." : `Cash savings are ${formatMoney(change.current.savings)}.` },
      { title: "First side-job dollar", done: sideEver > 0, detail: sideEver > 0 ? "Side income showed up." : "No side income yet. $0 is a fine answer." },
      { title: debtFree ? "Debt paid off" : "A debt paid off", done: debtFree || cleared.length > 0, detail: debtFree ? "The debt total reached $0." : cleared.length ? `${cleared.map(debt => debt.name).join(", ")} reached $0.` : "Still carrying a balance." },
      { title: "Stage moved up", done: stageUp, detail: stageUp ? "The plan stage is higher than when you started." : "The stage is the same as your first snapshot." }
    ];
  }

  function readMonthlyAmount(raw) {
    const text = String(raw == null ? "" : raw).trim();
    if (!text) return { ok: true, value: null };
    const cleaned = text.replace(/[$,\s]/g, "");
    if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
      return { ok: false, error: "Use a monthly amount, like 1500 or $1,500." };
    }
    const value = Math.round(Number(cleaned) * 100) / 100;
    if (!Number.isFinite(value) || value > 99999999) {
      return { ok: false, error: "Use a monthly amount, like 1500 or $1,500." };
    }
    return { ok: true, value };
  }

  function checkinFields(previous, point) {
    const value = (field, fallback) => previous && previous[field] != null ? previous[field] : fallback;
    return [
      { name: "debtTotal", label: "Debt still owed", hint: "The total still owed. A rough number is fine.", value: value("debtTotal", point.debt) },
      { name: "savingsTotal", label: "Cash savings", hint: "Cash you can reach, including shared savings.", value: value("savingsTotal", point.savings) },
      { name: "sideIncome", label: "Side income this month", hint: "Only money that came in this month. $0 is a fine answer.", value: value("sideIncome", point.side) },
      { name: "takeHome", label: "Take-home this month, if you want", hint: "Optional. Leave it blank to skip it.", value: value("takeHome", ""), placeholder: "Optional" }
    ];
  }

  function checkinStep(index, total, field) {
    return `<div class="checkin-step" data-step="${index}">
      <p class="checkin-kicker">Step ${index + 1} of ${total}</p>
      <label>${escapeHtml(field.label)}<input class="snapshot-input" name="${field.name}" inputmode="decimal" enterkeyhint="next" autocomplete="off" value="${escapeHtml(field.value === "" || field.value == null ? "" : formatMoney(field.value))}"${field.placeholder ? ` placeholder="${field.placeholder}"` : ""}></label>
      <p class="checkin-hint">${escapeHtml(field.hint)}</p>
    </div>`;
  }

  function progressHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    const started = payload && (payload.started || payload.snapshot);
    const checkins = payload && payload.checkins;
    if (!Array.isArray(checkins)) {
      const message = payload && payload.checkinsError || "Your check-ins could not be loaded. Nothing was changed.";
      return `<section class="my-plan-block"><p class="snapshot-error">${escapeHtml(message)}</p><button class="btn btn-primary" type="button" data-retry-checkins>Try again</button></section>`;
    }
    if (!snapshot || !snapshot.plan) {
      return `<section class="my-plan-block my-plan-empty plan-welcome"><p class="plan-kicker">Welcome</p><h2>Check in after your snapshot.</h2><p>The first snapshot is month zero. Take it, then this page can show debt and net worth over time.</p><button class="btn btn-primary" type="button" data-snapshot-start>Start the snapshot</button></section>`;
    }
    const now = options && options.now || new Date();
    const month = monthKey(now);
    const previous = latestCheckin(checkins);
    const point = applyCheckins(snapshotPoint(snapshot), checkins);
    const points = progressPoints(started, snapshot, checkins);
    const reached = milestones(started, snapshot, checkins);
    const rows = points.map(pointRow => `<tr><th scope="row">${escapeHtml(pointRow.label)}</th><td class="num">${money(pointRow.debt)}</td><td class="num">${money(pointRow.savings)}</td><td class="num">${money(pointRow.net)}</td></tr>`).join("");
    const fields = checkinFields(previous, point);
    const totalSteps = fields.length + 2;
    const saved = !checkinDue(checkins, now);
    const celebrate = Boolean(options && options.celebrate && String(options.celebrate).slice(0, 7) === month.slice(0, 7));
    const savedLabel = (dateLabel(month) || "This month").replace(" 1,", "");
    const dots = [...fields.map(field => field.label), "One win, if you want", "Review"].map((label, index) => `<button type="button" data-checkin-dot="${index}" aria-label="${escapeHtml(label)}"></button>`).join("");
    const steps = fields.map((field, index) => checkinStep(index, totalSteps, field)).join("");
    return `<div class="plan-progress">
      <section class="my-plan-block plan-checkin">
        <div class="checkin-lead">
          <p class="plan-kicker">About 2 minutes</p>
          <h2>This month</h2>
          <p class="snapshot-note">${escapeHtml(dateLabel(month))}. Amounts are for this month, not the year. The boxes start with your last numbers.</p>
        </div>
        ${saved ? `<div class="checkin-complete${celebrate ? " is-celebrate" : ""}"><div class="checkin-check" aria-hidden="true">✓</div><div><h3>${escapeHtml(savedLabel)} is saved.</h3><p>Debt, savings, and side income are on the chart. You can update this month any time.</p></div></div>` : ""}
        <button class="btn btn-ghost" type="button" data-checkin-open${saved ? "" : " hidden"}>Update this month</button>
        <form id="checkinForm" class="checkin-form checkin-flow"${saved ? " hidden" : ""}>
          <input type="hidden" name="month" value="${escapeHtml(month)}">
          <div class="checkin-flow-bar">
            <div class="checkin-dots" role="group" aria-label="Check-in progress">${dots}</div>
            <button class="checkin-close" type="button" data-checkin-close>See the chart</button>
          </div>
          ${steps}
          <div class="checkin-step" data-step="${fields.length}">
            <p class="checkin-kicker">Step ${fields.length + 1} of ${totalSteps}</p>
            <label class="checkin-wide">One win, if you want<textarea class="snapshot-input" name="win" maxlength="280" placeholder="Optional">${escapeHtml(previous && previous.win || "")}</textarea></label>
            <label class="checkin-switch"><input type="checkbox" name="shareWin"${previous && previous.shareWin ? " checked" : ""}><span class="checkin-switch-ui" aria-hidden="true"></span><span>Save this win with the check-in</span></label>
            <p class="checkin-hint">Optional. A sentence is enough.</p>
          </div>
          <div class="checkin-step" data-step="${fields.length + 1}">
            <p class="checkin-kicker">Step ${totalSteps} of ${totalSteps}</p>
            <h3>Ready to save</h3>
            <dl class="checkin-review" data-checkin-review></dl>
            <p class="checkin-hint">This month's check-in is not a yearly total. You can change it later.</p>
          </div>
          <p class="checkin-autosave" id="checkinAutosave" aria-live="polite"></p>
          <p class="snapshot-error" id="checkinError" hidden></p>
          <div class="checkin-nav">
            <button class="btn btn-ghost" type="button" data-checkin-back hidden>Back</button>
            <button class="btn btn-primary" type="button" data-checkin-next>Continue</button>
            <button class="btn btn-primary" type="submit">Save this month</button>
          </div>
        </form>
      </section>
      <div class="plan-progress-side">
        <section class="my-plan-block plan-reveal">
          <h2>Debt and net worth</h2>
          <p class="snapshot-note">Net worth here is cash savings minus debt. The line connects the months you check in. A skipped month is not a penalty.</p>
          <div class="snapshot-chart">${lineChart(points)}
            <ul class="snapshot-legend"><li><i style="background:#c47b7b"></i>Debt</li><li><i style="background:#c4a15a"></i>Net worth</li></ul>
          </div>
          ${sheet("The numbers", `<table class="snapshot-table"><caption>Debt, savings, and net worth by month</caption><thead><tr><th>Month</th><th class="num">Debt</th><th class="num">Savings</th><th class="num">Net worth</th></tr></thead><tbody>${rows}</tbody></table>`)}
        </section>
        <section class="my-plan-block plan-reveal">
          <h2>Milestones</h2>
          <div class="snapshot-cards snapshot-cards-3">${reached.map(item => `<article class="snapshot-card milestone${item.done ? " good" : ""}"><span class="milestone-mark" aria-hidden="true"></span><span>${item.done ? "Reached" : "Not yet"}</span><strong>${escapeHtml(item.title)}</strong><p class="snapshot-note">${escapeHtml(item.detail)}</p></article>`).join("")}</div>
        </section>
      </div>
    </div>
    <p class="snapshot-disclaimer">This is an educational plan, not financial, tax, or credit advice.</p>`;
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
    progressHtml,
    readMonthlyAmount,
    milestones,
    progressPoints,
    checkinDue,
    checkinsThisMonth,
    snapshotPoint,
    monthKey
  };
});
