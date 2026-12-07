"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SurplusSnapshot = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const FREQUENCIES = [
    { id: "weekly", label: "Every week" },
    { id: "biweekly", label: "Every 2 weeks" },
    { id: "semimonthly", label: "Twice a month" },
    { id: "monthly", label: "Once a month" },
    { id: "varies", label: "It varies — monthly average" }
  ];

  function blankIncome(who) {
    return { label: "", who: who || "me", amount: "", frequency: "weekly", changesALot: false, card: false };
  }

  function blankDebt() {
    return { name: "", who: "me", balance: "", minimum: "", interestRate: "", unknownRate: false, card: false };
  }

  function freshDraft() {
    return {
      householdType: "",
      moneySplit: "",
      income: [blankIncome("me")],
      billsMonthly: "",
      debtTotal: "",
      debts: [],
      setAsidesMonthly: "",
      matchOffered: "",
      matchFull: ""
    };
  }

  function stepsFor(draft) {
    const steps = ["household"];
    if (draft && draft.householdType === "with_partner") steps.push("split");
    steps.push("income", "bills", "debts", "result");
    return steps;
  }

  function moneyNumber(value) {
    if (value === "" || value == null) return null;
    const parsed = Number(String(value).replace(/[$,\s]/g, ""));
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Math.round(parsed * 100) / 100;
  }

  function payloadFromDraft(draft) {
    const source = draft || freshDraft();
    const withPartner = source.householdType === "with_partner";
    const income = (Array.isArray(source.income) ? source.income : []).map(stream => ({
      label: String(stream.label || "").trim() || "Paycheck",
      who: withPartner && stream.who === "partner" ? "partner" : "me",
      amount: moneyNumber(stream.amount),
      frequency: FREQUENCIES.some(item => item.id === stream.frequency) ? stream.frequency : "monthly",
      changesALot: Boolean(stream.changesALot)
    })).filter(stream => stream.amount != null && stream.amount > 0);

    const body = {
      householdType: withPartner ? "with_partner" : "just_me",
      income,
      asOf: new Date().toISOString().slice(0, 10)
    };
    if (withPartner && (source.moneySplit === "share_everything" || source.moneySplit === "separate")) {
      body.moneySplit = source.moneySplit;
    }
    const bills = moneyNumber(source.billsMonthly);
    if (bills != null) body.billsMonthly = bills;
    const debtTotal = moneyNumber(source.debtTotal);
    const debts = (Array.isArray(source.debts) ? source.debts : []).map(debt => {
      const balance = moneyNumber(debt.balance);
      const minimum = moneyNumber(debt.minimum);
      if ((balance == null || balance <= 0) && (minimum == null || minimum <= 0)) return null;
      const row = {
        name: String(debt.name || "").trim() || "Debt",
        who: debt.who === "partner" || debt.who === "shared" ? debt.who : "me",
        type: debt.card ? "card" : "other",
        balance: balance || 0,
        minimum: minimum || 0
      };
      if (!debt.unknownRate) {
        const rate = moneyNumber(debt.interestRate);
        if (rate != null) row.interestRate = rate;
      }
      return row;
    }).filter(Boolean);
    if (debts.length) body.debts = debts;
    else if (debtTotal != null && debtTotal > 0) body.debtTotal = debtTotal;
    const setAside = moneyNumber(source.setAsidesMonthly);
    if (setAside != null && setAside > 0) {
      body.setAsides = [{ label: "Costs that are not monthly", monthly: setAside }];
    }
    if (source.matchOffered === "yes" || source.matchOffered === "no" || source.matchOffered === "not_sure") {
      body.retirementMatch = {
        me: {
          offered: source.matchOffered,
          gettingFull: source.matchOffered === "yes" ? (source.matchFull || "not_sure") : "not_sure"
        }
      };
    }
    return body;
  }

  function canContinue(draft, step) {
    const payload = payloadFromDraft(draft);
    if (step === "household") return draft.householdType === "just_me" || draft.householdType === "with_partner";
    if (step === "split") return draft.moneySplit === "share_everything" || draft.moneySplit === "separate";
    if (step === "income") return payload.income.length > 0;
    if (step === "bills") return Object.prototype.hasOwnProperty.call(payload, "billsMonthly");
    return true;
  }

  function readyToSave(draft) {
    const payload = payloadFromDraft(draft);
    return payload.income.length > 0 && Object.prototype.hasOwnProperty.call(payload, "billsMonthly");
  }

  function formatMoney(amount) {
    const number = Number(amount);
    if (!Number.isFinite(number)) return "$0";
    const sign = number < 0 ? "-" : "";
    return sign + Math.abs(number).toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: Number.isInteger(number) ? 0 : 2
    });
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    }[character]));
  }

  function draftFromAnswers(answers) {
    const source = answers && typeof answers === "object" ? answers : {};
    const income = Array.isArray(source.income) && source.income.length
      ? source.income.map(stream => ({
        label: stream.label || "",
        who: stream.who === "partner" ? "partner" : "me",
        amount: stream.amount == null ? "" : String(stream.amount),
        frequency: stream.frequency || "monthly",
        changesALot: Boolean(stream.changesALot)
      }))
      : [blankIncome("me")];
    const match = source.retirementMatch && source.retirementMatch.me ? source.retirementMatch.me : {};
    const billLines = Array.isArray(source.bills) ? source.bills : [];
    const billsMonthly = source.billsMonthly != null
      ? source.billsMonthly
      : billLines.reduce((sum, bill) => sum + (Number(bill.monthly) || 0), 0);
    return {
      householdType: source.householdType === "with_partner" ? "with_partner" : (source.householdType ? "just_me" : ""),
      moneySplit: source.moneySplit || "",
      income,
      billsMonthly: source.householdType && (source.billsMonthly != null || billLines.length) ? String(billsMonthly || 0) : "",
      debtTotal: source.debtTotal == null ? "" : String(source.debtTotal),
      debts: (Array.isArray(source.debts) ? source.debts : []).map(debt => ({
        name: debt.name || "",
        who: debt.who || "me",
        balance: debt.balance == null ? "" : String(debt.balance),
        minimum: debt.minimum == null ? "" : String(debt.minimum),
        interestRate: debt.interestRate == null ? "" : String(debt.interestRate),
        unknownRate: debt.interestRate == null,
        card: debt.type === "card"
      })),
      setAsidesMonthly: Array.isArray(source.setAsides) && source.setAsides[0]
        ? String(source.setAsides[0].monthly || "")
        : "",
      matchOffered: match.offered || "",
      matchFull: match.gettingFull || ""
    };
  }

  const STEP_COPY = {
    household: {
      kicker: "Your household",
      title: "Who is this plan for?",
      help: "About 5 minutes. Rough numbers are fine. You can change them anytime."
    },
    split: {
      kicker: "Your household",
      title: "How do you handle money together?",
      help: "This version has two choices. You can still note who pays a bill later."
    },
    income: {
      kicker: "Pay",
      title: "What paychecks come in?",
      help: "Add every paycheck. One take-home amount, and how often it shows up. Not a yearly number."
    },
    bills: {
      kicker: "Bills",
      title: "About how much are the must-pay bills each month?",
      help: "One rough total. Rent, phone, groceries, the truck. You can split them later."
    },
    debts: {
      kicker: "Debts",
      title: "Any debt to include?",
      help: "Optional. A rough total is enough. Add a debt only if you want it listed."
    },
    setaside: {
      kicker: "Optional",
      title: "Anything that does not come every month?",
      help: "Tools, truck repairs, holidays, dues. Enter about how much that is per month. Skip if you are not sure."
    },
    match: {
      kicker: "Optional",
      title: "Does a job match retirement savings?",
      help: "If the job adds money when you save for retirement, getting the full match is part of your pay."
    },
    result: {
      kicker: "Your plan",
      title: "Here is the plan.",
      help: "Built from the numbers you just entered."
    }
  };

  function createController(options) {
    const hooks = options || {};
    const overlay = hooks.overlay;
    const banner = hooks.banner;
    const progress = overlay ? overlay.querySelector("#snapshotProgress") : null;
    const body = overlay ? overlay.querySelector("#snapshotBody") : null;
    const saveLine = overlay ? overlay.querySelector("#snapshotSave") : null;
    let draft = freshDraft();
    let stepIndex = 0;
    let extraStep = null;
    let saveTimer = null;
    let dismissed = false;
    let lastPlan = null;
    let saving = false;
    let touched = false;
    let opened = false;

    function storageKey() {
      const email = hooks.getMember && hooks.getMember() ? hooks.getMember().email : "member";
      return `surplus.snapshot.draft.v1:${String(email || "member").toLowerCase()}`;
    }

    function writeLocal() {
      try {
        localStorage.setItem(storageKey(), JSON.stringify(draft));
      } catch (error) {
        // A private browser can block storage. The account save still runs.
      }
    }

    function readLocal() {
      try {
        const raw = localStorage.getItem(storageKey());
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? { ...freshDraft(), ...parsed } : null;
      } catch (error) {
        return null;
      }
    }

    function clearLocal() {
      try {
        localStorage.removeItem(storageKey());
      } catch (error) {
        // Ignore storage failures.
      }
    }

    function setSaveStatus(text) {
      if (saveLine) saveLine.textContent = text || "";
    }

    function currentStep() {
      if (extraStep) return extraStep;
      const steps = stepsFor(draft);
      return steps[Math.min(stepIndex, steps.length - 1)];
    }

    function renderProgress() {
      if (!progress) return;
      const steps = stepsFor(draft);
      const active = extraStep ? steps.length : stepIndex + 1;
      progress.innerHTML = steps.map((step, index) => (
        `<div class="wizard-dot${index <= (extraStep ? steps.length - 1 : stepIndex) ? " active" : ""}"></div>`
      )).join("");
      progress.setAttribute("aria-label", extraStep ? "Optional detail" : `Question ${active} of ${steps.length}`);
    }

    function choice(value, current, label, description) {
      const selected = value === current;
      return `<button class="wizard-opt${selected ? " selected" : ""}" type="button" data-choice="${escapeHtml(value)}" aria-pressed="${selected}">
        <span class="wizard-opt-text"><span class="wizard-opt-title">${escapeHtml(label)}</span>${description ? `<span class="wizard-opt-desc">${escapeHtml(description)}</span>` : ""}</span>
        <span class="wizard-opt-check" aria-hidden="true">${selected ? "✓" : ""}</span>
      </button>`;
    }

    function incomeEditor() {
      const withPartner = draft.householdType === "with_partner";
      return `${draft.income.map((stream, index) => {
        const amountLabel = stream.frequency === "varies" ? "Monthly average take-home" : "Take-home each paycheck";
        return `<fieldset class="snapshot-stream" data-stream="${index}">
          <legend>Paycheck ${index + 1}</legend>
          <label class="snapshot-label">What should we call it?
            <input class="snapshot-input" data-field="label" value="${escapeHtml(stream.label)}" placeholder="Warehouse job" autocomplete="off">
          </label>
          ${withPartner ? `<div class="snapshot-pills" role="group" aria-label="Whose paycheck">
            <button class="snapshot-pill${stream.who !== "partner" ? " selected" : ""}" type="button" data-field="who" data-value="me">Mine</button>
            <button class="snapshot-pill${stream.who === "partner" ? " selected" : ""}" type="button" data-field="who" data-value="partner">Partner's</button>
          </div>` : ""}
          <label class="snapshot-label">${amountLabel}
            <input class="snapshot-input snapshot-money" data-field="amount" inputmode="decimal" value="${escapeHtml(stream.amount)}" placeholder="0">
          </label>
          <label class="snapshot-label">How often does it come?
            <select class="snapshot-input" data-field="frequency">
              ${FREQUENCIES.map(item => `<option value="${item.id}"${item.id === stream.frequency ? " selected" : ""}>${escapeHtml(item.label)}</option>`).join("")}
            </select>
          </label>
          <label class="snapshot-check"><input type="checkbox" data-field="changesALot"${stream.changesALot ? " checked" : ""}> This pay changes a lot</label>
          ${draft.income.length > 1 ? `<button class="wizard-skip" type="button" data-remove-stream="${index}">Remove this paycheck</button>` : ""}
        </fieldset>`;
      }).join("")}
      <button class="snapshot-add" type="button" data-add-stream>Add another paycheck</button>`;
    }

    function debtEditor() {
      const withPartner = draft.householdType === "with_partner";
      const rows = draft.debts.map((debt, index) => `<fieldset class="snapshot-stream" data-debt="${index}">
        <legend>Debt ${index + 1}</legend>
        <label class="snapshot-label">Name
          <input class="snapshot-input" data-field="name" value="${escapeHtml(debt.name)}" placeholder="Card">
        </label>
        <div class="snapshot-pills" role="group" aria-label="Whose debt">
          <button class="snapshot-pill${debt.who === "me" ? " selected" : ""}" type="button" data-field="who" data-value="me">Mine</button>
          ${withPartner ? `<button class="snapshot-pill${debt.who === "partner" ? " selected" : ""}" type="button" data-field="who" data-value="partner">Partner's</button>
          <button class="snapshot-pill${debt.who === "shared" ? " selected" : ""}" type="button" data-field="who" data-value="shared">Shared</button>` : ""}
        </div>
        <label class="snapshot-label">Balance still owed
          <input class="snapshot-input" data-field="balance" inputmode="decimal" value="${escapeHtml(debt.balance)}" placeholder="0">
        </label>
        <label class="snapshot-label">Monthly payment
          <input class="snapshot-input" data-field="minimum" inputmode="decimal" value="${escapeHtml(debt.minimum)}" placeholder="0">
        </label>
        <label class="snapshot-label">Interest rate, if you know it
          <input class="snapshot-input" data-field="interestRate" inputmode="decimal" value="${escapeHtml(debt.interestRate)}" placeholder="Optional" ${debt.unknownRate ? "disabled" : ""}>
        </label>
        <label class="snapshot-check"><input type="checkbox" data-field="unknownRate"${debt.unknownRate ? " checked" : ""}> I don't know the rate</label>
        <label class="snapshot-check"><input type="checkbox" data-field="card"${debt.card ? " checked" : ""}> This is a credit card</label>
        <button class="wizard-skip" type="button" data-remove-debt="${index}">Remove this debt</button>
      </fieldset>`).join("");
      return `<label class="snapshot-label">Rough total still owed
        <input class="snapshot-input snapshot-money" id="snapshotDebtTotal" inputmode="decimal" value="${escapeHtml(draft.debtTotal)}" placeholder="Skip if you are not sure">
      </label>
      ${rows}
      <button class="snapshot-add" type="button" data-add-debt>Add a debt</button>`;
    }

    function resultHtml() {
      if (!lastPlan) return `<p class="wizard-help">Add a paycheck and a monthly bills total to see the plan.</p>`;
      const plan = lastPlan;
      const household = plan.household || {};
      const yearly = household.yearly || {};
      const monthly = household.monthly || {};
      const streams = household.streams || [];
      const debts = (household.debts && household.debts.items) || [];
      const order = (household.debts && household.debts.order) || [];
      const withPartner = plan.householdType === "with_partner" && plan.people && plan.people.partner;
      const separate = plan.follows === "each-person";
      const checks = checksEachMonth(streams);
      const goalMonthly = (Number(household.goalAmount) || 0) + (Number(household.extraToGoal) || 0);
      const debtBalance = debts.reduce((sum, debt) => sum + (Number(debt.balance) || 0), 0);
      const slow = Number(household.slowMonthNumber) || 0;
      const billItems = ((plan.people && plan.people.me && plan.people.me.bills && plan.people.me.bills.items) || [])
        .filter(item => Number(item.monthly) > 0);
      const incomeMonthly = streams.reduce((sum, stream) => sum + (Number(stream.monthly) || 0), 0);
      const incomeYearly = streams.reduce((sum, stream) => sum + (Number(stream.yearly) || 0), 0);
      const sameFrequency = streams.length > 0 && streams.every(stream => stream.frequency === streams[0].frequency);

      const moneyRows = [
        ["Bills", Number(monthly.mustPay) || 0],
        ["Debt payments", Number(monthly.debtMinimums) || 0],
        ["Set-asides", Number(monthly.setAsides) || 0],
        ["Goal", goalMonthly],
        ["Yours to spend", Number(household.spendingAmount) || 0]
      ];

      return `<div class="snapshot-cards">
          ${statCard("Monthly income", formatMoney(monthly.takeHome))}
          ${statCard("Monthly bills", formatMoney(monthly.mustPay))}
          ${statCard("Slow-month number", formatMoney(slow), slow < 0 ? "bad" : "good")}
          ${statCard("Total debt", formatMoney(debtBalance))}
          ${statCard(`Stage ${household.stage && household.stage.number || ""}`, household.stage && household.stage.name || "Not set", "stage")}
        </div>
        ${household.note ? `<p class="snapshot-note">${escapeHtml(household.note)}</p>` : ""}
        ${separate ? `<p class="snapshot-note">Each person follows their own plan. The household column is the combined total.</p>` : ""}
        <div class="snapshot-charts">
          ${moneyChart(moneyRows)}
          ${withPartner ? coupleChart(plan.people.me, plan.people.partner) : ""}
          ${debtChart(order.length ? order : debts, household.debts || {})}
        </div>
        ${incomeTable(streams, incomeMonthly, incomeYearly, sameFrequency)}
        ${billsTable(billItems, Number(monthly.mustPay) || 0)}
        ${debtsTable(debts, order)}
        ${splitTable(moneyRows, checks, sameFrequency)}
        ${peopleTable(plan, withPartner, monthly, goalMonthly, debtBalance)}
        ${moveCards(separate ? null : household.moves, separate ? plan.people : null)}
        <p class="snapshot-disclaimer">${escapeHtml(plan.disclaimer || "This is an educational plan, not financial, tax, or credit advice.")}</p>`;
    }

    function statCard(label, value, tone) {
      return `<article class="snapshot-card${tone ? ` ${tone}` : ""}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></article>`;
    }

    function checksEachMonth(streams) {
      const per = { weekly: 4.33, biweekly: 2.17, semimonthly: 2, monthly: 1, varies: 1 };
      const income = streams.reduce((sum, stream) => sum + (Number(stream.monthly) || 0), 0);
      if (income <= 0) return per[streams[0] && streams[0].frequency] || 1;
      return streams.reduce((sum, stream) => sum + (Number(stream.monthly) || 0) * (per[stream.frequency] || 1), 0) / income;
    }

    function sheet(title, table) {
      return `<section class="snapshot-sheet"><h3>${escapeHtml(title)}</h3><div class="snapshot-table-wrap">${table}</div></section>`;
    }

    function incomeTable(streams, monthlyTotal, yearlyTotal, sameFrequency) {
      const paycheckTotal = sameFrequency
        ? streams.reduce((sum, stream) => sum + (Number(stream.amount) || 0), 0)
        : null;
      const rows = streams.map(stream => `<tr>
          <th scope="row">${escapeHtml(stream.label)}</th>
          <td>${escapeHtml(stream.whoLabel || "")}</td>
          <td class="num">${escapeHtml(formatMoney(stream.amount))}</td>
          <td>${escapeHtml(stream.frequencyLabel || "")}</td>
          <td class="num">${escapeHtml(formatMoney(stream.monthly))}</td>
          <td class="num">${escapeHtml(formatMoney(stream.yearly))}</td>
        </tr>`).join("");
      return sheet("Income", `<table class="snapshot-table">
        <caption>Income streams</caption>
        <thead><tr><th>Name</th><th>Whose</th><th class="num">Per paycheck</th><th>How often</th><th class="num">Monthly</th><th class="num">Yearly</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="6">No paycheck yet</td></tr>`}</tbody>
        <tfoot><tr><th scope="row">Total</th><td></td><td class="num">${paycheckTotal == null ? "—" : escapeHtml(formatMoney(paycheckTotal))}</td><td></td><td class="num">${escapeHtml(formatMoney(monthlyTotal))}</td><td class="num">${escapeHtml(formatMoney(yearlyTotal))}</td></tr></tfoot>
      </table>`);
    }

    function billsTable(items, monthlyTotal) {
      const rows = (items.length ? items : [{ label: "Must-pay bills", monthly: monthlyTotal }]).map(item => `<tr>
          <th scope="row">${escapeHtml(item.label || "Bills")}</th>
          <td class="num">${escapeHtml(formatMoney(item.monthly))}</td>
          <td class="num">${escapeHtml(formatMoney((Number(item.monthly) || 0) * 12))}</td>
        </tr>`).join("");
      const total = items.length ? items.reduce((sum, item) => sum + (Number(item.monthly) || 0), 0) : monthlyTotal;
      return sheet("Bills", `<table class="snapshot-table">
        <caption>Monthly bills</caption>
        <thead><tr><th>Name</th><th class="num">Monthly</th><th class="num">Yearly</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th scope="row">Total</th><td class="num">${escapeHtml(formatMoney(total))}</td><td class="num">${escapeHtml(formatMoney(total * 12))}</td></tr></tfoot>
      </table>`);
    }

    function debtsTable(debts, order) {
      if (!debts.length) {
        return sheet("Debts", `<table class="snapshot-table"><caption>Debts</caption><tbody><tr><td>No debt listed</td></tr></tbody></table>`);
      }
      const rows = debts.map(debt => {
        const rank = order.findIndex(item => item.name === debt.name && item.who === debt.who);
        const rate = debt.rateAssumed ? "24%" : (debt.interestRate ? `${debt.interestRate}%` : "—");
        return `<tr>
          <th scope="row">${escapeHtml(debt.name)}</th>
          <td>${escapeHtml(debt.whoLabel || "")}</td>
          <td class="num">${escapeHtml(formatMoney(debt.balance))}</td>
          <td class="num">${escapeHtml(formatMoney(debt.minimum))}</td>
          <td class="num">${escapeHtml(rate)}</td>
          <td class="num">${rank >= 0 ? rank + 1 : "—"}</td>
        </tr>`;
      }).join("");
      const balance = debts.reduce((sum, debt) => sum + (Number(debt.balance) || 0), 0);
      const minimum = debts.reduce((sum, debt) => sum + (Number(debt.minimum) || 0), 0);
      return sheet("Debts", `<table class="snapshot-table">
        <caption>Debts, highest interest first in the payoff order</caption>
        <thead><tr><th>Name</th><th>Whose</th><th class="num">Balance</th><th class="num">Minimum</th><th class="num">Rate</th><th class="num">Payoff order</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th scope="row">Total</th><td></td><td class="num">${escapeHtml(formatMoney(balance))}</td><td class="num">${escapeHtml(formatMoney(minimum))}</td><td></td><td></td></tr></tfoot>
      </table>`);
    }

    function splitTable(rows, checks, sameFrequency) {
      const body = rows.map(([label, monthly]) => `<tr>
          <th scope="row">${escapeHtml(label)}</th>
          <td class="num">${escapeHtml(formatMoney(monthly / (checks || 1)))}</td>
          <td class="num">${escapeHtml(formatMoney(monthly))}</td>
          <td class="num">${escapeHtml(formatMoney(monthly * 12))}</td>
        </tr>`).join("");
      const total = rows.reduce((sum, row) => sum + row[1], 0);
      return sheet("Paycheck split", `<table class="snapshot-table">
        <caption>Where each paycheck goes${sameFrequency ? "" : ". Per paycheck is averaged because the paychecks come on different schedules."}</caption>
        <thead><tr><th>Bucket</th><th class="num">Per paycheck</th><th class="num">Monthly</th><th class="num">Yearly</th></tr></thead>
        <tbody>${body}</tbody>
        <tfoot><tr><th scope="row">Total</th><td class="num">${escapeHtml(formatMoney(total / (checks || 1)))}</td><td class="num">${escapeHtml(formatMoney(total))}</td><td class="num">${escapeHtml(formatMoney(total * 12))}</td></tr></tfoot>
      </table>`);
    }

    function peopleTable(plan, withPartner, monthly, goalMonthly, debtBalance) {
      const me = plan.people && plan.people.me;
      const partner = withPartner ? plan.people.partner : null;
      if (!me) return "";
      const cell = person => ({
        income: person && person.bringsIn ? person.bringsIn.monthly : 0,
        bills: person && person.bills ? person.bills.monthly : 0,
        debt: person && person.owes ? Number(person.owes.balance) || 0 : 0,
        goal: person ? person.goalMoney : 0,
        spend: person ? person.spendingMoney : 0
      });
      const mine = cell(me);
      const theirs = cell(partner);
      const rows = [
        ["Monthly income", mine.income, theirs.income, monthly.takeHome],
        ["Bills", mine.bills, theirs.bills, monthly.mustPay],
        ["Debt", mine.debt, theirs.debt, debtBalance],
        ["Goal money", mine.goal, theirs.goal, goalMonthly],
        ["Yours to spend", mine.spend, theirs.spend, plan.household && plan.household.spendingAmount]
      ];
      return sheet("Each person", `<table class="snapshot-table">
        <caption>You, your partner, and the household</caption>
        <thead><tr><th></th><th class="num">You</th>${withPartner ? `<th class="num">Partner</th>` : ""}<th class="num">Household</th></tr></thead>
        <tbody>${rows.map(row => `<tr><th scope="row">${escapeHtml(row[0])}</th><td class="num">${escapeHtml(formatMoney(row[1]))}</td>${withPartner ? `<td class="num">${escapeHtml(formatMoney(row[2]))}</td>` : ""}<td class="num">${escapeHtml(formatMoney(row[3]))}</td></tr>`).join("")}</tbody>
      </table>`);
    }

    function moveCards(moves, people) {
      const cards = list => (list || []).map((move, index) => `<article class="snapshot-move"><strong>${index + 1}. ${escapeHtml(move.title)}</strong><p>${escapeHtml(move.detail)}</p></article>`).join("");
      if (moves && moves.length) {
        return `<section class="snapshot-sheet"><h3>Next 3 moves</h3><div class="snapshot-move-row">${cards(moves)}</div></section>`;
      }
      if (!people) return "";
      return ["me", "partner"].filter(who => people[who] && people[who].plan).map(who => {
        const person = people[who];
        return `<section class="snapshot-sheet"><h3>${escapeHtml(person.label)}: next 3 moves</h3><div class="snapshot-move-row">${cards(person.plan.moves)}</div></section>`;
      }).join("");
    }

    function moneyChart(rows) {
      const slices = rows.filter(row => row[1] > 0);
      const total = slices.reduce((sum, row) => sum + row[1], 0);
      const colors = ["#c4a15a", "#d7c4a1", "#7f9a78", "#efe2b8", "#8d8880"];
      const label = slices.map(row => `${row[0]} ${formatMoney(row[1])}`).join(", ") || "No money assigned yet";
      let offset = 0;
      const radius = 36;
      const circumference = 2 * Math.PI * radius;
      const rings = total > 0 ? slices.map((row, index) => {
        const length = row[1] / total * circumference;
        const circle = `<circle r="${radius}" cx="56" cy="56" fill="none" stroke="${colors[index % colors.length]}" stroke-width="14" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}"></circle>`;
        offset += length;
        return circle;
      }).join("") : `<circle r="${radius}" cx="56" cy="56" fill="none" stroke="#3a3834" stroke-width="14"></circle>`;
      const legend = slices.map((row, index) => `<li><i style="background:${colors[index % colors.length]}"></i>${escapeHtml(row[0])}<b>${escapeHtml(formatMoney(row[1]))}</b></li>`).join("");
      return `<section class="snapshot-chart"><h3>Where the month goes</h3>
        <div class="snapshot-donut">
          <svg viewBox="0 0 112 112" role="img" aria-label="Where the monthly money goes: ${escapeHtml(label)}">
            <title>Where the monthly money goes</title>
            <g transform="rotate(-90 56 56)">${rings}</g>
          </svg>
          <ul class="snapshot-legend">${legend || "<li>Nothing to chart yet</li>"}</ul>
        </div>
      </section>`;
    }

    function coupleChart(me, partner) {
      const owed = person => (Number(person.owes && person.owes.balance) || 0) + (Number(person.owes && person.owes.sharedBalance) || 0);
      const values = [
        ["You", Number(me.bringsIn && me.bringsIn.monthly) || 0, owed(me)],
        ["Partner", Number(partner.bringsIn && partner.bringsIn.monthly) || 0, owed(partner)]
      ];
      const max = Math.max(1, ...values.flatMap(row => [row[1], row[2]]));
      const height = value => Math.max(value > 0 ? 3 : 0, value / max * 72);
      const bars = values.map((row, index) => {
        const x = 28 + index * 110;
        const incomeH = height(row[1]);
        const debtH = height(row[2]);
        return `<text x="${x + 20}" y="102" text-anchor="middle" fill="currentColor" font-size="11">${escapeHtml(row[0])}</text>
          <rect x="${x}" y="${88 - incomeH}" width="16" height="${incomeH}" fill="#c4a15a" rx="2"><title>${escapeHtml(row[0])} income ${escapeHtml(formatMoney(row[1]))}</title></rect>
          <rect x="${x + 22}" y="${88 - debtH}" width="16" height="${debtH}" fill="#c47b7b" rx="2"><title>${escapeHtml(row[0])} debt ${escapeHtml(formatMoney(row[2]))}</title></rect>`;
      }).join("");
      const summary = values.map(row => `${row[0]} income ${formatMoney(row[1])}, debt ${formatMoney(row[2])}`).join(". ");
      return `<section class="snapshot-chart"><h3>Income and debt</h3>
        <svg viewBox="0 0 240 112" role="img" aria-label="Income and debt by person. ${escapeHtml(summary)}">
          <title>Income and debt by person</title>
          ${bars}
        </svg>
        <ul class="snapshot-legend"><li><i style="background:#c4a15a"></i>Income</li><li><i style="background:#c47b7b"></i>Debt</li></ul>
      </section>`;
    }

    function debtChart(debts, payoff) {
      const dated = payoff.debtFreeLabel ? `Debt-free ${payoff.debtFreeLabel}` : (payoff.warning ? "Not paid off within 50 years" : "No payoff date yet");
      if (!debts.length) {
        return `<section class="snapshot-chart wide"><h3>Debt payoff</h3><p class="snapshot-note">No debt listed.</p></section>`;
      }
      const max = Math.max(1, ...debts.map(debt => Number(debt.balance) || 0));
      const height = 28 + debts.length * 26;
      const bars = debts.map((debt, index) => {
        const width = Math.max(4, ((Number(debt.balance) || 0) / max) * 150);
        const y = 16 + index * 26;
        return `<text x="0" y="${y + 10}" fill="currentColor" font-size="11">${index + 1}. ${escapeHtml(debt.name)}</text>
          <rect x="118" y="${y}" width="${width}" height="12" fill="#c4a15a" rx="2"></rect>
          <text x="${124 + width}" y="${y + 10}" fill="currentColor" font-size="11">${escapeHtml(formatMoney(debt.balance))}</text>`;
      }).join("");
      return `<section class="snapshot-chart wide"><h3>Debt payoff</h3>
        <svg viewBox="0 0 360 ${height}" role="img" aria-label="Debts in payoff order. ${escapeHtml(dated)}. ${debts.map(debt => `${debt.name} ${formatMoney(debt.balance)}`).join(", ")}">
          <title>${escapeHtml(dated)}</title>
          ${bars}
        </svg>
        <p class="snapshot-note">${escapeHtml(dated)}${payoff.payoffMonths ? ` · ${escapeHtml(String(payoff.payoffMonths))} ${payoff.payoffMonths === 1 ? "month" : "months"}` : ""}</p>
      </section>`;
    }

    function render() {
      if (!body) return;
      const step = currentStep();
      const copy = STEP_COPY[step];
      const steps = stepsFor(draft);
      renderProgress();
      const card = overlay && overlay.querySelector(".wizard-card");
      if (card) card.classList.toggle("snapshot-result-card", step === "result");
      let fields = "";
      if (step === "household") {
        fields = `<div class="wizard-options">
          ${choice("just_me", draft.householdType, "Just me", "One person's pay and bills.")}
          ${choice("with_partner", draft.householdType, "Me + partner", "Two people sharing a household.")}
        </div>`;
      } else if (step === "split") {
        fields = `<div class="wizard-options">
          ${choice("share_everything", draft.moneySplit, "We share everything", "One plan. Bills and debt payments come from the combined pay.")}
          ${choice("separate", draft.moneySplit, "We keep money separate", "Each person gets a plan. The household total is shown too.")}
        </div>`;
      } else if (step === "income") fields = incomeEditor();
      else if (step === "bills") {
        fields = `<label class="snapshot-label">Monthly total
          <input class="snapshot-input snapshot-money" id="snapshotBills" inputmode="decimal" value="${escapeHtml(draft.billsMonthly)}" placeholder="0">
        </label>`;
      } else if (step === "debts") fields = debtEditor();
      else if (step === "setaside") {
        fields = `<label class="snapshot-label">About how much a month?
          <input class="snapshot-input snapshot-money" id="snapshotSetAside" inputmode="decimal" value="${escapeHtml(draft.setAsidesMonthly)}" placeholder="0">
        </label>`;
      } else if (step === "match") {
        fields = `<div class="wizard-options">
          ${choice("yes", draft.matchOffered, "Yes", "The job adds money when you save.")}
          ${choice("no", draft.matchOffered, "No", "There is no match.")}
          ${choice("not_sure", draft.matchOffered, "Not sure", "You can check a pay stub later.")}
        </div>
        ${draft.matchOffered === "yes" ? `<p class="snapshot-label">Are you getting the full match?</p><div class="wizard-options">
          ${choice("yes", draft.matchFull, "Yes, the full match", "")}
          ${choice("no", draft.matchFull, "Not yet", "")}
          ${choice("not_sure", draft.matchFull, "Not sure", "")}
        </div>` : ""}`;
      } else fields = resultHtml();

      const continueLabel = step === "result" ? "Use this plan" : "Continue";
      const showDetail = step === "result";
      const aiFill = step === "household" && !extraStep && stepIndex === 0
        ? `<button class="btn btn-primary ai-fill-press" type="button" data-ai-fill="snapshot">Fill with AI</button>`
        : "";
      body.innerHTML = `${aiFill}<div class="wizard-step-label">${escapeHtml(copy.kicker)} · ${extraStep ? "Optional" : `${Math.min(stepIndex + 1, steps.length)} of ${steps.length}`}</div>
        <h2 class="wizard-q" id="snapshotTitle" tabindex="-1">${escapeHtml(copy.title)}</h2>
        <p class="wizard-help">${escapeHtml(copy.help)}</p>
        ${fields}
        <p class="snapshot-error" id="snapshotError" hidden></p>
        <div class="wizard-foot">
          <button class="wizard-skip" type="button" data-back>${stepIndex === 0 && !extraStep ? "Not now" : "Back"}</button>
          <span class="snapshot-foot-actions">
            ${step === "debts" || step === "setaside" || step === "match" ? `<button class="wizard-skip" type="button" data-skip>Skip</button>` : ""}
            ${showDetail ? `<button class="btn btn-ghost" type="button" data-detail>Add more detail</button>` : ""}
            <button class="btn btn-primary" type="button" data-next>${continueLabel}</button>
          </span>
        </div>`;
    }

    function showError(message) {
      const error = body && body.querySelector("#snapshotError");
      if (!error) return;
      error.hidden = !message;
      error.textContent = message || "";
    }

    function rememberInput() {
      touched = true;
      if (!body) return;
      body.querySelectorAll("[data-stream]").forEach(row => {
        const index = Number(row.dataset.stream);
        const stream = draft.income[index];
        if (!stream) return;
        row.querySelectorAll("[data-field]").forEach(field => {
          const name = field.dataset.field;
          if (name === "who") return;
          if (field.type === "checkbox") stream[name] = field.checked;
          else stream[name] = field.value;
        });
      });
      body.querySelectorAll("[data-debt]").forEach(row => {
        const index = Number(row.dataset.debt);
        const debt = draft.debts[index];
        if (!debt) return;
        row.querySelectorAll("[data-field]").forEach(field => {
          const name = field.dataset.field;
          if (name === "who") return;
          if (field.type === "checkbox") debt[name] = field.checked;
          else debt[name] = field.value;
        });
      });
      const bills = body.querySelector("#snapshotBills");
      if (bills) draft.billsMonthly = bills.value;
      const debtTotal = body.querySelector("#snapshotDebtTotal");
      if (debtTotal) draft.debtTotal = debtTotal.value;
      const setAside = body.querySelector("#snapshotSetAside");
      if (setAside) draft.setAsidesMonthly = setAside.value;
    }

    async function saveAccount() {
      writeLocal();
      if (!readyToSave(draft)) {
        setSaveStatus("Saved on this device");
        return null;
      }
      setSaveStatus("Saving…");
      saving = true;
      try {
        const response = await fetch("/api/member/snapshot", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(payloadFromDraft(draft))
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Your snapshot could not be saved.");
        lastPlan = result.snapshot && result.snapshot.plan ? result.snapshot.plan : lastPlan;
        if (result.snapshot && result.snapshot.detailLevel && lastPlan) lastPlan.detailLevel = result.snapshot.detailLevel;
        setSaveStatus("Saved");
        return result;
      } catch (error) {
        setSaveStatus("Saved on this device");
        throw error;
      } finally {
        saving = false;
      }
    }

    function scheduleSave() {
      writeLocal();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveAccount().catch(() => {});
      }, 700);
    }

    function recompute() {
      if (!readyToSave(draft) || !hooks.plan) {
        lastPlan = null;
        return;
      }
      lastPlan = hooks.plan(payloadFromDraft(draft));
    }

    function go(nextIndex, extra) {
      rememberInput();
      extraStep = extra || null;
      if (!extraStep) stepIndex = nextIndex;
      if (currentStep() === "result") recompute();
      render();
      scheduleSave();
      const field = body && body.querySelector("input:not([disabled]), select");
      const title = body && body.querySelector("#snapshotTitle");
      if (field) field.focus();
      else if (title) title.focus();
    }

    function open() {
      if (!overlay) return;
      opened = true;
      const stored = readLocal();
      if (stored) draft = stored;
      stepIndex = 0;
      extraStep = null;
      if (readyToSave(draft)) recompute();
      overlay.classList.add("open");
      overlay.setAttribute("aria-hidden", "false");
      document.body.classList.add("snapshot-open");
      render();
      setSaveStatus("");
    }

    function close() {
      if (!overlay) return;
      rememberInput();
      writeLocal();
      overlay.classList.remove("open");
      overlay.setAttribute("aria-hidden", "true");
      document.body.classList.remove("snapshot-open");
      dismissed = true;
    }

    async function finish() {
      rememberInput();
      if (!readyToSave(draft)) {
        showError("Add a paycheck and a monthly bills total first.");
        return;
      }
      recompute();
      try {
        await saveAccount();
      } catch (error) {
        showError(error.message || "Your snapshot could not be saved.");
        return;
      }
      const onboarding = { ...(hooks.getOnboarding ? hooks.getOnboarding() : {}) };
      onboarding.completed = true;
      onboarding.snapshotCompletedAt = new Date().toISOString();
      onboarding.currentStage = lastPlan && lastPlan.household && lastPlan.household.stage
        ? lastPlan.household.stage.number
        : null;
      onboarding.stage = lastPlan && lastPlan.household && lastPlan.household.stage
        ? lastPlan.household.stage.label
        : onboarding.stage;
      onboarding.goal = lastPlan && lastPlan.household && lastPlan.household.moves && lastPlan.household.moves[0]
        ? lastPlan.household.moves[0].title
        : (lastPlan && lastPlan.household && lastPlan.household.stage ? lastPlan.household.stage.name : onboarding.goal);
      if (hooks.setOnboarding) hooks.setOnboarding(onboarding);
      if (hooks.saveDashboard) {
        try {
          await hooks.saveDashboard();
        } catch (error) {
          showError(error.message || "The plan is saved. The dashboard could not be updated yet.");
          return;
        }
      }
      clearLocal();
      close();
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("surplus-snapshot-saved"));
      if (hooks.refresh) hooks.refresh();
      if (hooks.toast) hooks.toast("Your snapshot is saved.");
    }

    function applyAiDraft(next) {
      const incoming = next && typeof next === "object" ? next : {};
      if (incoming.householdType === "just_me" || incoming.householdType === "with_partner") {
        draft.householdType = incoming.householdType;
        if (draft.householdType !== "with_partner") draft.moneySplit = "";
      }
      if (draft.householdType === "with_partner" && (incoming.moneySplit === "share_everything" || incoming.moneySplit === "separate")) {
        draft.moneySplit = incoming.moneySplit;
      }
      if (Array.isArray(incoming.income) && incoming.income.length) {
        draft.income = incoming.income.map(stream => ({
          label: String(stream.label || ""),
          who: stream.who === "partner" ? "partner" : "me",
          amount: stream.amount == null ? "" : String(stream.amount),
          frequency: FREQUENCIES.some(item => item.id === stream.frequency) ? stream.frequency : "weekly",
          changesALot: stream.changesALot === true,
          card: false
        }));
      }
      if (incoming.billsMonthly != null) draft.billsMonthly = String(incoming.billsMonthly);
      if (incoming.debtTotal != null) draft.debtTotal = String(incoming.debtTotal);
      if (Array.isArray(incoming.debts) && incoming.debts.length) {
        draft.debts = incoming.debts.map(debt => ({
          name: String(debt.name || ""),
          who: debt.who === "partner" || debt.who === "shared" ? debt.who : "me",
          balance: debt.balance == null ? "" : String(debt.balance),
          minimum: debt.minimum == null ? "" : String(debt.minimum),
          interestRate: debt.interestRate == null ? "" : String(debt.interestRate),
          unknownRate: debt.interestRate == null,
          card: debt.card === true
        }));
      }
      if (incoming.setAsidesMonthly != null) draft.setAsidesMonthly = String(incoming.setAsidesMonthly);
      if (incoming.matchOffered === "yes" || incoming.matchOffered === "no" || incoming.matchOffered === "not_sure") {
        draft.matchOffered = incoming.matchOffered;
      }
      if (incoming.matchFull === "yes" || incoming.matchFull === "no" || incoming.matchFull === "not_sure") {
        draft.matchFull = incoming.matchFull;
      }
      touched = true;
      opened = true;
      stepIndex = 0;
      extraStep = null;
      if (overlay) {
        overlay.classList.add("open");
        overlay.setAttribute("aria-hidden", "false");
        document.body.classList.add("snapshot-open");
      }
      render();
      setSaveStatus("");
    }

    function onClick(event) {
      const target = event.target.closest("button");
      if (!target || !body || !body.contains(target)) return;
      if (target.dataset.aiFill) return;
      if (target.dataset.choice && target.closest(".wizard-options")) {
        const step = currentStep();
        if (step === "household") {
          draft.householdType = target.dataset.choice;
          if (draft.householdType !== "with_partner") draft.moneySplit = "";
        } else if (step === "split") draft.moneySplit = target.dataset.choice;
        else if (step === "match") {
          const group = target.parentElement;
          if (group && group.previousElementSibling && /full match/i.test(group.previousElementSibling.textContent || "")) {
            draft.matchFull = target.dataset.choice;
          } else draft.matchOffered = target.dataset.choice;
        }
        const advance = step === "household" || step === "split"
          || (step === "match" && (draft.matchOffered === "no" || draft.matchOffered === "not_sure" || (draft.matchOffered === "yes" && draft.matchFull)));
        if (advance && canContinue(draft, step)) {
          if (extraStep === "match") return go(stepsFor(draft).length - 1, null);
          return go(stepIndex + 1, null);
        }
        render();
        scheduleSave();
        return;
      }
      if (target.dataset.field === "who") {
        const stream = target.closest("[data-stream]");
        const debt = target.closest("[data-debt]");
        if (stream) draft.income[Number(stream.dataset.stream)].who = target.dataset.value;
        if (debt) draft.debts[Number(debt.dataset.debt)].who = target.dataset.value;
        render();
        scheduleSave();
        return;
      }
      if (target.dataset.addStream != null) {
        rememberInput();
        draft.income.push(blankIncome(draft.householdType === "with_partner" ? "me" : "me"));
        render();
        return;
      }
      if (target.dataset.removeStream != null) {
        rememberInput();
        draft.income.splice(Number(target.dataset.removeStream), 1);
        render();
        scheduleSave();
        return;
      }
      if (target.dataset.addDebt != null) {
        rememberInput();
        draft.debts.push(blankDebt());
        render();
        return;
      }
      if (target.dataset.removeDebt != null) {
        rememberInput();
        draft.debts.splice(Number(target.dataset.removeDebt), 1);
        render();
        scheduleSave();
        return;
      }
      if (target.dataset.back != null) {
        if (extraStep === "match") return go(stepIndex, "setaside");
        if (extraStep) return go(stepsFor(draft).length - 1, null);
        if (stepIndex === 0) {
          dismissed = true;
          close();
          syncBanner();
          return;
        }
        return go(stepIndex - 1, null);
      }
      if (target.dataset.skip != null || target.dataset.next != null) {
        rememberInput();
        const step = currentStep();
        if (target.dataset.next != null && !canContinue(draft, step)) {
          showError(step === "income"
            ? "Add the take-home amount for at least one paycheck."
            : step === "bills"
              ? "Enter a monthly amount. Rough is fine."
              : "Choose an answer to continue.");
          return;
        }
        if (step === "result" && target.dataset.next != null) return finish();
        if (extraStep === "setaside") return go(stepIndex, "match");
        if (extraStep === "match") return go(stepsFor(draft).length - 1, null);
        if (target.dataset.detail != null) return go(stepIndex, "setaside");
        return go(stepIndex + 1, null);
      }
    }

    function onInput(event) {
      rememberInput();
      if (event.target && event.target.dataset && event.target.dataset.field === "frequency") render();
      if (event.target && event.target.dataset && (event.target.dataset.field === "unknownRate" || event.target.dataset.field === "card")) render();
      scheduleSave();
    }

    let hasSavedSnapshot = false;

    function syncBanner() {
      const onboarding = hooks.getOnboarding ? hooks.getOnboarding() || {} : {};
      const needsSnapshot = !onboarding.snapshotCompletedAt && !hasSavedSnapshot;
      if (banner) banner.hidden = !needsSnapshot;
    }

    async function onMemberReady() {
      await hydration;
      syncBanner();
      const onboarding = hooks.getOnboarding ? hooks.getOnboarding() || {} : {};
      if (!hasSavedSnapshot && !onboarding.completed && !onboarding.snapshotCompletedAt && !dismissed) open();
    }

    async function hydrate() {
      const local = readLocal();
      if (local) {
        draft = local;
        return;
      }
      try {
        const response = await fetch("/api/member/snapshot", { headers: { Accept: "application/json" } });
        if (!response.ok) return;
        const result = await response.json();
        if (result.snapshot) {
          hasSavedSnapshot = true;
          syncBanner();
        }
        if (!opened && !touched && result.snapshot && result.snapshot.answers) {
          draft = draftFromAnswers(result.snapshot.answers);
          if (overlay && overlay.classList.contains("open")) render();
        }
      } catch (error) {
        // The draft can still be entered by hand.
      }
    }

    if (overlay) {
      overlay.addEventListener("click", onClick);
      overlay.addEventListener("input", onInput);
      overlay.addEventListener("change", onInput);
    }
    document.addEventListener("click", event => {
      if (event.target.closest("[data-snapshot-start]")) open();
    });
    const hydration = hydrate();

    return { open, close, onMemberReady, syncBanner, applyAiDraft };
  }

  let active = null;

  return {
    FREQUENCIES,
    freshDraft,
    stepsFor,
    payloadFromDraft,
    canContinue,
    readyToSave,
    formatMoney,
    draftFromAnswers,
    install(options) {
      active = createController(options);
      return active;
    },
    open() { if (active) active.open(); },
    onMemberReady() { if (active) active.onMemberReady(); },
    syncBanner() { if (active) active.syncBanner(); },
    applyAiDraft(next) { if (active) active.applyAiDraft(next); }
  };
});
