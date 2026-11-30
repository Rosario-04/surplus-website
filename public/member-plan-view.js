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
    const checkins = options && options.checkins;
    const nudge = Array.isArray(checkins) && checkinDue(checkins, options && options.now)
      ? `<div class="snapshot-banner"><div><strong>This month's check-in</strong><p>About 2 minutes. Debt left, cash savings, and side income for this month.</p></div><button class="btn btn-primary" type="button" data-open-progress>Start</button></div>`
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
    const dots = key => points.map((point, index) => `<circle cx="${x(index).toFixed(1)}" cy="${y(point[key]).toFixed(1)}" r="3.5" fill="${key === "debt" ? "#c47b7b" : "#c4a15a"}"><title>${escapeHtml(point.label)} ${key === "debt" ? "debt" : "net worth"} ${escapeHtml(formatMoney(point[key]))}</title></circle>`).join("");
    const labels = points.map((point, index) => `<text x="${x(index).toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="currentColor" font-size="12">${escapeHtml(point.label.split(" ")[0].slice(0, 3))}</text>`).join("");
    const summary = points.map(point => `${point.label}: debt ${formatMoney(point.debt)}, net worth ${formatMoney(point.net)}`).join(". ");
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Debt and net worth over time. ${escapeHtml(summary)}">
      <title>Debt and net worth over time</title>
      <path d="${path("debt")}" fill="none" stroke="#c47b7b" stroke-width="2.5"></path>
      <path d="${path("net")}" fill="none" stroke="#c4a15a" stroke-width="2.5"></path>
      ${dots("debt")}${dots("net")}${labels}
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

  function progressHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    const started = payload && (payload.started || payload.snapshot);
    const checkins = payload && payload.checkins;
    if (!Array.isArray(checkins)) {
      const message = payload && payload.checkinsError || "Your check-ins could not be loaded. Nothing was changed.";
      return `<p class="snapshot-error">${escapeHtml(message)}</p><button class="btn btn-primary" type="button" data-retry-checkins>Try again</button>`;
    }
    if (!snapshot || !snapshot.plan) {
      return `<section class="my-plan-empty"><h2>Check in after your snapshot.</h2><p>The first snapshot is month zero. Take it, then this page can show debt and net worth over time.</p><button class="btn btn-primary" type="button" data-snapshot-start>Start the snapshot</button></section>`;
    }
    const now = options && options.now || new Date();
    const month = monthKey(now);
    const previous = latestCheckin(checkins);
    const point = applyCheckins(snapshotPoint(snapshot), checkins);
    const value = (field, fallback) => {
      if (previous && previous[field] != null) return previous[field];
      return fallback;
    };
    const points = progressPoints(started, snapshot, checkins);
    const reached = milestones(started, snapshot, checkins);
    const rows = points.map(pointRow => `<tr><th scope="row">${escapeHtml(pointRow.label)}</th><td class="num">${money(pointRow.debt)}</td><td class="num">${money(pointRow.savings)}</td><td class="num">${money(pointRow.net)}</td></tr>`).join("");
    return `<section class="my-plan-block">
      <h2>This month</h2>
      <p class="snapshot-note">${escapeHtml(dateLabel(month))}. Amounts are for this month, not the year. The boxes start with your last numbers.</p>
      <form id="checkinForm" class="checkin-form">
        <input type="hidden" name="month" value="${escapeHtml(month)}">
        <label>Debt still owed<input class="snapshot-input" name="debtTotal" inputmode="decimal" value="${escapeHtml(value("debtTotal", point.debt))}"></label>
        <label>Cash savings<input class="snapshot-input" name="savingsTotal" inputmode="decimal" value="${escapeHtml(value("savingsTotal", point.savings))}"></label>
        <label>Side income this month<input class="snapshot-input" name="sideIncome" inputmode="decimal" value="${escapeHtml(value("sideIncome", point.side))}"></label>
        <label>Take-home this month, if you want<input class="snapshot-input" name="takeHome" inputmode="decimal" value="${escapeHtml(value("takeHome", ""))}" placeholder="Optional"></label>
        <label class="checkin-wide">One win, if you want<textarea class="snapshot-input" name="win" maxlength="280" placeholder="Optional">${escapeHtml(previous && previous.win || "")}</textarea></label>
        <label class="snapshot-check checkin-wide"><input type="checkbox" name="shareWin"${previous && previous.shareWin ? " checked" : ""}> Save this win with the check-in</label>
        <p class="snapshot-error" id="checkinError" hidden></p>
        <button class="btn btn-primary" type="submit">Save this month</button>
      </form>
    </section>
    <section class="my-plan-block">
      <h2>Debt and net worth</h2>
      <p class="snapshot-note">Net worth here is cash savings minus debt. The line connects the months you check in. A skipped month is not a penalty.</p>
      <div class="snapshot-chart">${lineChart(points)}
        <ul class="snapshot-legend"><li><i style="background:#c47b7b"></i>Debt</li><li><i style="background:#c4a15a"></i>Net worth</li></ul>
      </div>
      ${sheet("The numbers", `<table class="snapshot-table"><caption>Debt, savings, and net worth by month</caption><thead><tr><th>Month</th><th class="num">Debt</th><th class="num">Savings</th><th class="num">Net worth</th></tr></thead><tbody>${rows}</tbody></table>`)}
    </section>
    <section class="my-plan-block">
      <h2>Milestones</h2>
      <div class="snapshot-cards snapshot-cards-3">${reached.map(item => `<article class="snapshot-card${item.done ? " good" : ""}"><span>${item.done ? "Reached" : "Not yet"}</span><strong>${escapeHtml(item.title)}</strong><p class="snapshot-note">${escapeHtml(item.detail)}</p></article>`).join("")}</div>
    </section>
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
