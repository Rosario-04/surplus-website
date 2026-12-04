"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SurplusPlanView = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const CHECKS = { weekly: 4.33, biweekly: 2.17, semimonthly: 2, monthly: 1, varies: 1 };
  const SLICE_COLORS = ["#c4a36a", "#e4d3a8", "#8d8880", "#9aaa96", "#5e5b56"];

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

  function moneyChart(rows, takeHome) {
    const slices = rows.filter(row => row[1] > 0);
    const total = sum(slices, row => row[1]);
    const label = slices.map(row => `${row[0]} ${formatMoney(row[1])}`).join(", ") || "No money assigned yet";
    const radius = 64;
    const stroke = 24;
    const gap = slices.length > 1 ? 1.7 : 0;
    let offset = 0;
    const rings = total > 0 ? slices.map((row, index) => {
      const share = row[1] / total * 100;
      const length = Math.max(share - gap, 0.6);
      const tip = `${row[0]} ${formatMoney(row[1])}`;
      const color = SLICE_COLORS[index % SLICE_COLORS.length];
      const circle = `<circle class="chart-seg" data-slice="${index}" pathLength="100" r="${radius}" cx="100" cy="100" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="butt" stroke-dasharray="${length} ${100 - length}" stroke-dashoffset="${-offset}"><title>${escapeHtml(tip)}</title></circle>`;
      offset += share;
      return circle;
    }).join("") : `<circle r="${radius}" cx="100" cy="100" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="${stroke}"></circle>`;
    const center = Number.isFinite(Number(takeHome)) ? Number(takeHome) : total;
    const legend = slices.map((row, index) => {
      const share = total > 0 ? Math.round(row[1] / total * 100) : 0;
      const color = SLICE_COLORS[index % SLICE_COLORS.length];
      return `<li data-slice="${index}"><span class="legend-name"><i style="background:${color}"></i><span>${escapeHtml(row[0])}</span></span><span class="legend-track" aria-hidden="true"><span style="width:${share}%;background:${color}"></span></span><b>${money(row[1])} · ${share}%</b></li>`;
    }).join("");
    return `<section class="snapshot-chart"><h3>Where the month goes</h3>
      <div class="snapshot-donut">
        <svg viewBox="0 0 200 200" role="img" aria-label="Where the monthly money goes: ${escapeHtml(label)}"><title>Where the monthly money goes</title><g transform="rotate(-90 100 100)">${rings}</g><text class="donut-kicker" x="100" y="90" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600">Take-home</text><text class="donut-value" x="100" y="112" text-anchor="middle" dominant-baseline="central" font-size="${String(money(center)).length > 9 ? 15 : 18}" font-weight="650">${money(center)}</text></svg>
        <ul class="snapshot-legend">${legend || "<li>Nothing to chart yet</li>"}</ul>
      </div>
    </section>`;
  }

  function coupleChart(plan) {
    if (plan.householdType !== "with_partner" || !plan.people || !plan.people.partner) return "";
    const owed = person => (Number(person.owes && person.owes.balance) || 0) + (Number(person.owes && person.owes.sharedBalance) || 0);
    const youIncome = Number(plan.people.me && plan.people.me.bringsIn && plan.people.me.bringsIn.monthly) || 0;
    const partnerIncome = Number(plan.people.partner.bringsIn && plan.people.partner.bringsIn.monthly) || 0;
    const youDebt = owed(plan.people.me || {});
    const partnerDebt = owed(plan.people.partner);
    const values = [
      ["You", youIncome, youDebt],
      ["Partner", partnerIncome, partnerDebt],
      ["Household", youIncome + partnerIncome, youDebt + partnerDebt]
    ];
    const max = Math.max(1, ...values.flatMap(row => [row[1], row[2]]));
    const barH = 16;
    const pairGap = 8;
    const groupGap = 20;
    const barX = 108;
    const trackW = 220;
    const svgW = 408;
    const groupH = barH + pairGap + barH;
    const svgH = 6 + values.length * groupH + Math.max(0, values.length - 1) * groupGap;
    const bar = value => (value > 0 ? Math.max(4, value / max * trackW) : 0);
    const rows = values.map((row, index) => {
      const y = 6 + index * (groupH + groupGap);
      const incomeW = bar(row[1]).toFixed(1);
      const debtW = bar(row[2]).toFixed(1);
      const labelY = y + groupH / 2;
      return `<text class="chart-label" x="0" y="${labelY}" dominant-baseline="middle" font-size="14" font-weight="600">${escapeHtml(row[0])}</text>
        <rect class="chart-track" x="${barX}" y="${y}" width="${trackW}" height="${barH}" rx="4"></rect>
        <rect class="chart-bar-h chart-bar-income" x="${barX}" y="${y}" width="${incomeW}" height="${barH}" rx="4"><title>${escapeHtml(row[0])} income ${formatMoney(row[1])}</title></rect>
        <text class="chart-value" x="${svgW}" y="${y + barH / 2}" text-anchor="end" dominant-baseline="middle" font-size="13" font-weight="650">${money(row[1])}</text>
        <rect class="chart-track" x="${barX}" y="${y + barH + pairGap}" width="${trackW}" height="${barH}" rx="4"></rect>
        <rect class="chart-bar-h chart-bar-debt" x="${barX}" y="${y + barH + pairGap}" width="${debtW}" height="${barH}" rx="4"><title>${escapeHtml(row[0])} debt ${formatMoney(row[2])}</title></rect>
        <text class="chart-value" x="${svgW}" y="${y + barH + pairGap + barH / 2}" text-anchor="end" dominant-baseline="middle" font-size="13" font-weight="650">${money(row[2])}</text>`;
    }).join("");
    const summary = values.map(row => `${row[0]} income ${formatMoney(row[1])}, debt ${formatMoney(row[2])}`).join(". ");
    return `<section class="snapshot-chart"><h3>Income and debt</h3>
      <svg class="chart-bars" viewBox="0 0 ${svgW} ${svgH}" role="img" aria-label="Income and debt by person. ${escapeHtml(summary)}"><title>Income and debt by person</title>${rows}</svg>
      <ul class="snapshot-legend"><li><i class="swatch-income"></i>Income</li><li><i class="swatch-debt"></i>Debt</li></ul>
    </section>`;
  }

  function sparkSvg(values) {
    const nums = (values || []).filter(value => Number.isFinite(value));
    if (nums.length < 2) return "";
    const width = 280;
    const height = 72;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min || 1;
    const x = index => 8 + index * (width - 16) / (nums.length - 1);
    const y = value => 8 + (1 - (value - min) / span) * (height - 16);
    const line = nums.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(" ");
    const last = nums.length - 1;
    return `<svg class="vb-spark" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="${line} L${x(last).toFixed(1)},${height} L${x(0).toFixed(1)},${height} Z" fill="currentColor" opacity="0.12"></path><path d="${line}" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"></path><circle cx="${x(last).toFixed(1)}" cy="${y(nums[last]).toFixed(1)}" r="4.5" fill="currentColor"></circle></svg>`;
  }

  function planSection(plan, options) {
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
    const checkins = options && options.checkins;
    const points = Array.isArray(checkins) && options.current ? progressPoints(options.started || options.current, options.current, checkins) : [];
    const spark = sparkSvg(points.map(point => point.surplus));
    const debtPoints = points.filter(point => Number.isFinite(point.debt));
    const debtDelta = debtPoints.length > 1 ? debtPoints[debtPoints.length - 2].debt - debtPoints[debtPoints.length - 1].debt : null;
    const debtSub = debtDelta == null ? "Total still owed" : `${debtDelta >= 0 ? "▼" : "▲"} ${formatMoney(Math.abs(debtDelta))} vs last record`;
    return `<section class="my-plan-block plan-reveal vb-plan" id="myPlanCard">
      <div class="plan-hero-head">
        <div>
          <p class="plan-kicker">Household</p>
          <h2>Your plan</h2>
        </div>
        <p class="plan-stage-pill">Stage ${escapeHtml(String(stageNumber))} · ${escapeHtml(stageName)}</p>
      </div>
      ${household.stage && household.stage.detail ? `<p class="plan-stage-detail">${escapeHtml(household.stage.detail)}</p>` : ""}
      <div class="vb-grid">
        <article class="tile tile-hero snapshot-card surplus">
          <span>Slow-month number</span>
          <strong class="vb-hero-num"${Number.isFinite(slow) ? ` data-count="${slow}"` : ""}>${escapeHtml(formatMoney(slow))}</strong>
          <p class="snapshot-note">What's left in a slow month after bills, debt payments, and set-asides.</p>
          ${spark}
        </article>
        <div class="tile tile-moves">${movesSection(plan, options && options.done)}</div>
        <article class="tile tile-kpi snapshot-card"><span>Monthly income</span><strong${Number.isFinite(Number(monthly.takeHome)) ? ` data-count="${monthly.takeHome}"` : ""}>${escapeHtml(formatMoney(monthly.takeHome))}</strong><p class="snapshot-note">per month</p></article>
        <article class="tile tile-kpi snapshot-card"><span>Monthly bills</span><strong${Number.isFinite(Number(monthly.mustPay)) ? ` data-count="${monthly.mustPay}"` : ""}>${escapeHtml(formatMoney(monthly.mustPay))}</strong><p class="snapshot-note">per month</p></article>
        <article class="tile tile-kpi snapshot-card"><span>Total debt</span><strong${Number.isFinite(debt) ? ` data-count="${debt}"` : ""}>${escapeHtml(formatMoney(debt))}</strong><p class="snapshot-note">${escapeHtml(debtSub)}</p></article>
      </div>
      ${household.note ? `<p class="snapshot-note">${escapeHtml(household.note)}</p>` : ""}
      <div class="sechead"><b>Pinned</b><button type="button" class="vb-showall" onclick="var box=this.closest('.vb-plan').querySelector('.vb-all'); box.open=true; box.scrollIntoView({behavior:'smooth',block:'start'})">Show all</button></div>
      <div class="snapshot-charts vb-pin">
        ${moneyChart(rows, monthly.takeHome)}
        ${coupleChart(plan)}
      </div>
      <details class="vb-all">
      <summary>Paycheck split, the year, and each person</summary>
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
      </details>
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
        <button class="btn-morph" type="button" data-mark-move="${escapeHtml(id)}">${finished ? "Done this week" : "Mark done"}</button>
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
    const history = Array.isArray(checkins) ? inspectChart(progressPoints(started, snapshot, checkins)) : "";
    const historyBlock = history ? `<section class="tile tile-time plan-reveal" id="planHistory"><h2>Over time</h2>${history}</section>` : "";
    return `${nudge}${planSection(plan, { checkins, started, current: snapshot, done: options && options.done })}${historyBlock}${sinceSection(started, snapshot, checkins)}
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

  function finiteOrNull(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function progressPoints(startedSnapshot, currentSnapshot, checkins) {
    const source = startedSnapshot || currentSnapshot;
    const start = snapshotPoint(source);
    const household = source && source.plan && source.plan.household || {};
    const byMonth = new Map();
    const startMonth = String(start.at || "").slice(0, 7);
    if (startMonth) {
      byMonth.set(startMonth, {
        sort: startMonth,
        label: dateLabel(`${startMonth}-01`) || "Start",
        debt: start.debt,
        savings: start.savings,
        net: start.savings - start.debt,
        debtKnown: true,
        savingsKnown: true,
        surplus: finiteOrNull(household.slowMonthNumber),
        expenses: finiteOrNull(household.monthly && household.monthly.mustPay),
        income: null,
        side: null
      });
    }
    (checkins || []).slice().sort((a, b) => String(a.month).localeCompare(String(b.month))).forEach(row => {
      const key = String(row.month || "").slice(0, 7);
      if (!key) return;
      const previous = [...byMonth.values()].filter(point => point.sort < key).sort((a, b) => a.sort.localeCompare(b.sort)).pop() || start;
      const existing = byMonth.get(key);
      const debtKnown = row.debtTotal != null;
      const savingsKnown = row.savingsTotal != null;
      const debt = debtKnown ? Number(row.debtTotal) : previous.debt;
      const savings = savingsKnown ? Number(row.savingsTotal) : previous.savings;
      byMonth.set(key, {
        sort: key,
        label: dateLabel(row.month) || row.month,
        debt,
        savings,
        net: savings - debt,
        debtKnown: debtKnown || Boolean(existing && existing.debtKnown),
        savingsKnown: savingsKnown || Boolean(existing && existing.savingsKnown),
        surplus: existing && existing.surplus != null ? existing.surplus : null,
        expenses: existing && existing.expenses != null ? existing.expenses : null,
        income: row.takeHome == null ? (existing ? existing.income : null) : Number(row.takeHome),
        side: row.sideIncome == null ? null : Number(row.sideIncome)
      });
    });
    return [...byMonth.values()].sort((a, b) => a.sort.localeCompare(b.sort)).map(point => ({
      ...point,
      netKnown: Boolean(point.debtKnown && point.savingsKnown)
    }));
  }

  const HISTORY_W = 640;
  const HISTORY_H = 320;
  const HISTORY_PAD_X = 16;
  const HISTORY_PAD_RIGHT = 56;

  const HISTORY_METRICS = [
    { id: "surplus", label: "Surplus", key: "surplus", good: "up" },
    { id: "savings", label: "Savings", key: "savings", good: "up", known: "savingsKnown" },
    { id: "debt", label: "Debt", key: "debt", good: "down", known: "debtKnown" },
    { id: "income", label: "Income", key: "income", good: "up" },
    { id: "expenses", label: "Expenses", key: "expenses", good: "down" },
    { id: "side", label: "Side income", key: "side", good: "up" },
    { id: "net", label: "Net worth", key: "net", good: "up", known: "netKnown" }
  ];

  function metricValue(point, metric) {
    if (!point || !metric) return null;
    if (metric.known && point[metric.known] === false) return null;
    const value = point[metric.key];
    return Number.isFinite(value) ? value : null;
  }

  function monthDistance(earlier, later) {
    const a = String(earlier || "").split("-").map(Number);
    const b = String(later || "").split("-").map(Number);
    if (a.length < 2 || b.length < 2) return 0;
    return (b[0] - a[0]) * 12 + (b[1] - a[1]);
  }

  function historyMetrics(points) {
    return HISTORY_METRICS.filter(metric => (points || []).some(point => metricValue(point, metric) != null));
  }

  function historyRanges(points) {
    const rows = points || [];
    if (rows.length < 2) return [];
    const span = monthDistance(rows[0].sort, rows[rows.length - 1].sort);
    const ranges = [];
    if (span > 12) ranges.push({ id: "12", label: "1Y" });
    if (span > 6) ranges.push({ id: "6", label: "6M" });
    if (ranges.length) ranges.push({ id: "all", label: "All" });
    return ranges;
  }

  function filterHistory(points, rangeId) {
    const rows = points || [];
    const months = Number(rangeId);
    if (!months || rows.length < 2) return rows;
    const end = rows[rows.length - 1].sort;
    return rows.filter(point => monthDistance(point.sort, end) <= months);
  }

  function defaultHistoryMetric(points) {
    const metrics = historyMetrics(points);
    return metrics.find(metric => (points || []).filter(point => metricValue(point, metric) != null).length > 1) || metrics[0] || null;
  }

  function historyChange(current, previous, metric) {
    if (!Number.isFinite(current) || !Number.isFinite(previous)) {
      return { text: "Only one record so far.", tone: "flat" };
    }
    const delta = current - previous;
    if (delta === 0) return { text: "Same as the previous record.", tone: "flat" };
    const up = delta > 0;
    const tone = metric.good === "down" ? (up ? "bad" : "good") : (up ? "good" : "bad");
    const sign = up ? "+" : "−";
    let percent = "";
    if (previous !== 0) {
      const value = Math.abs(delta / Math.abs(previous) * 100);
      percent = `${sign}${value >= 10 ? Math.round(value) : value.toFixed(1)}%`;
    }
    const amount = `${sign}${formatMoney(Math.abs(delta))}`;
    return {
      text: `${up ? "Up" : "Down"} ${formatMoney(Math.abs(delta))} from the previous record${percent ? ` · ${percent}` : ""}`,
      tone,
      pill: percent ? `${amount} / ${percent}` : amount
    };
  }

  function compactMoney(value) {
    const abs = Math.abs(value);
    const sign = value < 0 ? "−" : "";
    if (abs >= 1000) {
      const scaled = abs / 1000;
      const body = scaled >= 10 || Math.abs(scaled - Math.round(scaled)) < 0.05 ? String(Math.round(scaled)) : scaled.toFixed(1);
      return `${sign}$${body}K`;
    }
    return `${sign}$${Math.round(abs)}`;
  }

  function monotonePath(coords) {
    if (coords.length < 2) return "";
    const n = coords.length;
    const dx = [];
    const slope = [];
    const tangent = new Array(n).fill(0);
    for (let index = 0; index < n - 1; index += 1) {
      dx[index] = coords[index + 1].x - coords[index].x || 1;
      slope[index] = (coords[index + 1].y - coords[index].y) / dx[index];
    }
    tangent[0] = slope[0];
    tangent[n - 1] = slope[n - 2];
    for (let index = 1; index < n - 1; index += 1) {
      tangent[index] = slope[index - 1] * slope[index] <= 0 ? 0 : (slope[index - 1] + slope[index]) / 2;
    }
    for (let index = 0; index < n - 1; index += 1) {
      if (Math.abs(slope[index]) < 1e-6) {
        tangent[index] = 0;
        tangent[index + 1] = 0;
      } else {
        const a = tangent[index] / slope[index];
        const b = tangent[index + 1] / slope[index];
        const hypot = a * a + b * b;
        if (hypot > 9) {
          const scale = 3 / Math.sqrt(hypot);
          tangent[index] = scale * a * slope[index];
          tangent[index + 1] = scale * b * slope[index];
        }
      }
    }
    let path = `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
    for (let index = 0; index < n - 1; index += 1) {
      const span = dx[index];
      const c1x = coords[index].x + span / 3;
      const c1y = coords[index].y + tangent[index] * span / 3;
      const c2x = coords[index + 1].x - span / 3;
      const c2y = coords[index + 1].y - tangent[index + 1] * span / 3;
      path += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${coords[index + 1].x.toFixed(1)},${coords[index + 1].y.toFixed(1)}`;
    }
    return path;
  }

  function niceStep(span) {
    const rough = Math.max(span, 1) / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(rough)));
    let best = mag;
    let bestScore = Infinity;
    [1, 2, 2.5, 5, 10].forEach(factor => {
      const step = factor * mag;
      const count = Math.round(span / step);
      const score = Math.abs(count - 4);
      if (score < bestScore) {
        best = step;
        bestScore = score;
      }
    });
    return best;
  }

  function niceTicks(min, max, step) {
    const ticks = [];
    const start = Math.ceil((min - step * 0.001) / step) * step;
    for (let value = start; value <= max + step * 0.001 && ticks.length < 6; value += step) {
      ticks.push(Math.round(value * 100) / 100);
    }
    return ticks.length ? ticks : [min, max];
  }

  function historyXFraction(index, count) {
    const width = HISTORY_W;
    const padX = HISTORY_PAD_X;
    const plotRight = width - HISTORY_PAD_RIGHT;
    if (count <= 1) return ((padX + plotRight) / 2) / width;
    return (padX + index * (plotRight - padX) / (count - 1)) / width;
  }

  function historyGeometry(points, metric) {
    const width = HISTORY_W;
    const height = HISTORY_H;
    const padX = HISTORY_PAD_X;
    const padRight = HISTORY_PAD_RIGHT;
    const padTop = 18;
    const padBottom = 36;
    const rows = points || [];
    const known = rows.map((point, index) => ({ index, value: metricValue(point, metric) })).filter(item => item.value != null);
    const plotRight = width - padRight;
    const x = index => {
      if (rows.length <= 1) return (padX + plotRight) / 2;
      return padX + index * (plotRight - padX) / (rows.length - 1);
    };
    if (!known.length) return { width, height, padX, plotRight, known, x, y: () => 0, ticks: [], rows };
    const nums = known.map(item => item.value);
    const baseValue = metric && metric.id === "surplus" ? 0 : known[0].value;
    const dataMin = Math.min(...nums);
    const dataMax = Math.max(...nums);
    const min = dataMin >= 0 && baseValue >= 0 ? 0 : Math.min(dataMin, baseValue);
    const roughMax = Math.max(dataMax, baseValue, min + 1);
    const step = niceStep(roughMax - min);
    const max = Math.max(min + step, Math.ceil((roughMax - 1e-6) / step) * step);
    const y = value => padTop + (1 - (value - min) / (max - min)) * (height - padTop - padBottom);
    return { width, height, padX, padTop, padBottom, plotRight, known, x, y, ticks: niceTicks(min, max, step), baseValue, rows };
  }

  function historySvg(points, metric, selectedIndex) {
    const frame = historyGeometry(points, metric);
    const { width, height, padX, plotRight, known, x, y, rows } = frame;
    const summary = known.map(item => `${rows[item.index].label} ${formatMoney(item.value)}`).join(". ") || "No records yet";
    const label = metric ? metric.label : "History";
    if (!known.length) {
      return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}. No records yet."><title>${escapeHtml(label)}</title></svg>`;
    }
    const guides = frame.ticks.map(value => {
      const yy = y(value);
      return `<line class="chart-grid" x1="${padX}" y1="${yy.toFixed(1)}" x2="${plotRight}" y2="${yy.toFixed(1)}"></line>`;
    }).join("");
    const baselineY = y(frame.baseValue);
    const segments = [];
    known.forEach(item => {
      const previous = segments[segments.length - 1];
      const prevItem = previous && previous[previous.length - 1];
      const nextMonth = prevItem && monthDistance(points[prevItem.index].sort, points[item.index].sort) === 1;
      if (nextMonth) previous.push(item);
      else segments.push([item]);
    });
    const coords = known.map(item => ({ x: x(item.index), y: y(item.value) }));
    const full = monotonePath(coords);
    const solid = segments.filter(segment => segment.length > 1).map(segment => `<path class="chart-line-solid" d="${monotonePath(segment.map(item => ({ x: x(item.index), y: y(item.value) })))}"></path>`).join("");
    const dashed = known.slice(0, -1).map((item, order) => {
      const next = known[order + 1];
      if (monthDistance(points[item.index].sort, points[next.index].sort) === 1) return "";
      return monotonePath([{ x: x(item.index), y: y(item.value) }, { x: x(next.index), y: y(next.value) }]);
    }).join(" ");
    const fill = known.length > 1 ? `${full} L${x(known[known.length - 1].index).toFixed(1)},${baselineY.toFixed(1)} L${x(known[0].index).toFixed(1)},${baselineY.toFixed(1)} Z` : "";
    const selected = selectedIndex === -1 ? null : (known.find(item => item.index === selectedIndex) || known[known.length - 1]);
    const dots = known.map(item => {
      const cx = x(item.index).toFixed(1);
      const cy = y(item.value).toFixed(1);
      if (selected && item.index === selected.index) {
        return `<circle class="chart-scrub" cx="${cx}" cy="${cy}" r="6"></circle>`;
      }
      return `<circle class="chart-dot" cx="${cx}" cy="${cy}" r="3.5"></circle>`;
    }).join("");
    const alone = known.length === 1 ? `<text x="${(width / 2).toFixed(1)}" y="${(height - 52).toFixed(1)}" text-anchor="middle" fill="currentColor" font-size="13">Your trend starts after next check-in</text>` : "";
    return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(label)} over time. ${escapeHtml(summary)}">
      <title>${escapeHtml(label)} over time</title>
      ${fill ? `<path class="chart-area" d="${fill}"></path>` : ""}
      ${guides}
      <line class="chart-baseline" x1="${padX}" y1="${baselineY.toFixed(1)}" x2="${plotRight}" y2="${baselineY.toFixed(1)}"></line>
      ${dashed ? `<path class="chart-line-gap" d="${dashed}"></path>` : ""}
      ${solid}
      ${dots}${alone}
    </svg>`;
  }

  function historyAxes(points, metric) {
    const frame = historyGeometry(points, metric);
    if (!frame.known.length) return "";
    const yLabels = frame.ticks.map(value => {
      const top = (frame.y(value) / frame.height) * 100;
      return `<span class="inspect-ylabel" style="top:${top.toFixed(2)}%">${escapeHtml(compactMoney(value))}</span>`;
    }).join("");
    const labelStep = frame.rows.length > 8 ? 2 : 1;
    const indexes = [];
    for (let index = 0; index < frame.rows.length; index += labelStep) indexes.push(index);
    const last = frame.rows.length - 1;
    const previous = indexes[indexes.length - 1];
    if (previous !== last) {
      if (last - previous >= labelStep) indexes.push(last);
      else indexes[indexes.length - 1] = last;
    }
    const xLabels = [...new Set(indexes)].map(index => {
      const left = (frame.x(index) / frame.width) * 100;
      const align = index === 0 ? "start" : index === frame.rows.length - 1 ? "end" : "mid";
      return `<span class="inspect-xlabel is-${align}" style="left:${left.toFixed(2)}%">${escapeHtml(frame.rows[index].label.split(" ")[0].slice(0, 3))}</span>`;
    }).join("");
    return yLabels + xLabels;
  }

  function historyReadout(points, metric) {
    const known = (points || []).map((point, index) => ({ point, index, value: metricValue(point, metric) })).filter(item => item.value != null);
    if (!known.length || !metric) return `<p class="inspect-when">No records yet</p>`;
    return historyHead(known[known.length - 1], known.length > 1 ? known[known.length - 2] : null, metric);
  }

  function historyHead(selected, previous, metric) {
    if (!selected) return "";
    const change = previous ? historyChange(selected.value, previous.value, metric) : null;
    const pill = change && change.pill ? `<p class="inspect-pill ${change.tone}">${escapeHtml(change.pill)}</p>` : "";
    const note = previous
      ? `<p class="inspect-prior">Previous record, ${escapeHtml(previous.point.label)}: ${money(previous.value)}</p>`
      : `<p class="inspect-prior">Your trend starts after next check-in</p>`;
    return `<div class="inspect-head"><div><p class="inspect-when">${escapeHtml(selected.point.label)}</p><p class="inspect-value">${money(selected.value)}</p>${note}</div>${pill}</div>`;
  }

  function inspectChart(points) {
    const metrics = historyMetrics(points);
    if (!metrics.length) return "";
    const metric = defaultHistoryMetric(points);
    const ranges = historyRanges(points);
    const model = {
      points: (points || []).map(point => ({
        sort: point.sort,
        label: point.label,
        debt: point.debt,
        savings: point.savings,
        net: point.net,
        debtKnown: point.debtKnown !== false,
        savingsKnown: point.savingsKnown !== false,
        netKnown: point.netKnown !== false,
        surplus: point.surplus,
        expenses: point.expenses,
        income: point.income,
        side: point.side
      })),
      metric: metric.id
    };
    const switches = metrics.map(item => `<button type="button" data-inspect-metric="${item.id}" aria-pressed="${item.id === metric.id ? "true" : "false"}">${escapeHtml(item.label)}</button>`).join("");
    const rangeButtons = ranges.map(item => `<button type="button" data-inspect-range="${item.id}" aria-pressed="${item.id === "all" ? "true" : "false"}">${escapeHtml(item.label)}</button>`).join("");
    return `<div class="inspect" data-inspect>
      <div class="inspect-toolbar">
        <div class="inspect-switch" role="tablist" aria-label="Chart metric">${switches}</div>
        <button class="inspect-info" type="button" title="A dashed line is a month with no check-in." aria-label="A dashed line is a month with no check-in.">i</button>
      </div>
      ${rangeButtons ? `<div class="inspect-ranges" role="group" aria-label="Time range">${rangeButtons}</div>` : ""}
      <div class="inspect-readout">${historyReadout(points, metric)}</div>
      <div class="inspect-plot" tabindex="0" role="group" aria-label="${escapeHtml(metric.label)} chart. Move across the line to read a month.">
        ${historySvg(points, metric)}
        <div class="inspect-rule" hidden></div>
      </div>
      <script type="application/json" class="inspect-json">${JSON.stringify(model).replace(/</g, "\\u003c")}</script>
    </div>`;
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
    const trendPoints = progressPoints(started, snapshot, checkins);
    const trend = (key, label, goodDown) => {
      const known = trendPoints.filter(point => Number.isFinite(point[key]));
      if (!known.length) return "";
      const current = known[known.length - 1][key];
      const previous = known.length > 1 ? known[known.length - 2][key] : null;
      const delta = previous == null ? null : current - previous;
      const improved = delta == null ? false : goodDown ? delta < 0 : delta > 0;
      const note = delta == null ? "One record so far" : `${delta < 0 ? "▼" : "▲"} ${formatMoney(Math.abs(delta))} vs last record`;
      return `<article class="tile trend-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(formatMoney(current))}</strong><p class="${improved ? "good" : ""}">${escapeHtml(note)}</p>${sparkSvg(known.map(point => point[key]))}</article>`;
    };
    return `<div class="plan-progress vb-progress">
      <div class="vb-trends">
        ${trend("net", "Net worth", false)}
        ${trend("debt", "Debt", true)}
        ${trend("savings", "Savings", false)}
      </div>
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
            <button class="btn btn-primary btn-morph" type="submit">Save this month</button>
          </div>
        </form>
      </section>
      <div class="plan-progress-side">
        <section class="my-plan-block plan-reveal">
          <h2>Debt and net worth</h2>
          <p class="snapshot-note">Net worth here is cash savings minus debt. The line connects the months you check in. A skipped month is not a penalty.</p>
          <div class="snapshot-chart inspect-host">${inspectChart(points)}</div>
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
    monthKey,
    historyMetrics,
    historyRanges,
    filterHistory,
    historySvg,
    historyAxes,
    historyXFraction,
    historyReadout,
    historyHead,
    historyChange,
    metricValue,
    defaultHistoryMetric
  };
});
