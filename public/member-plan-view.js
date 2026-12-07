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

  function moneyChart(rows) {
    const parts = rows.map((row,index) => [row[0],row[1],SLICE_COLORS[index % SLICE_COLORS.length]]);
    return `<section class="snapshot-chart"><h3>Where the monthly money goes</h3>${allocationDonut(parts)}</section>`;
  }

  function coupleChart(plan) {
    if (plan.householdType !== "with_partner" || !plan.people || !plan.people.partner) return "";
    const owed = person => Number(person.owes && person.owes.balance) || 0;
    const youIncome = Number(plan.people.me && plan.people.me.bringsIn && plan.people.me.bringsIn.monthly) || 0;
    const partnerIncome = Number(plan.people.partner.bringsIn && plan.people.partner.bringsIn.monthly) || 0;
    const youDebt = owed(plan.people.me || {});
    const partnerDebt = owed(plan.people.partner);
    const sharedDebt = sum((plan.household?.debts?.items || []).filter(debt => debt.who === "shared"), debt => debt.balance);
    const values = [
      ["You", youIncome, youDebt],
      ["Partner", partnerIncome, partnerDebt],
      ...(sharedDebt > 0 ? [["Shared", 0, sharedDebt]] : []),
      ["Household", youIncome + partnerIncome, debtTotal(plan)]
    ];
    const max = Math.max(1, ...values.flatMap(row => [row[1], row[2]]));
    const width = 210;
    const bar = value => Math.max(0, value / max * width);
    const rows = values.map((row, index) => {
      const y = 8 + index * 52;
      const incomeW = bar(row[1]);
      const debtW = bar(row[2]);
      return `<text x="0" y="${y + 12}" fill="currentColor" font-size="12" font-weight="600">${escapeHtml(row[0])}</text>
        <rect x="78" y="${y}" width="${width}" height="10" rx="6" fill="currentColor" opacity="0.08"></rect>
        <rect data-mini-index="${index * 2}" class="chart-bar-h" x="78" y="${y}" width="${incomeW}" height="10" rx="6" fill="#c4a36a"><title>${escapeHtml(row[0])} income ${formatMoney(row[1])}</title></rect>
        <text x="${84 + incomeW}" y="${y + 9}" fill="currentColor" font-size="11">${money(row[1])}</text>
        <rect x="78" y="${y + 16}" width="${width}" height="10" rx="6" fill="currentColor" opacity="0.08"></rect>
        <rect data-mini-index="${index * 2 + 1}" class="chart-bar-h" x="78" y="${y + 16}" width="${debtW}" height="10" rx="6" fill="#8a8680"><title>${escapeHtml(row[0])} debt ${formatMoney(row[2])}</title></rect>
        <text x="${84 + debtW}" y="${y + 25}" fill="currentColor" font-size="11">${money(row[2])}</text>`;
    }).join("");
    const summary = values.map(row => `${row[0]} income ${formatMoney(row[1])}, debt ${formatMoney(row[2])}`).join(". ");
    return `<section class="snapshot-chart"><h3>Income and debt</h3>
      <svg class="snapshot-person-svg" data-mini-records="${escapeHtml(JSON.stringify(values.flatMap(row=>[{label:row[0]+' · snapshot monthly income',value:row[1]},{label:row[0]+' · snapshot debt',value:row[2]}])))}" tabindex="0" viewBox="0 0 420 ${values.length * 52 + 8}" role="group" aria-label="Income and debt by person. ${escapeHtml(summary)}"><title>Income and debt by person</title>${rows}</svg>
      ${sharedDebt > 0 ? `<p class="snapshot-note">Personal debt excludes shared balances. The household total includes shared debt once.</p>` : ""}
      <ul class="snapshot-legend"><li><i style="background:#c4a36a"></i>Income</li><li><i style="background:#8a8680"></i>Debt</li></ul>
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
      ${household.stage && household.stage.detail ? `<p class="plan-stage-detail">${escapeHtml(household.stage.detail)}</p>` : ""}
      <div class="snapshot-cards plan-stats">
        ${statCard("Slow-month number", formatMoney(slow), slow < 0 ? "bad" : "good", slow)}
        ${statCard("Monthly income", formatMoney(monthly.takeHome), "", monthly.takeHome)}
        ${statCard("Monthly bills", formatMoney(monthly.mustPay), "", monthly.mustPay)}
        ${statCard("Total debt", formatMoney(debt), "", debt)}
      </div>
      <p class="snapshot-note">What's left in a slow month after bills, debt payments, and set-asides.</p>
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
      return `<section class="my-plan-block plan-reveal" id="weekMoves"><h2>Your next steps</h2><p class="snapshot-note">Each person has their own 3 moves. Marking one done stays on this device until next week.</p>${groups}</section>`;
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

  function ringSvg(left, takeHome, short) {
    const size = 120;
    const stroke = 16;
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const cx = size / 2;
    const amount = escapeHtml(formatMoney(Math.abs(left)).replace("-", ""));
    if (short) {
      return `<svg class="ios-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-label="Short ${amount} this month"><circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--negative)" stroke-opacity=".18" stroke-width="${stroke}"></circle><circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--negative)" stroke-width="3.5"></circle></svg>`;
    }
    const ratio = takeHome > 0 && left > 0 ? Math.min(1, left / takeHome) : 0;
    const arc = ratio * c;
    return `<svg class="ios-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-label="${amount} you can spend this month"><circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--c-left)" stroke-opacity=".18" stroke-width="${stroke}"></circle><circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--c-left)" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${arc.toFixed(1)} ${(c - arc).toFixed(1)}" transform="rotate(-90 ${cx} ${cx})"></circle></svg>`;
  }

  function sparkLine(values, color, points) {
    const nums = (values || []).filter(value => Number.isFinite(value));
    if (nums.length < 2) return "";
    const width = 320;
    const height = 200;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const span = max - min || 1;
    const x = index => 6 + index * (width - 12) / (nums.length - 1);
    const y = value => 8 + (1 - (value - min) / span) * (height - 20);
    const line = nums.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(" ");
    const last = nums.length - 1;
    return `<svg class="ios-spark" data-mini-records="${escapeHtml(JSON.stringify(nums.map((value,index)=>({value,label:points?.[index]?.label || "Record "+(index+1)}))))}" tabindex="0" role="group" aria-label="Recorded balance trend. Use left and right arrows to inspect." viewBox="0 0 ${width} ${height}"><path d="${line} L${x(last).toFixed(1)},${height} L${x(0).toFixed(1)},${height} Z" fill="${color}" opacity=".1"></path><path d="${line}" fill="none" stroke="${color}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"></path>${nums.map((value,index)=>`<circle data-mini-index="${index}" cx="${x(index).toFixed(1)}" cy="${y(value).toFixed(1)}" r="3.2" fill="${color}"/>`).join("")}<circle cx="${x(last).toFixed(1)}" cy="${y(nums[last]).toFixed(1)}" r="4.5" fill="${color}" stroke="var(--ios-surface)" stroke-width="2.5"></circle></svg>`;
  }

  function debtBars(values, points) {
    const nums = (values || []).filter(value => Number.isFinite(value) && value >= 0);
    if (nums.length < 2) return "";
    const width = 320;
    const height = 210;
    const max = Math.max(...nums, 1);
    const gap = 8;
    const bar = (width - gap * (nums.length - 1)) / nums.length;
    const rects = nums.map((value, index) => {
      const h = (height - 18) * value / max;
      const x = index * (bar + gap);
      const opacity = index === nums.length - 1 ? "1" : ".35";
      return `<rect data-mini-index="${index}" x="${x.toFixed(1)}" y="${(height - 16 - h).toFixed(1)}" width="${bar.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="var(--c-debt)" opacity="${opacity}"></rect>`;
    }).join("");
    return `<svg class="ios-bars" data-mini-records="${escapeHtml(JSON.stringify(nums.map((value,index)=>({value,label:points?.[index]?.label || "Record "+(index+1)}))))}" tabindex="0" role="group" aria-label="Recorded debt balances. Use left and right arrows to inspect." viewBox="0 0 ${width} ${height}">${rects}</svg>`;
  }

  function checkinStreak(checkins) {
    const months = [...new Set((checkins || []).map(row => String(row.month || "").slice(0, 7)).filter(Boolean))].sort();
    if (!months.length) return 0;
    let streak = 1;
    for (let index = months.length - 1; index > 0; index -= 1) {
      const [year, month] = months[index].split("-").map(Number);
      const previous = new Date(Date.UTC(year, month - 2, 1));
      const key = `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}`;
      if (months[index - 1] !== key) break;
      streak += 1;
    }
    return streak;
  }

  function weeklyMoves(plan) {
    const debts = plan.inputs?.debts || [];
    const rated = debts.filter(debt => Number(debt.balance) > 0 && Number(debt.interestRate) > 0)
      .sort((a, b) => Number(b.interestRate) - Number(a.interestRate));
    const picks = [];
    if (rated[0]) {
      picks.push({
        id: "extra-highest-apr",
        title: `Send extra to your ${rated[0].name}`,
        detail: `${rated[0].interestRate}% APR · your highest rate`
      });
    }
    const side = plan.household && plan.household.monthly && plan.household.monthly.sideIncome;
    const tax = plan.household && plan.household.monthly && plan.household.monthly.sideIncomeTaxSetAside;
    if (side > 0) {
      picks.push({
        id: "side-income-nudge",
        title: "Set aside part of this month's side income",
        detail: tax > 0 ? `About ${formatMoney(tax)} of it is the tax set-aside` : "Side income is already in this month's plan"
      });
    }
    picks.push({
      id: "next-lesson",
      title: "Finish the next lesson",
      detail: "Learn · pick up where you left off"
    });
    (plan.household && plan.household.moves || []).forEach(move => {
      if (picks.length >= 3) return;
      if (picks.some(item => item.id === move.id)) return;
      picks.push({ id: move.id, title: move.title, detail: move.detail });
    });
    return picks.slice(0, 3);
  }

  function tightSuggestions(plan) {
    const monthly = plan.household.monthly || {};
    const short = Math.abs(Number(plan.household.slowMonthNumber) || 0);
    const items = [{
      title: "Pick up extra side income",
      detail: `About ${formatMoney(short)} would close the gap`
    }];
    const subscriptions = ((plan.inputs && plan.inputs.bills) || []).filter(bill => /subscription/i.test(bill.label || ""));
    const subscriptionTotal = subscriptions.reduce((total, bill) => total + (Number(bill.monthly) || 0), 0);
    if (subscriptionTotal > 0) {
      items.push({ title: "Look at your subscriptions", detail: `${formatMoney(subscriptionTotal)} a month right now` });
    }
    if (Number(monthly.setAsides) > 0) {
      items.push({ title: "Pause set-asides for a month", detail: `Frees up ${formatMoney(monthly.setAsides)} · restart anytime` });
    }
    return items.slice(0, 3);
  }

  function sideDelta(plan, checkins) {
    const current = plan.household && plan.household.monthly && plan.household.monthly.sideIncome;
    const known = (checkins || []).filter(row => row.sideIncome != null && row.month).sort((a, b) => String(a.month).localeCompare(String(b.month)));
    if (!known.length || !Number.isFinite(Number(current))) return null;
    const previous = known[known.length - 1];
    const delta = Number(current) - Number(previous.sideIncome);
    const label = (dateLabel(previous.month).split(" ")[0]) || previous.month;
    return { delta, label };
  }

  function moveRows(moves, done) {
    const finished = moves.filter(move => done && done[move.id]).length;
    const rows = moves.map(move => `<div class="ios-row"><button class="ios-check${done && done[move.id] ? " on" : ""}" type="button" data-mark-move="${escapeHtml(move.id)}" aria-pressed="${done && done[move.id] ? "true" : "false"}" aria-label="${escapeHtml(move.title)}"></button><div class="ios-main"><div class="ios-t">${escapeHtml(move.title)}</div><div class="ios-s">${escapeHtml(move.detail || "")}</div></div></div>`).join("");
    return { finished, rows };
  }

  function homeHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    if (!snapshot || !snapshot.plan || !snapshot.plan.household) return emptyHtml();
    const plan = snapshot.plan;
    const household = plan.household;
    const monthly = household.monthly || {};
    const left = Number(household.slowMonthNumber);
    const coming = Number(monthly.plannedTakeHome != null ? monthly.plannedTakeHome : monthly.takeHome);
    const short = Number.isFinite(left) && left < 0;
    const checkins = options && options.checkins;
    const done = options && options.done;
    const points = checkins !== null ? progressPoints(payload.started || snapshot, snapshot, checkins || []) : [];
    const change = comparison(payload.started || snapshot, snapshot, checkins);
    const side = sideDelta(plan, checkins);
    const sideRows = (checkins || []).filter(row=>row.sideIncome!=null).sort((a,b)=>a.month.localeCompare(b.month));
    const sideCurrent = sideRows.at(-1);
    const sidePrior = sideRows.at(-2);
    const sideChange = sidePrior && monthDistance(sidePrior.month.slice(0,7),sideCurrent.month.slice(0,7))===1 ? Number(sideCurrent.sideIncome)-Number(sidePrior.sideIncome) : null;
    const sideNote = false && side ? `<div class="ios-sub ${side.delta > 0 ? "delta-good" : ""}">${side.delta === 0 ? "No change ·" : side.delta > 0 ? "▲" : "▼"} ${escapeHtml(formatMoney(Math.abs(side.delta)))} vs ${escapeHtml(side.label)}</div>` : "";
    const streak = Array.isArray(checkins) ? checkinStreak(checkins) : 0;
    const streakPills = streak > 0 ? `<div class="ios-pills">${[0, 1, 2, 3, 4, 5, 6].map(index => `<i class="${index < streak ? "on" : ""}"></i>`).join("")}</div>` : "";
    const streakTile = streak > 0 ? `<article class="ios-tile ios-stat"><div class="ios-label">Check-in streak</div><div class="ios-big">${streak} month${streak === 1 ? "" : "s"}</div>${streakPills}</article>` : "";
    const checkin = Array.isArray(checkins) && checkinDue(checkins, options && options.now)
      ? `<button class="ios-row ios-checkin" type="button" data-open-progress><span class="v31-checkin-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18m-13 4 3 3 5-5"/></svg></span><span class="ios-main"><span class="ios-t">Monthly check‑in</span><span class="ios-s">${escapeHtml(dateLabel(monthKey(options?.now || new Date())).replace(" 1,", ""))} · about 2 minutes</span></span><span class="ios-pill">Start check‑in →</span></button>`
      : Array.isArray(checkins) ? `<button class="ios-row ios-checkin" type="button" data-open-progress><span class="v31-checkin-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18m-13 4 3 3 5-5"/></svg></span><span class="ios-main"><span class="ios-t">Check-in saved</span><span class="ios-s">${escapeHtml(dateLabel(monthKey(options?.now || new Date())).replace(" 1,", ""))} · review or update your check‑in</span></span><span class="ios-pill">Review</span></button>` : "";
    const support = short
      ? `${escapeHtml(formatMoney(coming))} coming in, and ${escapeHtml(formatMoney((Number(monthly.mustPay) || 0) + (Number(monthly.debtMinimums) || 0) + (Number(monthly.setAsides) || 0)))} going to bills, debt payments and set-asides.`
      : `${escapeHtml(formatMoney(coming))} coming in, after ${escapeHtml(formatMoney(monthly.mustPay))} in bills, ${escapeHtml(formatMoney(monthly.debtMinimums))} in debt payments and ${escapeHtml(formatMoney(monthly.setAsides))} set aside.`;
    const overviewMetrics = `<dl class="v31-overview-metrics">${[["Planned income",coming],["Bills & expenses",monthly.mustPay],["Debt payments",monthly.debtMinimums],["Set-asides",monthly.setAsides]].map(([label,value])=>`<div><dt>${label}</dt><dd>${money(value)}</dd></div>`).join("")}</dl>`;
    const hero = short
      ? `<section class="ios-tile ios-hero is-short">${ringSvg(left, coming, true)}<div class="ios-hero-copy"><div class="ios-big ios-short">You're ${escapeHtml(formatMoney(Math.abs(left)))} short</div><div class="ios-hero-sub">this month</div></div>${overviewMetrics}<p class="v31-source">Snapshot forecast · not your bank balance</p></section>`
      : `<section class="ios-tile ios-hero">${ringSvg(left, coming, false)}<div class="ios-hero-copy"><div class="ios-big ios-gold">${escapeHtml(formatMoney(left))}</div><div class="ios-hero-sub">you can spend this month</div></div>${overviewMetrics}<p class="v31-source">Snapshot forecast · not your bank balance</p></section>`;
    const suggestions = short ? tightSuggestions(plan) : [];
    const suggestionBlock = short ? `<div class="ios-tight"><div class="ios-head"><h2>Here's what to try first</h2></div><div class="ios-list">${suggestions.map(item => `<div class="ios-row"><div class="ios-main"><div class="ios-t">${escapeHtml(item.title)}</div><div class="ios-s">${escapeHtml(item.detail)}</div></div></div>`).join("")}</div><p class="ios-foot">Short months happen. Nothing here is a penalty.</p></div>` : "";
    const suggestionsList = [];
    if (!snapshot.answers?.debts?.length && debtTotal(plan)>0) suggestionsList.push(["Add your debt breakdown","debt"]);

    suggestionsList.push(["Continue your next lesson","modules"]);
    const contextual = suggestionsList.map(([label,section])=>`<button class="ios-row" type="button" data-section-go="${section}"><span class="v31-action-icon" aria-hidden="true">${section === "debt" ? "▤" : "▷"}</span><span class="ios-main"><span class="ios-t">${label}</span><span class="ios-s">${section==="debt" ? "Balances, interest rates and minimums" : section==="progress" ? "About 2 minutes · review your latest numbers" : "Pick up where you left off"}</span></span><span aria-hidden="true">›</span></button>`).join("");
    const moves = short ? { finished: 0, rows: "" } : moveRows(weeklyMoves(plan), done);
    const moveBlock = short ? "" : `<div class="ios-head"><h2>This week's 3 moves</h2><span>${moves.finished} of ${weeklyMoves(plan).length}</span></div><div class="ios-list">${moves.rows}</div>`;
    const nets = points.filter(point => Number.isFinite(point.net));
    const debts = points.filter(point => Number.isFinite(point.debt));
    const savings = points.filter(point => Number.isFinite(point.savings));
    const trendDelta = (series, downGood) => {
      if (series.length < 2) return "";
      const delta = series[series.length - 1] - series[series.length - 2];
      if (delta === 0) return '<div class="ios-sub">No change vs last record</div>';
      const good = downGood ? delta < 0 : delta > 0;
      return `<div class="ios-sub ${good ? "delta-good" : ""}">${delta < 0 ? "▼" : "▲"} ${escapeHtml(formatMoney(Math.abs(delta)))} vs last record</div>`;
    };
    const tiles = [["Tracked net worth","net",points.filter(p=>Number.isFinite(p.net)),"var(--c-net)"],["Debt","debt",debts,"var(--c-debt)"],["Savings","savings",savings,"var(--c-set)"]].map(([label,key,rows,color])=>{
      const last = rows.at(-1);
      const consecutive = rows.length > 1 && rows.every((p,i)=>!i || monthDistance(rows[i-1].sort,p.sort)===1);
      return `<article class="ios-tile"><div class="ios-label">${label}</div><div class="ios-big">${last ? money(last[key]) : "Not recorded"}</div><div class="ios-sub">${last ? escapeHtml(last.label) : "Add a balance in your check‑in"}</div>${consecutive ? trendDelta(rows.map(p=>p[key]),key==="debt")+sparkLine(rows.map(p=>p[key]),color,rows) : ""}</article>`;
    }).join("");
    const trends = `<div class="ios-head"><h2>Financial position</h2><button type="button" class="ios-link" data-open-progress>View history</button></div><div class="ios-trends">${tiles}</div>`;
    const baseline = points[0], latestPoint = points.at(-1);
    const changes = ["debt","savings"].map(key=>{
      if (!baseline || !latestPoint || baseline.sort === latestPoint.sort || !Number.isFinite(baseline[key]) || !Number.isFinite(latestPoint[key])) return "";
      return `${key === "debt" ? "Debt" : "Savings"} ${changeLabel(latestPoint[key]-baseline[key])}`;
    }).filter(Boolean);
    const since = `<p class="ios-since">Since you joined${baseline ? " · "+escapeHtml(baseline.label) : ""}. ${changes.length ? changes.join(". ")+". Compared with your first recorded month." : "Your next recorded month will provide a comparison."} Tracked net worth includes cash savings minus debt, not property or other assets.</p>`;
    return `<div class="ios-summary"><div class="ios-primary">${hero}<div class="ios-head"><h2>Your next steps</h2><span>${suggestionsList.length} ${suggestionsList.length === 1 ? "action" : "actions"}</span></div><div class="ios-list">${contextual}</div>${suggestionBlock}</div><div class="ios-aside">${checkin}<div class="ios-stats"><article class="ios-tile ios-stat"><div class="ios-label"><i class="ios-dot side"></i>${sideCurrent ? `Last check‑in · ${escapeHtml(dateLabel(sideCurrent.month).split(" ")[0])} side income` : "Snapshot side income"}</div><div class="ios-big">${escapeHtml(formatMoney(sideCurrent ? sideCurrent.sideIncome : monthly.sideIncome))}</div>${sideChange == null ? "" : `<div class="ios-sub">${sideChange===0 ? "No change" : changeLabel(sideChange)} vs previous month</div>`}</article>${streakTile}</div></div>${trends}${since}<p class="snapshot-disclaimer">${escapeHtml(plan.disclaimer || "This is an educational plan, not financial, tax, or credit advice.")}</p></div>`;
  }

  function moneyHtml(payload) {
    const snapshot = payload && payload.snapshot;
    if (!snapshot || !snapshot.plan || !snapshot.plan.household) return `<section class="my-plan-block"><p class="snapshot-note">Add your paychecks and bills and this fills in.</p></section>`;
    const plan = snapshot.plan;
    const monthly = plan.household.monthly || {};
    const take = Number(monthly.takeHome) || 0;
    const parts = [
      ["Bills", monthly.mustPay, "var(--c-bills)"],
      ["Debt payments", monthly.debtMinimums, "var(--c-debt)"],
      ["Set-asides", monthly.setAsides, "var(--c-set)"],
      ["Projected surplus", plan.household.slowMonthNumber, "var(--c-left)"]
    ];
    const bar = take > 0 ? `<div class="ios-stack">${parts.map(([, amount, color]) => `<b style="width:${Math.max(0, (Number(amount) || 0) / take * 100)}%;background:${color}"></b>`).join("")}</div>` : "";
    const legend = parts.map(([label, amount, color]) => `<div class="ios-legend"><i style="background:${color}"></i><span>${escapeHtml(label)}</span><b>${escapeHtml(formatMoney(amount))}</b><em>${take > 0 ? `${Math.round(((Number(amount) || 0) / take) * 100)}%` : ""}</em></div>`).join("");
    const inputs = snapshot.answers || plan.inputs || {};
    const paychecks = (inputs.income || []).filter(item => item.kind !== "side");
    const side = (inputs.income || []).filter(item => item.kind === "side");
    const recentIncome = (payload.checkins || []).filter(row=>row.sideIncome != null || row.takeHome != null).sort((a,b)=>a.month.localeCompare(b.month)).at(-1);
    const periodNote = `<p class="v31-period">Snapshot saved ${escapeHtml(dateLabel(snapshot.createdAt))}. ${recentIncome ? `Latest reported check‑in · ${escapeHtml(dateLabel(recentIncome.month))}: ${recentIncome.sideIncome != null ? `side income ${money(recentIncome.sideIncome)}` : ""}${recentIncome.takeHome != null ? `, take-home ${money(recentIncome.takeHome)}` : ""}. Check-ins do not rewrite this snapshot plan.` : "Check-ins are shown separately in Progress."}</p>`;
    const line = item => `<div class="ios-row"><div class="ios-main"><div class="ios-t">${escapeHtml(item.label || "Income")}</div><div class="ios-s">${escapeHtml(item.frequency || "")}</div></div><div class="ios-v">${escapeHtml(formatMoney(item.amount))}</div></div>`;
    return `<div class="ios-money"><section class="ios-tile"><div class="ios-label">Snapshot monthly income</div><div class="ios-big ios-gold">${escapeHtml(formatMoney(take))}</div><p class="ios-support">Paychecks ${escapeHtml(formatMoney(take - (Number(monthly.sideIncome) || 0)))} · snapshot side income ${escapeHtml(formatMoney(monthly.sideIncome))}</p><div class="v31-money-metrics"><div><span>Projected surplus</span><strong>${money(plan.household.slowMonthNumber)}</strong></div><div><span>Snapshot set-asides</span><strong>${money(monthly.setAsides)}</strong></div></div>${allocationDonut(parts)}${periodNote}</section><div class="ios-head"><h2>Paychecks</h2></div><div class="ios-list">${paychecks.map(line).join("") || `<div class="ios-row"><div class="ios-main"><div class="ios-t">Individual paycheck details are missing</div><p class="ios-s">The total above comes from your snapshot. No individual paycheck has been invented.</p><button class="ios-link" type="button" data-snapshot-start>Review income details</button></div></div>`}</div>${side.length ? `<div class="ios-head"><h2>Side income</h2></div><div class="ios-list">${side.map(line).join("")}</div>` : ""}<details class="ios-details"><summary>Paycheck split, the year, and each person</summary>${planSection(plan)}</details></div>`;
  }

  function allocationDonut(parts) {
    const total = parts.reduce((n,row)=>n+Math.max(0,Number(row[1])||0),0);
    let offset=0;
    const rings=parts.map(([label,value,color],i)=>{
      const percent=total ? Math.max(0,Number(value)||0)/total*100 : 0;
      const ring=`<circle role="button" tabindex="0" aria-pressed="false" aria-label="${escapeHtml(label + ": " + formatMoney(value) + " · " + percent.toFixed(1) + "% of displayed allocation")}" data-name="${escapeHtml(label)}" data-amount="${escapeHtml(formatMoney(value))}" data-category="${i}" data-label="${escapeHtml(label + ": " + formatMoney(value) + " · " + percent.toFixed(1) + "% of displayed allocation")}" data-part="${i}" cx="70" cy="70" r="53" pathLength="100" fill="none" stroke="${color}" stroke-width="15" stroke-dasharray="${percent} ${100-percent}" stroke-dashoffset="${-offset}"/>`;
      offset+=percent;return ring;
    }).join("");
    const buttons=parts.map(([label,value,color],i)=>{
      const pct=total ? Math.max(0,Number(value)||0)/total*100 : 0;
      const text=`${label}: ${formatMoney(value)} · ${pct.toFixed(1)}% of displayed allocation`;
      return `<button class="v3-category" type="button" aria-pressed="false" data-name="${escapeHtml(label)}" data-amount="${escapeHtml(formatMoney(value))}" data-category="${i}" data-label="${escapeHtml(text)}"><i style="background:${color}"></i><span>${label}</span><b>${money(value)}<small>${pct.toFixed(1)}%</small></b></button>`;
    }).join("");
    return `<div class="v3-allocation" data-allocation><svg class="v3-donut" viewBox="0 0 140 140" role="group" aria-label="Planned monthly allocation"><g transform="rotate(-90 70 70)">${rings}</g><text data-allocation-name x="70" y="68" text-anchor="middle" fill="currentColor" font-size="8">Planned</text><text data-allocation-amount x="70" y="85" text-anchor="middle" fill="currentColor" font-size="13">${money(total)}</text></svg><div>${buttons}</div><p class="v3-allocation-readout" data-allocation-label>Choose a category for its exact amount and percentage. Planned, not spent.</p></div>`;
  }

  function debtFreeEstimate(points, total) {
    const known = (points || []).filter(point => Number.isFinite(point.debt));
    if (known.length < 4 || !(total > 0)) return null;
    const last = known.slice(-4);
    let drop = 0;
    let elapsed = 0;
    for (let index = 1; index < last.length; index += 1) {
      const span = monthDistance(last[index - 1].sort, last[index].sort);
      const change = last[index - 1].debt - last[index].debt;
      if (!(span > 0) || !(change > 0)) return null;
      drop += change;
      elapsed += span;
    }
    const pace = drop / elapsed;
    const months = Math.ceil(total / pace);
    const [year, month] = last[3].sort.split("-").map(Number);
    const when = new Date(Date.UTC(year, month - 1 + months, 1));
    const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return { pace, label: `${names[when.getUTCMonth()]} ${when.getUTCFullYear()}` };
  }

  function debtHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    if (!snapshot || !snapshot.plan) return `<section class="my-plan-block"><p class="snapshot-note">No snapshot yet. Start your financial setup to review debt.</p></section>`;
    const plan = snapshot.plan;
    const debts = snapshot.answers?.debts || plan.inputs?.debts || [];
    const planTotal = debts.reduce((sum, debt) => sum + (Number(debt.balance) || 0), 0) || debtTotal(plan);
    const checkins = options && options.checkins;
    const points = checkins !== null ? progressPoints(payload.started || snapshot, snapshot, checkins || []) : [];
    const known = points.filter(point => Number.isFinite(point.debt));
    const recorded = known.length ? known[known.length - 1].debt : null;
    const total = recorded == null ? planTotal : recorded;
    const delta = known.length > 1 ? known[known.length - 1].debt - known[known.length - 2].debt : null;
    const estimate = debtFreeEstimate(points, total);
    const owners = ["me", "partner", "shared"].map(who => {
      const rows = debts.filter(debt => (debt.who || "me") === who);
      const sum = rows.reduce((total, debt) => total + (Number(debt.balance) || 0), 0);
      return rows.length ? { who, sum, rows } : null;
    }).filter(Boolean);
    const ownerName = { me: "You", partner: "Partner", shared: "Shared" };
    const groups = owners.map(group => `<div class="ios-head"><h2>${ownerName[group.who]}</h2><span>${escapeHtml(formatMoney(group.sum))}</span></div><div class="v31-debt-accounts">${group.rows.map(debt => `<div class="ios-row v31-account"><div class="ios-main"><div class="ios-t">${escapeHtml(debt.name || "Debt")}</div><div class="ios-s">${debt.interestRate != null ? `${escapeHtml(String(debt.interestRate))}% APR` : "Rate not added"} · ${escapeHtml(formatMoney(debt.minimum))} / month</div></div><div class="ios-v">${escapeHtml(formatMoney(debt.balance))}</div></div>`).join("")}</div>`).join("");

    const note = estimate
      ? `<section class="ios-tile ios-estimate"><p class="ios-label">Rough estimate</p><p class="ios-big">${escapeHtml(estimate.label)}</p><p class="ios-foot">About ${escapeHtml(formatMoney(estimate.pace))} a month at your recent pace. Doesn't include interest.</p></section>`
      : `<section class="ios-tile ios-estimate"><p class="ios-label">Rough estimate</p><p class="ios-foot">Not enough monthly check‑ins yet to estimate a payoff. A rough date needs a few months where the balance went down. Doesn't include interest.</p></section>`;
    const lastDebtCheckin = (checkins || []).filter(row=>row.debtTotal != null).sort((a,b)=>a.month.localeCompare(b.month)).at(-1);
    const source = lastDebtCheckin && lastDebtCheckin.month.slice(0,7) === known.at(-1)?.sort ? "Latest check‑in" : "Latest snapshot";
    const checked = `<div class="ios-sub">${source} · ${recorded != null ? escapeHtml(known.at(-1).label) : escapeHtml(dateLabel(snapshot.createdAt))}</div><dl class="v31-overview-metrics"><div><dt>Monthly minimums · snapshot</dt><dd>${money(plan.household?.monthly?.debtMinimums)}</dd></div><div><dt>Individual accounts listed</dt><dd>${debts.length}</dd></div></dl>`;
    const planNote = recorded != null && debts.length && Math.abs(recorded - planTotal) > 0.5
      ? `<p class="ios-foot">Account balances below are from the plan. The total above is your latest check‑in.</p>`
      : "";
    const bars = known.length > 1 ? `<section class="ios-tile ios-debt-bars">${debtBars(known.map(point => point.debt), known)}</section>` : "";
    return `<div class="ios-debt"><section class="ios-tile"><div class="ios-label"><i class="ios-dot debt"></i>You owe · total reported debt</div><div class="ios-big">${escapeHtml(formatMoney(total))}</div>${checked}${delta == null ? "" : `<div class="ios-sub ${delta < 0 ? "delta-good" : ""}">${delta === 0 ? "No change ·" : delta < 0 ? "▼" : "▲"} ${escapeHtml(formatMoney(Math.abs(delta)))} vs last record</div>`}</section>${planNote}${note}${bars}${groups || `<section class="v3-empty"><h2>Your total is recorded. Your accounts are not.</h2><p>Individual balances, rates and minimum payments let you compare repayment options. Adding the breakdown does not mean taking on new debt.</p><button type="button" class="btn btn-ghost" data-snapshot-start>Add debt breakdown</button></section>`}<div class="v3-empty v31-repayment"><h2>Make a repayment plan</h2><p>Compare snowball and avalanche with your balances, APRs, minimums and extra payment. Estimates depend on those inputs.</p><button class="btn btn-primary" type="button" data-go="debt-payoff">Open Debt Payoff Planner →</button></div></div>`;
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
    if (value == null || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function progressPoints(startedSnapshot, currentSnapshot, checkins) {
    const records = [startedSnapshot, currentSnapshot].filter(Boolean).map(snapshot => {
      const h = snapshot.plan?.household || {}, a = snapshot.answers || {};
      const point = snapshotPoint(snapshot);
      const debtKnown = a.debtTotal != null || a.debts?.length > 0 || point.debt > 0;
      const savingsKnown = point.savings > 0;
      return {at:snapshot.createdAt || "", sort:String(snapshot.createdAt || "").slice(0,7),
        debt:debtKnown ? point.debt : null, savings:savingsKnown ? point.savings : null,
        surplus:finiteOrNull(h.slowMonthNumber), expenses:finiteOrNull(h.monthly?.mustPay), income:null,side:null};
    });
    for (const row of checkins || []) records.push({at:row.updatedAt || row.createdAt || row.month+"T23:59:59Z",
      sort:String(row.month || "").slice(0,7),debt:finiteOrNull(row.debtTotal),savings:finiteOrNull(row.savingsTotal),
      income:finiteOrNull(row.takeHome),side:finiteOrNull(row.sideIncome)});
    const months = new Map();
    for (const row of records.sort((a,b)=>a.at.localeCompare(b.at))) {
      if (!/^\d{4}-\d{2}$/.test(row.sort)) continue;
      const prior = months.get(row.sort) || {sort:row.sort,label:dateLabel(row.sort+"-01"),debt:null,savings:null,net:null,income:null,side:null,surplus:null,expenses:null};
      for (const key of ["debt","savings","income","side","surplus","expenses"]) if (Number.isFinite(row[key])) prior[key] = row[key];
      if (row.debt != null || row.savings != null) prior.net = row.debt != null && row.savings != null ? row.savings-row.debt : null;
      prior.debtKnown = prior.debt != null;
      prior.savingsKnown = prior.savings != null;
      prior.netKnown = prior.net != null;
      months.set(row.sort,prior);
    }
    return [...months.values()].sort((a,b)=>a.sort.localeCompare(b.sort));
  }

  const HISTORY_METRICS = [
    { id: "surplus", label: "Projected surplus", key: "surplus", good: "up" },
    { id: "savings", label: "Savings", key: "savings", good: "up", known: "savingsKnown" },
    { id: "debt", label: "Debt", key: "debt", good: "down", known: "debtKnown" },
    { id: "income", label: "Income", key: "income", good: "neutral" },
    { id: "expenses", label: "Planned expenses", key: "expenses", good: "neutral" },
    { id: "side", label: "Side income", key: "side", good: "neutral" },
    { id: "net", label: "Tracked net worth", key: "net", good: "up", known: "netKnown" }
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
    if (span >= 3) ranges.push({ id: "3", label: "3M" });
    if (span >= 6) ranges.push({ id: "6", label: "6M" });
    if (span >= 12) ranges.push({ id: "12", label: "1Y" });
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
    const recorded = metrics.filter(metric => metric.id !== "surplus" && metric.id !== "expenses");
    const ranked = recorded.map(metric => ({
      metric,
      count: (points || []).filter(point => metricValue(point, metric) != null).length
    })).sort((a, b) => b.count - a.count);
    return (ranked.find(item => item.count > 1) || ranked.find(item => item.count > 0) || {}).metric
      || metrics.find(metric => metric.id === "debt")
      || metrics[0]
      || null;
  }

  function historyChange(current, previous, metric) {
    if (!Number.isFinite(current) || !Number.isFinite(previous)) {
      return { text: "Only one record so far.", tone: "flat" };
    }
    const delta = current - previous;
    if (delta === 0) return { text: "Same as the previous record.", pill: "No change", tone: "flat" };
    const up = delta > 0;
    const tone = metric.good === "neutral" ? "flat" : metric.good === "down" ? (up ? "bad" : "good") : (up ? "good" : "bad");
    const sign = up ? "+" : "−";
    const amount = `${sign}${formatMoney(Math.abs(delta))}`;
    return {
      text: `${up ? "Up" : "Down"} ${formatMoney(Math.abs(delta))} from the previous record`,
      tone,
      pill: amount
    };
  }

  function compactMoney(value) {
    const abs = Math.abs(value);
    const sign = value < 0 ? "−" : "";
    if (abs >= 1000) {
      const scaled = abs / 1000;
      const body = Math.abs(scaled - Math.round(scaled)) < 0.05 ? String(Math.round(scaled)) : scaled.toFixed(1);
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

  function historyXFraction(index, count, points) {
    const width = 640;
    const padX = 8;
    const plotRight = width - 46;
    if (count <= 1) return ((padX + plotRight) / 2) / width;
    const span = points ? monthDistance(points[0].sort, points.at(-1).sort) : count-1;
    const offset = points ? monthDistance(points[0].sort, points[index].sort) : index;
    return (padX + offset * (plotRight - padX) / Math.max(1,span)) / width;
  }

  function historyGeometry(points, metric) {
    const width = 640;
    const height = 280;
    const padX = 8;
    const padRight = 46;
    const padTop = 16;
    const padBottom = 28;
    const rows = points || [];
    const known = rows.map((point, index) => ({ index, value: metricValue(point, metric) })).filter(item => item.value != null);
    const plotRight = width - padRight;
    const x = index => {
      if (rows.length <= 1) return (padX + plotRight) / 2;
      return historyXFraction(index, rows.length, rows) * width;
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
    const projection = ["surplus", "expenses"].includes(metric?.id);
    if (!known.length) {
      return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}. No records yet."><title>${escapeHtml(label)}</title></svg>`;
    }
    const guideTicks = frame.ticks.length > 3
      ? [frame.ticks[0], frame.ticks[Math.floor((frame.ticks.length - 1) / 2)], frame.ticks[frame.ticks.length - 1]]
      : frame.ticks;
    const guides = guideTicks.map(value => {
      const yy = y(value);
      return `<line x1="${padX}" y1="${yy.toFixed(1)}" x2="${plotRight}" y2="${yy.toFixed(1)}" stroke="currentColor" stroke-opacity="0.06" stroke-dasharray="3 5"></line>`;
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
    const gid = `hist-${metric.id}-${points.length}-${known.length}`;
    // Each area ends at its own consecutive run, never across an unrecorded month.
    const solid = segments.filter(segment => segment.length > 1).map(segment => {
      const line = monotonePath(segment.map(item => ({ x: x(item.index), y: y(item.value) })));
      const area = `${line} L${x(segment[segment.length - 1].index).toFixed(1)},${baselineY.toFixed(1)} L${x(segment[0].index).toFixed(1)},${baselineY.toFixed(1)} Z`;
      return `<path class="history-area" d="${area}" fill="url(#${gid})"></path><path class="chart-line-solid" pathLength="1" d="${line}" fill="none" stroke="var(--history-color,var(--gold-ink))" stroke-width="2.5" ${projection ? 'stroke-dasharray=".025 .018"' : ""} stroke-linecap="round" stroke-linejoin="round"></path>`;
    }).join("");
    const selected = Number.isInteger(selectedIndex) && selectedIndex >= 0
      ? (known.find(item => item.index === selectedIndex) || null)
      : null;
    const newest = known[known.length - 1];
    const dots = known.map(item => {
      const cx = x(item.index).toFixed(1);
      const cy = y(item.value).toFixed(1);
      if (selected && item.index === selected.index) {
        return `<circle data-history-index="${item.index}" cx="${cx}" cy="${cy}" r="5" fill="#f4efe6" stroke="#141414" stroke-width="2"></circle>`;
      }
      return `<circle data-history-index="${item.index}" cx="${cx}" cy="${cy}" r="3.2" fill="var(--history-color,var(--gold-ink))"></circle>`;
    }).join("");
    const pulse = `<circle class="chart-pulse" cx="${x(newest.index).toFixed(1)}" cy="${y(newest.value).toFixed(1)}" r="9" fill="none" stroke="var(--history-color,var(--gold-ink))" stroke-width="1"></circle>`;
    const alone = known.length === 1 ? `<text x="${(width / 2).toFixed(1)}" y="${(height - 46).toFixed(1)}" text-anchor="middle" fill="currentColor" font-size="12" opacity="0.7">Your trend starts after next check‑in</text>` : "";
    return `<svg class="${projection ? "is-projection" : "is-recorded"}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(label)} over time. ${escapeHtml(summary)}">
      <title>${escapeHtml(label)} over time</title>
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--history-color,var(--gold-ink))" stop-opacity="0.22"/><stop offset="1" stop-color="var(--history-color,var(--gold-ink))" stop-opacity="0"/></linearGradient></defs>
      ${guides}
      <line x1="${padX}" y1="${baselineY.toFixed(1)}" x2="${plotRight}" y2="${baselineY.toFixed(1)}" stroke="currentColor" stroke-opacity="0.28" stroke-dasharray="1 4"></line>


      ${solid}
      ${dots}${alone}
    </svg>`;
  }

  function historyAxes(points, metric, plotWidth = 640) {
    const frame = historyGeometry(points, metric);
    if (!frame.known.length) return "";
    function spaced(items, position, gap) {
      if (items.length < 3) return items;
      const chosen = [items[0]], last = items[items.length - 1];
      for (const item of items.slice(1, -1)) {
        if (Math.abs(position(item) - position(chosen[chosen.length - 1])) >= gap && Math.abs(position(last) - position(item)) >= gap) chosen.push(item);
      }
      return chosen.concat(last);
    }
    const yLabels = spaced(frame.ticks, value => frame.y(value) / frame.width * plotWidth, 22).map(value => {
      const top = (frame.y(value) / frame.height) * 100;
      return `<span class="inspect-ylabel" style="top:${top.toFixed(2)}%">${escapeHtml(compactMoney(value))}</span>`;
    }).join("");
    const indexes = spaced(frame.rows.map((_,index) => index), index => frame.x(index) / frame.width * plotWidth, 56);
    const crossesYear = frame.rows[0]?.sort.slice(0,4) !== frame.rows[frame.rows.length - 1]?.sort.slice(0,4);
    const xLabels = [...new Set(indexes)].map(index => {
      const left = (frame.x(index) / frame.width) * 100;
      const align = index === 0 ? "start" : index === frame.rows.length - 1 ? "end" : "mid";
      const year = crossesYear && (index === 0 || index === frame.rows.length - 1) ? " '" + frame.rows[index].sort.slice(2,4) : "";
      return `<span class="inspect-xlabel is-${align}" style="left:${left.toFixed(2)}%">${escapeHtml(frame.rows[index].label.split(" ")[0].slice(0, 3) + year)}</span>`;
    }).join("");
    return yLabels + xLabels;
  }

  function historyReadout(points, metric) {
    const known = (points || []).map((point, index) => ({ point, index, value: metricValue(point, metric) })).filter(item => item.value != null);
    if (!known.length || !metric) return `<p class="inspect-when">No records yet</p>`;
    const selected = known[known.length - 1], prior = known[known.length - 2];
    const previous = prior && monthDistance(prior.point.sort, selected.point.sort) === 1 ? prior : null;
    return historyHead(selected, previous, metric);
  }

  function historyHead(selected, previous, metric) {
    if (!selected) return "";
    const change = previous ? historyChange(selected.value, previous.value, metric) : null;
    const pill = change && change.pill ? `<p class="inspect-pill ${change.tone}">${escapeHtml(change.pill)}</p>` : "";
    const note = previous
      ? `<p class="inspect-prior">Previous calendar month, ${escapeHtml(previous.point.label)}: ${money(previous.value)}</p>`
      : `<p class="inspect-prior">No recorded value for the previous calendar month.</p>`;
    const source = ["surplus", "expenses"].includes(metric.id) ? "Snapshot forecast" : metric.id === "net" ? "Savings minus debt" : ["income", "side"].includes(metric.id) ? "Reported income" : "Recorded balance";
    return `<div class="inspect-head"><div><p class="inspect-when">${escapeHtml(selected.point.label)} · ${source}</p><p class="inspect-value">${money(selected.value)}</p>${note}</div>${pill}</div>`;
  }

  function inspectChart(points) {
    const metrics = historyMetrics(points).filter(item => ["net", "debt", "savings"].includes(item.id));
    if (!metrics.length) return "";
    const count = metric => (points || []).filter(point => metricValue(point, metric) != null).length;
    const metric = metrics.find(item => item.id === "net" && count(item) > 1)
      || metrics.find(item => item.id === "debt" && count(item) > 1)
      || metrics.find(item => count(item) > 1)
      || metrics[0];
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
    const shortName = { net: "Net worth", debt: "Debt", savings: "Savings" };
    const switches = metrics.map(item => `<button type="button" data-inspect-metric="${item.id}" aria-pressed="${item.id === metric.id ? "true" : "false"}">${escapeHtml(shortName[item.id] || item.label)}</button>`).join("");
    const rangeButtons = ranges.map(item => `<button type="button" data-inspect-range="${item.id}" aria-pressed="${item.id === "all" ? "true" : "false"}">${escapeHtml(item.label)}</button>`).join("");
    return `<div class="inspect" data-inspect>
      <div class="inspect-switch" role="group" aria-label="Chart metric">${switches}</div>
      ${rangeButtons ? `<div class="inspect-ranges" role="group" aria-label="Time range">${rangeButtons}</div>` : ""}
      <div class="inspect-readout">${historyReadout(points, metric)}</div>
      <div class="inspect-plot" tabindex="0" role="group" aria-label="${escapeHtml(metric.label)} chart. Move across the line to read a month.">
        ${historySvg(points, metric)}
        <p class="inspect-plain" hidden></p>
        <div class="inspect-rule" hidden></div>
      </div>
      <button class="inspect-info" type="button" title="Gaps indicate months without recorded values." aria-label="Gaps indicate months without recorded values.">i</button>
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

  function milestoneLine(items) {
    const reached = (items || []).filter(item => item.done);
    if (!reached.length) return "";
    const latest = reached[reached.length - 1];
    return `<section class="ios-tile"><p class="ios-label">Milestone</p><p class="ios-t">${escapeHtml(latest.title)}</p><p class="ios-s">${escapeHtml(latest.detail)}</p></section>`;
  }

  function movingForward(points) {
    function pair(rows, key) {
      const known = (rows || []).filter(row => Number.isFinite(row[key]));
      if (known.length < 2) return null;
      const previous = known[known.length - 2];
      const latest = known[known.length - 1];
      if (monthDistance(previous.sort, latest.sort) !== 1) return null;
      return { previous, latest, delta: latest[key] - previous[key], month: String(previous.label || "").split(" ")[0] };
    }
    const net = pair(points, "net");
    if (net) {
      if (net.delta > 0) return { kicker: "Am I moving forward?", title: `Yes. Net worth is up ${formatMoney(net.delta)}`, detail: `since ${net.month}` };
      if (net.delta < 0) return { kicker: "Am I moving forward?", title: `Net worth is down ${formatMoney(Math.abs(net.delta))}`, detail: `since ${net.month}` };
      return { kicker: "Am I moving forward?", title: "Net worth is the same", detail: `since ${net.month}` };
    }
    const debt = pair(points, "debt");
    if (debt) {
      if (debt.delta < 0) return { kicker: "Am I moving forward?", title: `Yes. Debt is down ${formatMoney(Math.abs(debt.delta))}`, detail: `since ${debt.month}` };
      if (debt.delta > 0) return { kicker: "Am I moving forward?", title: `Debt is up ${formatMoney(debt.delta)}`, detail: `since ${debt.month}` };
      return { kicker: "Am I moving forward?", title: "Debt is the same", detail: `since ${debt.month}` };
    }
    return { kicker: "Am I moving forward?", title: "Not enough months yet", detail: "Check in next month to see the change." };
  }

  function progressHtml(payload, options) {
    const snapshot = payload && payload.snapshot;
    const started = payload && (payload.started || payload.snapshot);
    const checkins = payload && payload.checkins;
    if (!Array.isArray(checkins)) {
      const message = payload && payload.checkinsError || "Your check‑ins could not be loaded. Nothing was changed.";
      return `<section class="my-plan-block"><p class="snapshot-error">${escapeHtml(message)}</p><button class="btn btn-primary" type="button" data-retry-checkins>Try again</button></section>`;
    }
    if (!snapshot || !snapshot.plan) {
      return `<section class="my-plan-block my-plan-empty plan-welcome"><p class="plan-kicker">Welcome</p><h2>Check in after your snapshot.</h2><p>The first snapshot is month zero. Take it, then this page can show debt and net worth over time.</p><div class="plan-welcome-actions"><button class="btn btn-primary" type="button" data-snapshot-start>Start the snapshot</button><button class="btn btn-primary ai-fill-press" type="button" data-ai-fill="snapshot">Fill with AI</button></div></section>`;
    }
    const now = options && options.now || new Date();
    const month = monthKey(now);
    const previous = latestCheckin(checkins.filter(row=>row.month.slice(0,7)<=month.slice(0,7)));
    const point = applyCheckins(snapshotPoint(snapshot), checkins);
    const points = progressPoints(started, snapshot, checkins);
    const reached = milestones(started, snapshot, checkins);
    const fields = checkinFields(previous, point);
    const totalSteps = fields.length + 2;
    const saved = !checkinDue(checkins, now);
    const celebrate = Boolean(options && options.celebrate && String(options.celebrate).slice(0, 7) === month.slice(0, 7));
    const savedLabel = (dateLabel(month) || "This month").replace(" 1,", "");
    const forward = movingForward(points);
    const checkinRows = points.filter(row => row.debt != null || row.savings != null).slice().reverse();
    const checkinLine = row => `<button class="ios-row" type="button"><span class="ios-main"><span class="ios-t">${escapeHtml(String(row.label || "").replace(/ \d+,/, ""))}</span><span class="ios-s">${escapeHtml([row.debt != null ? `Debt ${formatMoney(row.debt)}` : "", row.savings != null ? `Savings ${formatMoney(row.savings)}` : ""].filter(Boolean).join(" · "))}</span></span><span aria-hidden="true">›</span></button>`;
    const dots = [...fields.map(field => field.label), "One win, if you want", "Review"].map((label, index) => `<button type="button" data-checkin-dot="${index}" aria-label="${escapeHtml(label)}"></button>`).join("");
    const steps = fields.map((field, index) => checkinStep(index, totalSteps, field)).join("");
    return `<div class="plan-progress calm-progress">
      <section class="ios-tile calm-hero">
        <p class="plan-kicker">${escapeHtml(forward.kicker)}</p>
        <h2>${escapeHtml(forward.title)}</h2>
        <p class="ios-hero-sub">${escapeHtml(forward.detail)}</p>
      </section>
      <section class="ios-tile calm-chart">
        <h2 class="calm-chart-title">Debt and net worth</h2>
        <p class="snapshot-note">Tracked net worth is cash savings minus debt. Property and other assets are not included.</p>
        <div class="snapshot-chart inspect-host">${inspectChart(points)}</div>
      </section>
      <section class="ios-tile">
        <div class="ios-head"><h2>Check-ins</h2></div>
        <div class="ios-list">${checkinRows.slice(0, 3).map(checkinLine).join("") || `<p class="ios-s">No check‑ins yet.</p>`}</div>
        ${checkinRows.length > 3 ? `<details class="ios-more"><summary>Show all</summary><div class="ios-list">${checkinRows.slice(3).map(checkinLine).join("")}</div></details>` : ""}
      </section>
      <section class="my-plan-block plan-checkin">
        <button class="btn btn-primary ai-fill-press" type="button" data-ai-fill="checkin">Fill with AI</button>
        <button class="ios-row ios-checkin" type="button" data-checkin-open><span class="v31-checkin-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v5m10-5v5M3 11h18m-13 4 3 3 5-5"/></svg></span><span class="ios-main"><span class="ios-t">${saved ? "Update this month" : "Start check‑in"}</span><span class="ios-s">${escapeHtml(savedLabel)} · about 2 minutes</span></span><span class="ios-pill">${saved ? "Update" : "Start"}</span></button>
        ${saved ? `<p class="ios-s${celebrate ? " is-celebrate" : ""}">${escapeHtml(savedLabel)} is saved. You can update it any time.</p>` : ""}
        <form id="checkinForm" class="checkin-form checkin-flow" hidden>
          <input type="hidden" name="month" value="${escapeHtml(month)}">
          <div class="checkin-flow-bar">
            <div class="checkin-dots" role="group" aria-label="Check-in progress">${dots}</div>
            <button class="checkin-close" type="button" data-checkin-close>See the chart</button>
          </div>
          ${steps}
          <div class="checkin-step" data-step="${fields.length}">
            <p class="checkin-kicker">Step ${fields.length + 1} of ${totalSteps}</p>
            <label class="checkin-wide">One win, if you want<textarea class="snapshot-input" name="win" maxlength="280" placeholder="Optional">${escapeHtml(previous && previous.win || "")}</textarea></label>
            <label class="checkin-switch"><input type="checkbox" name="shareWin"${previous && previous.shareWin ? " checked" : ""}><span class="checkin-switch-ui" aria-hidden="true"></span><span>Save this win with the check‑in</span></label>
            <p class="checkin-hint">Optional. A sentence is enough.</p>
          </div>
          <div class="checkin-step" data-step="${fields.length + 1}">
            <p class="checkin-kicker">Step ${totalSteps} of ${totalSteps}</p>
            <h3>Ready to save</h3>
            <dl class="checkin-review" data-checkin-review></dl>
            <p class="checkin-hint">This month's check‑in is not a yearly total. You can change it later.</p>
          </div>
          <p class="checkin-autosave" id="checkinAutosave" aria-live="polite"></p>
          <div class="ios-keypad" aria-hidden="false">
            ${["1","2","3","4","5","6","7","8","9",".","0","back"].map(key => `<button type="button" class="ios-key" data-key="${key}">${key === "back" ? "⌫" : key}</button>`).join("")}
          </div>
          <div class="checkin-nav">
            <p class="snapshot-error" id="checkinError" hidden></p>
            <div class="checkin-nav-actions">
              <button class="btn btn-ghost" type="button" data-checkin-back hidden>Back</button>
              <button class="btn btn-primary" type="button" data-checkin-next>Continue</button>
              <button class="btn btn-primary btn-morph" type="submit">Save this month</button>
            </div>
          </div>
        </form>
      </section>
      ${milestoneLine(reached)}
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
    moneyHtml,
    debtHtml,
    emptyHtml,
    progressHtml,
    readMonthlyAmount,
    milestones,
    progressPoints,
    checkinDue,
    checkinsThisMonth,
    snapshotPoint,
    monthDistance,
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
