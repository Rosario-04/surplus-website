"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SurplusMemberTools = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MAX_PAYOFF_MONTHS = 600;

  function money(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return 0;
    return Math.round(parsed * 100) / 100;
  }

  function text(value, limit) {
    return String(value || "").trim().slice(0, limit);
  }

  function planDebtPayoff(input = {}) {
    const strategy = input.strategy === "avalanche" ? "avalanche" : "snowball";
    const extraMonthly = money(input.extraMonthly);
    const debts = (Array.isArray(input.debts) ? input.debts : []).map((debt, index) => ({
      id: index,
      name: text(debt && debt.name, 80) || `Debt ${index + 1}`,
      balance: money(debt && debt.balance),
      apr: money(debt && debt.apr),
      minimum: money(debt && debt.minimum)
    })).filter(debt => debt.balance > 0);

    if (!debts.length) {
      return {
        strategy,
        extraMonthly,
        months: 0,
        totalInterest: 0,
        totalPaid: 0,
        order: [],
        payoffOrder: [],
        warning: ""
      };
    }

    const order = debts.slice().sort((a, b) => {
      if (strategy === "avalanche") {
        return b.apr - a.apr || a.balance - b.balance || a.id - b.id;
      }
      return a.balance - b.balance || b.apr - a.apr || a.id - b.id;
    });
    const state = debts.map(debt => ({ ...debt }));
    let months = 0;
    let totalInterest = 0;
    let totalPaid = 0;
    const payoffOrder = [];
    const paidIds = new Set();

    while (state.some(debt => debt.balance > 0) && months < MAX_PAYOFF_MONTHS) {
      months += 1;
      state.forEach(debt => {
        if (debt.balance <= 0) return;
        const interest = Math.round(debt.balance * (debt.apr / 100) / 12 * 100) / 100;
        debt.balance = money(debt.balance + interest);
        totalInterest = money(totalInterest + interest);
      });

      let snowball = extraMonthly;
      state.forEach(debt => {
        if (debt.balance <= 0) {
          snowball = money(snowball + debt.minimum);
          return;
        }
        const payment = Math.min(debt.balance, debt.minimum);
        debt.balance = money(debt.balance - payment);
        totalPaid = money(totalPaid + payment);
        snowball = money(snowball + (debt.minimum - payment));
      });

      order.forEach(target => {
        if (snowball <= 0) return;
        const debt = state.find(item => item.id === target.id);
        if (!debt || debt.balance <= 0) return;
        const payment = Math.min(debt.balance, snowball);
        debt.balance = money(debt.balance - payment);
        totalPaid = money(totalPaid + payment);
        snowball = money(snowball - payment);
      });

      state.forEach(debt => {
        if (debt.balance <= 0 && !paidIds.has(debt.id)) {
          paidIds.add(debt.id);
          payoffOrder.push(debt.name);
        }
      });
    }

    const unfinished = state.some(debt => debt.balance > 0);
    return {
      strategy,
      extraMonthly,
      months: unfinished ? null : months,
      totalInterest,
      totalPaid,
      order: order.map(debt => debt.name),
      payoffOrder,
      warning: unfinished
        ? "These payments do not clear the balances within 50 years. Raise the extra payment or the minimums."
        : ""
    };
  }

  function priceJob(input = {}) {
    const hourly = money(input.hourly);
    const laborHours = money(input.laborHours);
    const travelHours = money(input.travelHours);
    const materials = money(input.materials);
    const overheadPct = money(input.overheadPct);
    const hours = money(laborHours + travelHours);
    const labor = money(hourly * hours);
    const subtotal = money(labor + materials);
    const quote = money(subtotal * (1 + overheadPct / 100));
    return {
      hourly,
      laborHours,
      travelHours,
      materials,
      overheadPct,
      hours,
      labor,
      quote,
      effectiveHourly: hours > 0 ? money(quote / hours) : 0
    };
  }

  function planSinkingFunds(funds) {
    const rows = (Array.isArray(funds) ? funds : []).map(fund => {
      const target = money(fund && fund.target);
      const saved = money(fund && fund.saved);
      const months = Math.max(0, Math.round(Number(fund && fund.months) || 0));
      const gap = money(Math.max(0, target - saved));
      const monthly = months > 0 ? money(gap / months) : null;
      return {
        name: text(fund && fund.name, 80),
        target,
        saved,
        months,
        gap,
        monthly
      };
    }).filter(row => row.name || row.target > 0 || row.saved > 0);
    const scheduled = rows.filter(row => row.monthly !== null);
    return {
      rows,
      totalMonthly: money(scheduled.reduce((sum, row) => sum + row.monthly, 0))
    };
  }

  // Household plan. Every amount a member types is monthly, or one paycheck
  // that we turn into a month. Yearly figures are calculated here.
  // A stream marked "changes a lot" is planned at VARIABLE_PAY_PLAN_SHARE.
  // The rest of that stream goes to the current goal. Tune it in this one place.
  const PLAN_VERSION = 1;
  const VARIABLE_PAY_PLAN_SHARE = 0.85;
  const VARIABLE_PAY_PLAN_PERCENT = Math.round(VARIABLE_PAY_PLAN_SHARE * 100);
  const DEFAULT_GOAL_SHARE = 0.7;
  const EXPENSIVE_DEBT_RATE = 10;
  const ASSUMED_CARD_RATE = 24;
  const SIDE_INCOME_TAX_SHARE = 0.25;
  const SIDE_JOB_SLOW_MONTH_LIMIT = 200;
  const PAY_FREQUENCIES = {
    weekly: { label: "Every week", checksPerMonth: 4.33, numerator: 433, denominator: 100 },
    biweekly: { label: "Every 2 weeks", checksPerMonth: 2.17, numerator: 217, denominator: 100 },
    semimonthly: { label: "Twice a month", checksPerMonth: 2, numerator: 2, denominator: 1 },
    monthly: { label: "Once a month", checksPerMonth: 1, numerator: 1, denominator: 1 },
    varies: { label: "Varies: monthly average", checksPerMonth: null, numerator: 1, denominator: 1, monthlyAverage: true }
  };
  const HOUSEHOLD_TYPES = {
    just_me: "Just me",
    with_partner: "Me + partner"
  };
  const MONEY_SPLITS = {
    share_everything: "We share everything",
    separate: "We keep money separate"
  };
  const WHO_LABELS = { me: "Mine", partner: "Partner's", shared: "Shared" };
  const PERSON_LABELS = { me: "You", partner: "Your partner" };
  const GOALS = {
    cushion: "Build a cushion",
    debt: "Pay off debt",
    side: "Add side income",
    home: "Buy a home",
    invest: "Start investing",
    trade: "Your trade or skill"
  };
  const DEBT_TYPES = {
    card: "Card",
    car: "Car",
    personal: "Personal",
    student: "Student",
    medical: "Medical",
    other: "Other"
  };
  const SET_ASIDE_FIELDS = [
    ["tools", "Tools and gear"],
    ["truckRepairs", "Truck repairs"],
    ["licenses", "Licenses, certifications, and union dues"],
    ["registration", "Car registration"],
    ["holidays", "Holidays and birthdays"],
    ["insurance", "Insurance that isn't monthly"],
    ["sideIncomeTaxes", "Taxes on side income"]
  ];
  const BILL_FIELDS = [
    ["rent", "Rent or mortgage"],
    ["utilities", "Utilities and phone"],
    ["vehicle", "Truck or car"],
    ["groceries", "Groceries"],
    ["childcare", "Childcare or support"],
    ["other", "Other must-pays"]
  ];
  const STAGES = {
    1: { id: "stop-the-leak", name: "Stop the leak" },
    2: { id: "starter-cushion", name: "Build a starter cushion" },
    3: { id: "expensive-debt", name: "Knock out expensive debt" },
    4: { id: "full-cushion", name: "Build a full cushion" },
    5: { id: "grow", name: "Grow and invest" }
  };
  const FORBIDDEN_INPUT_KEY = /^(yearly|peryear|per_year|annual|annualamount|yearlyamount|yearlyirregular|usualcheck|lowestcheck|usual_check|lowest_check|usualpaycheck|lowestpaycheck)$/i;

  function dollarsFromCents(cents) {
    return Math.round(cents) / 100;
  }

  function toCents(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.round(parsed * 100);
  }

  function formatMoney(cents) {
    const negative = cents < 0;
    const abs = Math.abs(Math.round(cents));
    const whole = Math.floor(abs / 100).toLocaleString("en-US");
    const remainder = abs % 100;
    const body = remainder ? `${whole}.${String(remainder).padStart(2, "0")}` : whole;
    return `${negative ? "-$" : "$"}${body}`;
  }

  function clampShare(value, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    if (parsed <= 0) return 0;
    if (parsed >= 1) return 1;
    return Math.round(parsed * 10000) / 10000;
  }

  function shareOfCents(cents, share) {
    if (cents <= 0) return 0;
    const points = Math.round(clampShare(share, 0) * 10000);
    return Math.round(cents * points / 10000);
  }

  function plainKey(value) {
    return String(value || "").trim().toLowerCase().replace(/[_+/]+/g, " ").replace(/\s+/g, " ");
  }

  function yesNoUnsure(value) {
    const key = plainKey(value).replace(/ /g, "_");
    if (["yes", "true", "y"].includes(key)) return "yes";
    if (["no", "false", "n"].includes(key)) return "no";
    return "not_sure";
  }

  function flagOn(value) {
    if (value === true) return true;
    const key = plainKey(value);
    return key === "yes" || key === "true" || key === "y";
  }

  function findForbiddenKey(value, seen) {
    if (!value || typeof value !== "object") return "";
    if (seen.has(value)) return "";
    seen.add(value);
    const entries = Array.isArray(value)
      ? value.map((item, index) => [String(index), item])
      : Object.entries(value);
    for (const [key, child] of entries) {
      if (FORBIDDEN_INPUT_KEY.test(key)) return key;
      const nested = findForbiddenKey(child, seen);
      if (nested) return nested;
    }
    return "";
  }

  function snapshotInputError(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) return "";
    if (input.paycheck != null || input.takeHomePaycheck != null || input.usualCheck != null || input.lowestCheck != null) {
      return "Add each paycheck as its own income line. A household can have more than one.";
    }
    const key = findForbiddenKey(input, new Set());
    if (!key) return "";
    if (/usual|lowest/i.test(key)) {
      return "Add each paycheck as its own income line. You don't need a separate lowest or usual check.";
    }
    return "Enter a monthly amount, or one paycheck and how often it comes. The plan figures the yearly total.";
  }

  function householdTypeOf(value) {
    const key = plainKey(value);
    if (["with partner", "with_partner", "me partner", "me and partner", "married", "together", "couple"].includes(key)) {
      return "with_partner";
    }
    return "just_me";
  }

  function moneySplitOf(value, householdType) {
    if (householdType !== "with_partner") return { id: "", deferredSplitSome: false };
    const key = plainKey(value);
    const deferredSplitSome = [
      "split some",
      "split_some",
      "we split some bills",
      "split",
      "split some bills"
    ].includes(key);
    if (["separate", "keep separate", "we keep money separate", "apart"].includes(key)) {
      return { id: "separate", deferredSplitSome: false };
    }
    if (deferredSplitSome || ["share everything", "share_everything", "we share everything", "share", "shared"].includes(key)) {
      return { id: "share_everything", deferredSplitSome };
    }
    return { id: "", deferredSplitSome: false };
  }

  function frequencyOf(value) {
    const key = plainKey(value);
    if (["weekly", "every week", "week"].includes(key)) return { id: "weekly", ...PAY_FREQUENCIES.weekly };
    if (["biweekly", "every 2 weeks", "every two weeks", "every other week"].includes(key)) {
      return { id: "biweekly", ...PAY_FREQUENCIES.biweekly };
    }
    if (["semimonthly", "twice a month", "twice monthly", "semi monthly"].includes(key)) {
      return { id: "semimonthly", ...PAY_FREQUENCIES.semimonthly };
    }
    if (["varies", "varies: monthly average", "monthly average", "irregular", "it varies"].includes(key)) {
      return { id: "varies", ...PAY_FREQUENCIES.varies };
    }
    return { id: "monthly", ...PAY_FREQUENCIES.monthly };
  }

  function personWho(value) {
    const key = plainKey(value);
    if (["partner", "spouse", "them", "theirs"].includes(key)) return "partner";
    return "me";
  }

  function debtWho(value) {
    const key = plainKey(value);
    if (["partner", "partners", "spouse", "theirs"].includes(key)) return "partner";
    if (["shared", "ours", "both", "together", "joint"].includes(key)) return "shared";
    return "me";
  }

  function billWho(value) {
    const key = plainKey(value);
    if (["me", "mine", "i", "myself"].includes(key)) return "me";
    if (["partner", "spouse", "them"].includes(key)) return "partner";
    if (["split", "both", "shared", "together"].includes(key)) return "split";
    return "";
  }

  function debtTypeOf(value) {
    const key = plainKey(value).replace(/ /g, "");
    if (["card", "creditcard", "credit", "cc"].includes(key)) return "card";
    if (["car", "auto", "truck", "vehicle"].includes(key)) return "car";
    if (["personal", "personalloan"].includes(key)) return "personal";
    if (["student", "studentloan"].includes(key)) return "student";
    if (["medical", "medicalbill"].includes(key)) return "medical";
    return DEBT_TYPES[key] ? key : "other";
  }

  function rateNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const key = plainKey(value).replace(/ /g, "_");
    if (["dont_know", "don't_know", "unknown", "not_sure", "unsure"].includes(key)) return null;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return null;
    return Math.round(parsed * 100) / 100;
  }

  function goalOf(value) {
    const key = plainKey(value);
    const aliases = {
      "build a cushion": "cushion",
      "pay off debt": "debt",
      "add side income": "side",
      "buy a home": "home",
      "start investing": "invest",
      "your trade or skill": "trade"
    };
    const id = GOALS[key] ? key : aliases[key];
    return id || "";
  }

  function scaleMonthly(amountCents, frequency) {
    if (frequency.monthlyAverage) return amountCents;
    return Math.round(amountCents * frequency.numerator / frequency.denominator);
  }

  function splitWeighted(totalCents, meWeight, partnerWeight) {
    if (partnerWeight <= 0) return { me: totalCents, partner: 0 };
    if (meWeight <= 0) return { me: 0, partner: totalCents };
    const me = Math.round(totalCents * meWeight / (meWeight + partnerWeight));
    return { me, partner: totalCents - me };
  }

  function halfSplit(totalCents) {
    const me = Math.round(totalCents / 2);
    return { me, partner: totalCents - me };
  }

  function sumBy(list, pick) {
    return list.reduce((sum, item) => sum + pick(item), 0);
  }

  function readStreams(input, householdType, notes) {
    const source = Array.isArray(input.income) ? input.income : [];
    const streams = [];
    source.forEach((raw, index) => {
      if (!raw || typeof raw !== "object") return;
      const who = personWho(raw.who);
      if (householdType !== "with_partner" && who === "partner") {
        const label = text(raw.label, 80) || "Partner income";
        notes.push(`${label} was left out because this plan is just you.`);
        return;
      }
      const frequency = frequencyOf(raw.frequency);
      const amountCents = toCents(raw.amount != null ? raw.amount : raw.takeHome);
      const changesALot = flagOn(raw.changesALot);
      const kind = plainKey(raw.kind) === "side" || raw.side === true ? "side" : "job";
      const normalMonthlyCents = scaleMonthly(amountCents, frequency);
      const plannedMonthlyCents = changesALot
        ? Math.round(normalMonthlyCents * VARIABLE_PAY_PLAN_PERCENT / 100)
        : normalMonthlyCents;
      streams.push({
        id: text(raw.id, 40) || `income-${index + 1}`,
        label: text(raw.label, 80) || `Income ${index + 1}`,
        who,
        kind,
        frequency,
        amountCents,
        changesALot,
        normalMonthlyCents,
        plannedMonthlyCents,
        extraMonthlyCents: normalMonthlyCents - plannedMonthlyCents
      });
    });
    return streams;
  }

  function lineMonthly(raw) {
    if (raw && typeof raw === "object") return toCents(raw.monthly != null ? raw.monthly : raw.amount);
    return toCents(raw);
  }

  function readBills(input) {
    if (Array.isArray(input.bills)) {
      return input.bills.map((raw, index) => ({
        id: text(raw && raw.id, 40) || `bill-${index + 1}`,
        label: text(raw && raw.label, 80) || `Bill ${index + 1}`,
        monthlyCents: lineMonthly(raw),
        who: billWho(raw && (raw.who != null ? raw.who : raw.paidBy)),
        splitPercent: clampPercent(raw && raw.splitPercent)
      })).filter(bill => bill.monthlyCents > 0);
    }
    const source = input.bills && typeof input.bills === "object" ? input.bills : null;
    if (!source) return [];
    return BILL_FIELDS.map(([id, label]) => {
      const raw = source[id];
      return {
        id,
        label: raw && typeof raw === "object" && raw.label ? text(raw.label, 80) : label,
        monthlyCents: lineMonthly(raw),
        who: billWho(raw && (raw.who != null ? raw.who : raw.paidBy)),
        splitPercent: clampPercent(raw && raw.splitPercent)
      };
    }).filter(bill => bill.monthlyCents > 0);
  }

  function clampPercent(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 50;
    if (parsed <= 0) return 0;
    if (parsed >= 100) return 100;
    return Math.round(parsed);
  }

  function readSetAsides(input) {
    const source = input.setAsides != null ? input.setAsides : input.setAsidesMonthly;
    if (Array.isArray(source)) {
      return source.map((raw, index) => ({
        id: text(raw && raw.id, 40) || `set-aside-${index + 1}`,
        label: text(raw && raw.label, 80) || "Set-aside",
        monthlyCents: lineMonthly(raw)
      })).filter(line => line.monthlyCents > 0);
    }
    if (source && typeof source === "object") {
      return SET_ASIDE_FIELDS.map(([id, label]) => ({
        id,
        label,
        monthlyCents: lineMonthly(source[id])
      })).filter(line => line.monthlyCents > 0);
    }
    const total = toCents(source);
    return total > 0 ? [{ id: "set-asides", label: "Set-asides", monthlyCents: total }] : [];
  }

  function readDebts(input, householdType, notes) {
    const source = Array.isArray(input.debts) ? input.debts : [];
    return source.map((raw, index) => {
      let who = debtWho(raw && raw.who);
      if (householdType !== "with_partner" && who === "partner") {
        notes.push(`${text(raw && raw.name, 80) || "A partner debt"} was left out because this plan is just you.`);
        return null;
      }
      if (householdType !== "with_partner" && who === "shared") {
        who = "me";
        notes.push("A shared debt is counted as yours because this plan is just you.");
      }
      const type = debtTypeOf(raw && raw.type);
      const provided = rateNumber(raw && (raw.interestRate != null ? raw.interestRate : raw.apr));
      const rateAssumed = provided === null && type === "card";
      const interestRate = provided === null ? (rateAssumed ? ASSUMED_CARD_RATE : 0) : provided;
      return {
        id: text(raw && raw.id, 40) || `debt-${index + 1}`,
        name: text(raw && raw.name, 80) || `Debt ${index + 1}`,
        who,
        type,
        balanceCents: toCents(raw && raw.balance),
        minimumCents: toCents(raw && (raw.minimum != null ? raw.minimum : raw.minimumMonthly)),
        interestRate,
        rateAssumed,
        expensive: interestRate >= EXPENSIVE_DEBT_RATE
      };
    }).filter(debt => debt && (debt.balanceCents > 0 || debt.minimumCents > 0));
  }

  function readSavings(input, householdType) {
    const raw = input.cashSavings != null ? input.cashSavings : input.savings;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      return {
        me: toCents(raw.me),
        partner: householdType === "with_partner" ? toCents(raw.partner) : 0,
        shared: householdType === "with_partner" ? toCents(raw.shared) : 0,
        pooled: false
      };
    }
    const total = toCents(raw);
    if (householdType !== "with_partner") return { me: total, partner: 0, shared: 0, pooled: false };
    return { me: 0, partner: 0, shared: total, pooled: true };
  }

  function readMatch(input, who) {
    const block = input.retirementMatch && input.retirementMatch[who];
    if (block && typeof block === "object") {
      const offeredGiven = block.offered != null || block.employerMatch != null;
      const fullGiven = block.gettingFull != null || block.gettingFullMatch != null;
      return {
        offered: yesNoUnsure(offeredGiven ? (block.offered != null ? block.offered : block.employerMatch) : undefined),
        gettingFull: yesNoUnsure(fullGiven ? (block.gettingFull != null ? block.gettingFull : block.gettingFullMatch) : undefined),
        answered: offeredGiven || fullGiven
      };
    }
    if (who === "me" && (input.employerMatch != null || input.gettingFullMatch != null)) {
      return {
        offered: yesNoUnsure(input.employerMatch),
        gettingFull: yesNoUnsure(input.gettingFullMatch),
        answered: true
      };
    }
    return { offered: "not_sure", gettingFull: "not_sure", answered: false };
  }

  function givenCents(value) {
    if (value === null || value === undefined || value === "") return { given: false, cents: 0 };
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return { given: false, cents: 0 };
    return { given: true, cents: Math.round(parsed * 100) };
  }

  function publicMatch(match) {
    return { offered: match.offered, gettingFull: match.gettingFull };
  }

  function matchMissing(match) {
    return match.offered === "yes" && match.gettingFull !== "yes";
  }

  function publicStream(stream) {
    const yearly = dollarsFromCents(stream.normalMonthlyCents * 12);
    const plannedYearly = dollarsFromCents(stream.plannedMonthlyCents * 12);
    let note = stream.frequency.monthlyAverage
      ? "This amount is a monthly average."
      : `${stream.frequency.label}. About ${formatMoney(stream.normalMonthlyCents)} a month.`;
    if (stream.changesALot) {
      const shareLabel = `about ${VARIABLE_PAY_PLAN_PERCENT}%`;
      note = stream.frequency.monthlyAverage
        ? `This is a monthly average and it changes a lot, so the plan uses ${shareLabel} of it. Anything above that goes to the goal.`
        : `This pay changes a lot, so the plan uses ${shareLabel} of it. Anything above that goes to the goal.`;
    }
    return {
      id: stream.id,
      label: stream.label,
      who: stream.who,
      whoLabel: PERSON_LABELS[stream.who],
      kind: stream.kind,
      kindLabel: stream.kind === "side" ? "Side income" : "Job",
      frequency: stream.frequency.id,
      frequencyLabel: stream.frequency.label,
      amount: dollarsFromCents(stream.amountCents),
      changesALot: stream.changesALot,
      monthly: dollarsFromCents(stream.normalMonthlyCents),
      plannedMonthly: dollarsFromCents(stream.plannedMonthlyCents),
      extraMonthly: dollarsFromCents(stream.extraMonthlyCents),
      yearly,
      plannedYearly,
      note
    };
  }

  function publicDebt(debt, balanceCents, minimumCents) {
    return {
      name: debt.name,
      who: debt.who,
      whoLabel: WHO_LABELS[debt.who],
      type: debt.type,
      typeLabel: DEBT_TYPES[debt.type],
      balance: dollarsFromCents(balanceCents == null ? debt.balanceCents : balanceCents),
      minimum: dollarsFromCents(minimumCents == null ? debt.minimumCents : minimumCents),
      interestRate: debt.interestRate,
      rateAssumed: debt.rateAssumed,
      expensive: debt.expensive,
      rateNote: debt.rateAssumed ? "Rate left blank, so this plan uses 24% until you change it." : ""
    };
  }

  function uniquePayoffNames(debts) {
    const seen = new Map();
    return debts.map(debt => {
      const count = seen.get(debt.name) || 0;
      seen.set(debt.name, count + 1);
      return { ...debt, payoffName: count === 0 ? debt.name : `${debt.name} (${count + 1})` };
    });
  }

  function addMonths(asOf, months) {
    const match = String(asOf || "").match(/^(\d{4})-(\d{2})/);
    if (!match || !Number.isFinite(months)) return "";
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + months, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  function monthName(yearMonth) {
    const match = String(yearMonth || "").match(/^(\d{4})-(\d{2})$/);
    if (!match) return "";
    const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return `${names[Number(match[2]) - 1]} ${match[1]}`;
  }

  function payoffFor(debts, extraMonthlyCents, asOf) {
    const named = uniquePayoffNames(debts.filter(debt => debt.balanceCents > 0));
    if (!named.length) {
      return {
        items: debts.map(debt => publicDebt(debt)),
        order: [],
        hitFirst: "",
        payoffMonths: null,
        debtFreeMonth: "",
        debtFreeLabel: "",
        extraMonthly: dollarsFromCents(extraMonthlyCents),
        warning: ""
      };
    }
    const result = planDebtPayoff({
      strategy: "avalanche",
      extraMonthly: dollarsFromCents(extraMonthlyCents),
      debts: named.map(debt => ({
        name: debt.payoffName,
        balance: dollarsFromCents(debt.balanceCents),
        apr: debt.interestRate,
        minimum: dollarsFromCents(debt.minimumCents)
      }))
    });
    const order = result.order.map(payoffName => {
      const debt = named.find(item => item.payoffName === payoffName);
      return {
        name: debt.name,
        who: debt.who,
        whoLabel: WHO_LABELS[debt.who],
        balance: dollarsFromCents(debt.balanceCents),
        minimum: dollarsFromCents(debt.minimumCents),
        interestRate: debt.interestRate
      };
    });
    const debtFreeMonth = result.months ? addMonths(asOf, result.months) : "";
    return {
      items: debts.map(debt => publicDebt(debt)),
      order,
      hitFirst: order[0] ? order[0].name : "",
      payoffMonths: result.months,
      debtFreeMonth,
      debtFreeLabel: monthName(debtFreeMonth),
      extraMonthly: dollarsFromCents(extraMonthlyCents),
      warning: result.warning
        ? "These payments don't clear the debts within 50 years. A higher extra amount, or higher minimums, is what moves the date."
        : ""
    };
  }

  function halvedDebt(debt, who) {
    const balance = halfSplit(debt.balanceCents);
    const minimum = halfSplit(debt.minimumCents);
    return {
      ...debt,
      who,
      name: `${debt.name} (your half)`,
      balanceCents: balance[who],
      minimumCents: minimum[who],
      sharedHalf: true
    };
  }

  function stageMoves(stage, ctx) {
    const starter = formatMoney(ctx.starterCents);
    const full = formatMoney(ctx.fullCents);
    const gap = formatMoney(Math.abs(ctx.slowCents));
    const months = ctx.variable ? 6 : 3;
    if (stage === 1) {
      return [
        { id: "see-the-gap", title: "See where a slow month runs short", detail: `Bills and set-asides are about ${gap} more than the pay this plan uses.`, lessonId: "2-1", moduleId: "2", tool: "snapshot" },
        { id: "lower-three-bills", title: "Lower 3 bills", detail: "Call about the phone, insurance, a subscription, or any other bill you can change.", lessonId: "2-3", moduleId: "2", tool: "paycheck" },
        { id: "price-one-side-job", title: "Price one side job", detail: "Name one job you can do and what you would charge.", lessonId: "3-2", moduleId: "3", tool: "side" }
      ];
    }
    if (stage === 2) {
      return [
        { id: "build-starter-cushion", title: "Build the starter cushion", detail: `Send the goal part of what's left each month to cash until the starter cushion reaches ${starter}.`, lessonId: "2-2", moduleId: "2", tool: "paycheck" },
        { id: "payday-bills-first", title: "On payday, move bills and the cushion first", detail: "Give bills, debt payments, and the cushion their dollars before spending money is in hand.", lessonId: "1-1", moduleId: "1", tool: "paycheck" },
        { id: "one-cushion-source", title: "Pick one way to add to the cushion this week", detail: "A skipped expense, something you can sell, or one extra shift. Name the dollar amount.", lessonId: "2-2", moduleId: "2", tool: "paycheck" }
      ];
    }
    if (stage === 3) {
      return [
        { id: "highest-interest-first", title: "Put extra on the highest-interest debt", detail: "Pay at least the minimum on every debt. Send the goal money to the one with the highest interest rate, whoever's name is on it.", lessonId: "2-3", moduleId: "2", tool: "debt" },
        { id: "debt-free-date", title: "Look at the debt-free date", detail: ctx.debtFreeLabel ? `If this payment keeps up, the last debt is gone around ${ctx.debtFreeLabel}.` : "See the month the last debt is gone if this payment keeps up.", lessonId: "2-3", moduleId: "2", tool: "debt" },
        { id: "keep-surprise-off-the-card", title: "Keep a surprise off a card", detail: "When a cost pops up, use cash or a set-aside instead of adding to an expensive debt.", lessonId: "2-2", moduleId: "2", tool: "paycheck" }
      ];
    }
    if (stage === 4) {
      return [
        { id: "fill-full-cushion", title: "Fill the full cushion", detail: `Keep sending the goal money to cash until it reaches ${full}, about ${months} months of must-pay bills.`, lessonId: "2-2", moduleId: "2", tool: "paycheck" },
        { id: "keep-set-asides", title: "Keep the monthly set-asides going", detail: "Costs that don't show up every month still need a little money every month.", lessonId: "2-3", moduleId: "2", tool: "paycheck" },
        { id: "keep-minimums", title: "Keep paying every minimum", detail: "The cushion grows after must-pay bills and debt minimums are covered.", lessonId: "2-3", moduleId: "2", tool: "debt" }
      ];
    }
    if (ctx.goal === "home") {
      return [
        { id: "home-ready", title: "Check whether a home can wait", detail: "A home fits better once the cushion and the expensive debt are in good shape.", lessonId: "6-1", moduleId: "6", tool: "snapshot" },
        { id: "write-home-rules", title: "Write the home rules before browsing", detail: "Decide the price, the cash you would still keep, and the repair money before a listing creates pressure.", lessonId: "6-2", moduleId: "6", tool: "snapshot" },
        { id: "keep-full-cushion", title: "Keep the full cushion in cash", detail: `Leave ${full} in cash while you look. That money is not the down payment.`, lessonId: "6-1", moduleId: "6", tool: "paycheck" }
      ];
    }
    if (ctx.goal === "side" || ctx.goal === "trade") {
      return [
        { id: "write-one-offer", title: "Write one clear offer and a price", detail: "Say who it helps, what you do, and what it costs.", lessonId: "3-2", moduleId: "3", tool: "side" },
        { id: "send-five-messages", title: "Send five messages", detail: "Ask people who already know the kind of work you do. Write down who you asked.", lessonId: "3-3", moduleId: "3", tool: "side" },
        { id: "write-the-job-steps", title: "Write down how you do the job", detail: "A short checklist beats trying to remember every step on the day.", lessonId: "4-2", moduleId: "4", tool: "side" }
      ];
    }
    if (ctx.goal === "invest") {
      return [
        { id: "send-extra-to-investing", title: "Send the goal money toward investing", detail: "Bills, the full cushion, and expensive debt come first. What's left can start working.", lessonId: "2-3", moduleId: "2", tool: "paycheck" },
        { id: "keep-full-cushion", title: "Keep the full cushion in cash", detail: `Leave ${full} in cash. Investing money is separate from that cushion.`, lessonId: "2-2", moduleId: "2", tool: "paycheck" },
        { id: "one-weekly-habit", title: "Pick one money habit for every week", detail: "A short Friday check is enough. Look at bills, the cushion, and what went to the goal.", lessonId: "1-2", moduleId: "1", tool: "paycheck" }
      ];
    }
    return [
      { id: "give-extra-a-job", title: "Give the extra money a job", detail: "Bills and the cushion are covered. Decide where the goal money goes next month.", lessonId: "2-3", moduleId: "2", tool: "paycheck" },
      { id: "keep-full-cushion", title: "Keep the full cushion in cash", detail: `Leave ${full} in cash so a slow month doesn't become new debt.`, lessonId: "2-2", moduleId: "2", tool: "paycheck" },
      { id: "one-weekly-habit", title: "Look at the plan once a week", detail: "Fifteen minutes is enough. Move money on purpose if a bill ran over.", lessonId: "1-2", moduleId: "1", tool: "paycheck" }
    ];
  }

  function bonusMoves(ctx) {
    const moves = [];
    if (ctx.matchMissing) {
      moves.push({
        id: "get-the-match",
        title: "Get the full match from work",
        detail: "If a job adds money when you save for retirement, raise that part until you get the full match. That is part of pay.",
        lessonId: "2-3",
        moduleId: "2",
        tool: "paycheck"
      });
    }
    if (ctx.sideIncomeCents > 0) {
      moves.push({
        id: "side-income-tax-set-aside",
        title: "Set aside money from side income for taxes",
        detail: `Put about ${formatMoney(ctx.sideTaxCents)} a month from side income into a tax set-aside.`,
        lessonId: "2-3",
        moduleId: "2",
        tool: "paycheck"
      });
    }
    if (ctx.goal === "side" || ctx.goal === "trade" || dollarsFromCents(ctx.slowCents) < SIDE_JOB_SLOW_MONTH_LIMIT) {
      moves.push({
        id: "start-side-job-kit",
        title: "Start the Side Job Kit",
        detail: ctx.goal === "side" || ctx.goal === "trade"
          ? "The goal includes extra work. Price one job before the month gets away."
          : "A slow month leaves less than $200 after bills and set-asides. One priced side job adds a dollar the plan can use.",
        lessonId: "3-1",
        moduleId: "3",
        tool: "side"
      });
    }
    return moves;
  }

  function pickThreeMoves(primary, extras) {
    const picks = [];
    const seen = new Set();
    function add(move) {
      if (!move || seen.has(move.id) || picks.length >= 3) return;
      seen.add(move.id);
      picks.push({
        id: move.id,
        title: move.title,
        detail: move.detail,
        lessonId: move.lessonId,
        moduleId: move.moduleId,
        tool: move.tool
      });
    }
    add(primary[0]);
    extras.forEach(add);
    primary.forEach(add);
    return picks;
  }

  function decideStage(slowCents, cashCents, starterCents, fullCents, expensive) {
    if (slowCents < 0) return 1;
    if (cashCents < starterCents) return 2;
    if (expensive) return 3;
    if (cashCents < fullCents) return 4;
    return 5;
  }

  function cushionTargets(mustPayCents, variable) {
    const starterCents = variable ? Math.max(100000, Math.round(mustPayCents / 2)) : 100000;
    const fullMonths = variable ? 6 : 3;
    return { starterCents, fullCents: mustPayCents * fullMonths, fullMonths };
  }

  function stageDetail(stage, cushions, variable) {
    const starter = formatMoney(cushions.starterCents);
    const full = formatMoney(cushions.fullCents);
    if (stage === 1) return "A slow month doesn't cover must-pay bills and set-asides yet. Closing that gap comes first.";
    if (stage === 2) {
      return variable
        ? `Build a starter cushion of ${starter}. That's $1,000, or half a month of must-pay bills, whichever is more.`
        : "Build a starter cushion of $1,000 so a surprise doesn't have to go on a card.";
    }
    if (stage === 3) return "Pay the highest interest rate first, and keep up the minimum on every other debt.";
    if (stage === 4) return `Build a full cushion of ${full}. That's ${cushions.fullMonths} months of must-pay bills.`;
    return "Bills, the cushion, and expensive debt are in good shape. Extra money can go to the goal you picked.";
  }

  function moneyFigures(cents) {
    const fields = [
      ["takeHome", cents.normal],
      ["plannedTakeHome", cents.planned],
      ["mustPay", cents.bills],
      ["debtMinimums", cents.minimums],
      ["setAsides", cents.setAsides],
      ["sideIncome", cents.side],
      ["sideIncomeTaxSetAside", cents.sideTax],
      ["slowMonthNumber", cents.slow]
    ];
    const monthly = {};
    const yearly = {};
    fields.forEach(([key, value]) => {
      monthly[key] = dollarsFromCents(value);
      yearly[key] = dollarsFromCents(value * 12);
    });
    return { monthly, yearly };
  }

  function buildScopePlan(scope) {
    const slowCents = scope.plannedCents - scope.billCents - scope.minimumCents - scope.setAsideCents;
    const variable = scope.streams.some(stream => stream.changesALot);
    const cushions = cushionTargets(scope.billCents, variable);
    const expensive = scope.debts.some(debt => debt.expensive && debt.balanceCents > 0);
    const stageNumber = decideStage(slowCents, scope.cashCents, cushions.starterCents, cushions.fullCents, expensive);
    const stage = STAGES[stageNumber];
    const sideIncomeCents = sumBy(scope.streams.filter(stream => stream.kind === "side"), stream => stream.normalMonthlyCents);
    const sideTaxCents = shareOfCents(sideIncomeCents, SIDE_INCOME_TAX_SHARE);
    const goalFromBaseCents = scope.goalFromBaseCents;
    const payoff = payoffFor(scope.debts, goalFromBaseCents, scope.asOf);
    const moveContext = {
      slowCents,
      starterCents: cushions.starterCents,
      fullCents: cushions.fullCents,
      variable,
      goal: scope.goal,
      matchMissing: scope.matchMissing,
      sideIncomeCents,
      sideTaxCents,
      debtFreeLabel: payoff.debtFreeLabel,
      householdVoice: scope.householdVoice
    };
    const figures = moneyFigures({
      normal: scope.normalCents,
      planned: scope.plannedCents,
      bills: scope.billCents,
      minimums: scope.minimumCents,
      setAsides: scope.setAsideCents,
      side: sideIncomeCents,
      sideTax: sideTaxCents,
      slow: slowCents
    });
    return {
      slowMonthNumber: dollarsFromCents(slowCents),
      stage: {
        number: stageNumber,
        id: stage.id,
        name: stage.name,
        label: `${stageNumber} · ${stage.name}`,
        detail: stageDetail(stageNumber, cushions, variable),
        reference: Boolean(scope.reference)
      },
      moves: scope.reference ? [] : pickThreeMoves(stageMoves(stageNumber, moveContext), bonusMoves(moveContext)),
      cushions: {
        starter: dollarsFromCents(cushions.starterCents),
        full: dollarsFromCents(cushions.fullCents),
        fullMonths: cushions.fullMonths,
        payChangesALot: variable,
        starterLabel: variable
          ? `${formatMoney(cushions.starterCents)}. That's $1,000, or half a month of must-pay bills, whichever is more.`
          : "$1,000.",
        fullLabel: `${formatMoney(cushions.fullCents)}. That's ${cushions.fullMonths} months of must-pay bills.`
      },
      monthly: figures.monthly,
      yearly: figures.yearly,
      goalAmount: dollarsFromCents(goalFromBaseCents),
      spendingAmount: dollarsFromCents(scope.spendCents),
      short: dollarsFromCents(scope.shortCents),
      extraToGoal: dollarsFromCents(scope.extraToGoalCents),
      debts: payoff,
      streams: scope.streams.map(publicStream)
    };
  }

  function assignedShares(bills, debts, setAsideCents) {
    const billShare = { me: 0, partner: 0 };
    const billItems = bills.map(bill => {
      const who = bill.who || "split";
      const shares = who === "me"
        ? { me: bill.monthlyCents, partner: 0 }
        : who === "partner"
          ? { me: 0, partner: bill.monthlyCents }
          : splitWeighted(bill.monthlyCents, bill.splitPercent, 100 - bill.splitPercent);
      billShare.me += shares.me;
      billShare.partner += shares.partner;
      return { bill, shares, who };
    });
    const minimumShare = { me: 0, partner: 0 };
    debts.forEach(debt => {
      if (debt.who === "partner") minimumShare.partner += debt.minimumCents;
      else if (debt.who === "shared") {
        const half = halfSplit(debt.minimumCents);
        minimumShare.me += half.me;
        minimumShare.partner += half.partner;
      } else minimumShare.me += debt.minimumCents;
    });
    const setAsideShare = halfSplit(setAsideCents);
    return { billShare, billItems, minimumShare, setAsideShare };
  }

  function pictureFor(planned, extra, bills, setAsides, minimums, goalShare) {
    const leftover = planned - bills - setAsides - minimums;
    if (leftover >= 0) {
      const goalFromBase = shareOfCents(leftover, goalShare);
      return {
        leftover,
        goalFromBase,
        spend: leftover - goalFromBase,
        short: 0,
        extraToGoal: extra,
        goal: goalFromBase + extra
      };
    }
    if (extra >= -leftover) {
      return { leftover, goalFromBase: 0, spend: 0, short: 0, extraToGoal: extra + leftover, goal: extra + leftover };
    }
    return { leftover, goalFromBase: 0, spend: 0, short: -leftover - extra, extraToGoal: 0, goal: 0 };
  }

  function personDebts(debts, who, separate) {
    const own = debts.filter(debt => debt.who === who);
    const shared = debts.filter(debt => debt.who === "shared");
    if (!separate) {
      return {
        own,
        shared,
        planDebts: own.concat(shared)
      };
    }
    return {
      own,
      shared,
      planDebts: own.concat(shared.map(debt => halvedDebt(debt, who)))
    };
  }

  function personView(who, pack) {
    const debts = personDebts(pack.debts, who, pack.separate);
    const ownBalance = sumBy(debts.own, debt => debt.balanceCents);
    const ownMinimum = sumBy(debts.own, debt => debt.minimumCents);
    const sharedBalance = sumBy(debts.shared, debt => debt.balanceCents);
    return {
      label: PERSON_LABELS[who],
      bringsIn: {
        monthly: dollarsFromCents(pack.normal[who]),
        plannedMonthly: dollarsFromCents(pack.planned[who]),
        yearly: dollarsFromCents(pack.normal[who] * 12),
        streams: pack.streams.filter(stream => stream.who === who).map(publicStream)
      },
      owes: {
        debts: debts.own.map(debt => publicDebt(debt)),
        balance: dollarsFromCents(ownBalance),
        monthlyMinimums: dollarsFromCents(ownMinimum),
        sharedDebts: debts.shared.map(debt => publicDebt(debt)),
        sharedBalance: dollarsFromCents(sharedBalance),
        paymentShare: dollarsFromCents(pack.minimumShare[who])
      },
      bills: {
        monthly: dollarsFromCents(pack.billShare[who]),
        items: pack.billItems.map(item => ({
          label: item.bill.label,
          monthly: dollarsFromCents(item.bill.monthlyCents),
          whoPays: item.who === "me" ? "You" : item.who === "partner" ? "Your partner" : item.who === "split" ? "Split" : "Shared",
          yourShare: dollarsFromCents(item.shares[who])
        }))
      },
      setAsides: dollarsFromCents(pack.setAsideShare[who]),
      slowMonthNumber: dollarsFromCents(pack.pictures[who].leftover),
      goalMoney: dollarsFromCents(pack.pictures[who].goal),
      spendingMoney: dollarsFromCents(pack.pictures[who].spend),
      short: dollarsFromCents(pack.pictures[who].short),
      extraToGoal: dollarsFromCents(pack.pictures[who].extraToGoal)
    };
  }

  function planHousehold(input = {}) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const notes = [];
    const householdType = householdTypeOf(source.householdType || source.household);
    const splitChoice = moneySplitOf(source.moneySplit || source.split, householdType);
    let moneySplit = splitChoice.id;
    if (splitChoice.deferredSplitSome) {
      notes.push("Splitting some bills is not in this version. This plan shares everything. Each bill still remembers who pays, so that can be added later.");
    }
    if (householdType === "with_partner" && !moneySplit) {
      moneySplit = "share_everything";
      notes.push("How you split money was blank, so this plan uses We share everything.");
    }
    const separate = moneySplit === "separate";
    const assignBills = separate;
    const goal = goalOf(source.goal);
    const goalShare = clampShare(source.goalShare, DEFAULT_GOAL_SHARE);
    const streams = readStreams(source, householdType, notes);
    const billLines = readBills(source);
    const roughBills = givenCents(source.billsMonthly != null ? source.billsMonthly : source.monthlyBills);
    let bills = billLines;
    if (!billLines.length && roughBills.given) {
      if (roughBills.cents > 0) {
        bills = [{
          id: "monthly-bills",
          label: "Monthly bills",
          monthlyCents: roughBills.cents,
          who: "",
          splitPercent: 50,
          rough: true
        }];
      }
    } else if (billLines.length && roughBills.given) {
      notes.push("Each bill replaced the rough monthly total.");
    }
    const setAsides = readSetAsides(source);
    const typedDebts = readDebts(source, householdType, notes);
    const roughDebt = givenCents(source.debtTotal != null ? source.debtTotal : source.roughDebt);
    const roughDebtPayment = givenCents(source.debtMinimumMonthly != null ? source.debtMinimumMonthly : source.debtPaymentMonthly);
    let debts = typedDebts;
    if (!typedDebts.length && (roughDebt.cents > 0 || roughDebtPayment.cents > 0)) {
      notes.push("The debt number is a rough total. Add each debt later to see which one to pay first.");
      debts = [{
        id: "rough-debt",
        name: "Debts",
        who: householdType === "with_partner" ? "shared" : "me",
        type: "other",
        balanceCents: roughDebt.cents,
        minimumCents: roughDebtPayment.cents,
        interestRate: 0,
        rateAssumed: false,
        expensive: false,
        rough: true
      }];
    } else if (typedDebts.length && (roughDebt.given || roughDebtPayment.given)) {
      notes.push("Each debt replaced the rough debt total.");
    }
    const savings = readSavings(source, householdType);
    if (separate && savings.pooled && savings.shared > 0) {
      notes.push("That cash amount is in the household total only. With money kept separate, it is not counted in either person's cushion.");
    }
    const matches = { me: readMatch(source, "me"), partner: readMatch(source, "partner") };
    const withPartner = householdType === "with_partner";
    const people = withPartner ? ["me", "partner"] : ["me"];

    const planned = { me: 0, partner: 0 };
    const normal = { me: 0, partner: 0 };
    const extra = { me: 0, partner: 0 };
    streams.forEach(stream => {
      planned[stream.who] += stream.plannedMonthlyCents;
      normal[stream.who] += stream.normalMonthlyCents;
      extra[stream.who] += stream.extraMonthlyCents;
    });
    const billTotal = sumBy(bills, bill => bill.monthlyCents);
    const setAsideTotal = sumBy(setAsides, line => line.monthlyCents);
    const minimumTotal = sumBy(debts, debt => debt.minimumCents);
    const weights = planned.me + planned.partner > 0 || !withPartner
      ? { me: withPartner ? planned.me : 1, partner: withPartner ? planned.partner : 0 }
      : { me: 1, partner: 1 };

    let billShare;
    let billItems;
    let minimumShare;
    let setAsideShare;
    if (assignBills) {
      const assigned = assignedShares(bills, debts, setAsideTotal);
      billShare = assigned.billShare;
      billItems = assigned.billItems;
      minimumShare = assigned.minimumShare;
      setAsideShare = assigned.setAsideShare;
    } else {
      billShare = splitWeighted(billTotal, weights.me, weights.partner);
      minimumShare = splitWeighted(minimumTotal, weights.me, weights.partner);
      setAsideShare = splitWeighted(setAsideTotal, weights.me, weights.partner);
      let meAssigned = 0;
      billItems = bills.map((bill, index) => {
        const mine = index === bills.length - 1
          ? billShare.me - meAssigned
          : (billTotal === 0 ? 0 : Math.round(billShare.me * bill.monthlyCents / billTotal));
        meAssigned += mine;
        return {
          bill,
          who: "shared",
          shares: { me: mine, partner: bill.monthlyCents - mine }
        };
      });
    }

    const pictures = {};
    people.forEach(who => {
      pictures[who] = pictureFor(
        planned[who],
        extra[who],
        billShare[who],
        setAsideShare[who],
        minimumShare[who],
        goalShare
      );
    });
    if (!withPartner) {
      pictures.partner = { leftover: 0, goalFromBase: 0, spend: 0, short: 0, extraToGoal: 0, goal: 0 };
    }

    const householdSlow = (planned.me + planned.partner) - billTotal - minimumTotal - setAsideTotal;
    const householdGoalFromBase = pictures.me.goalFromBase + pictures.partner.goalFromBase;
    const householdSpend = pictures.me.spend + pictures.partner.spend;
    const householdShort = pictures.me.short + pictures.partner.short;
    const householdExtra = pictures.me.extraToGoal + pictures.partner.extraToGoal;
    const householdCash = savings.me + savings.partner + savings.shared;
    const householdMatchMissing = people.some(who => matchMissing(matches[who]));

    const householdPlan = buildScopePlan({
      streams,
      debts,
      billCents: billTotal,
      minimumCents: minimumTotal,
      setAsideCents: setAsideTotal,
      plannedCents: planned.me + planned.partner,
      normalCents: normal.me + normal.partner,
      cashCents: householdCash,
      goalFromBaseCents: householdGoalFromBase,
      spendCents: householdSpend,
      shortCents: householdShort,
      extraToGoalCents: householdExtra,
      goal,
      goalShare,
      asOf: source.asOf,
      matchMissing: householdMatchMissing,
      householdVoice: withPartner && !separate,
      reference: separate
    });

    const pack = {
      debts,
      streams,
      separate,
      normal,
      planned,
      billShare,
      billItems,
      minimumShare,
      setAsideShare,
      pictures
    };
    const peopleOut = { me: personView("me", pack) };
    if (withPartner) peopleOut.partner = personView("partner", pack);

    let separatePlans = null;
    if (separate) {
      separatePlans = {};
      people.forEach(who => {
        const slice = personDebts(debts, who, true);
        const sideStreams = streams.filter(stream => stream.who === who);
        separatePlans[who] = buildScopePlan({
          streams: sideStreams,
          debts: slice.planDebts,
          billCents: billShare[who],
          minimumCents: minimumShare[who],
          setAsideCents: setAsideShare[who],
          plannedCents: planned[who],
          normalCents: normal[who],
          cashCents: savings[who],
          goalFromBaseCents: pictures[who].goalFromBase,
          spendCents: pictures[who].spend,
          shortCents: pictures[who].short,
          extraToGoalCents: pictures[who].extraToGoal,
          goal,
          goalShare,
          asOf: source.asOf,
          matchMissing: matchMissing(matches[who]),
          householdVoice: false,
          reference: false
        });
        peopleOut[who].plan = separatePlans[who];
      });
    }

    const inputs = {
      householdType,
      moneySplit: moneySplit || null,
      income: streams.map(stream => ({
        label: stream.label,
        who: stream.who,
        kind: stream.kind,
        amount: dollarsFromCents(stream.amountCents),
        frequency: stream.frequency.id,
        changesALot: stream.changesALot
      })),
      billsMonthly: billLines.length || !roughBills.given ? null : dollarsFromCents(roughBills.cents),
      bills: billLines.map(bill => ({
        label: bill.label,
        monthly: dollarsFromCents(bill.monthlyCents),
        who: bill.who || null,
        splitPercent: bill.who === "split" ? bill.splitPercent : null
      })),
      debtTotal: typedDebts.length || !roughDebt.given ? null : dollarsFromCents(roughDebt.cents),
      debtMinimumMonthly: typedDebts.length || !roughDebtPayment.given ? null : dollarsFromCents(roughDebtPayment.cents),
      debts: typedDebts.map(debt => ({
        name: debt.name,
        who: debt.who,
        type: debt.type,
        balance: dollarsFromCents(debt.balanceCents),
        minimum: dollarsFromCents(debt.minimumCents),
        interestRate: debt.rateAssumed ? null : debt.interestRate
      })),
      setAsides: setAsides.map(line => ({
        label: line.label,
        monthly: dollarsFromCents(line.monthlyCents)
      })),
      cashSavings: {
        me: dollarsFromCents(savings.me),
        partner: dollarsFromCents(savings.partner),
        shared: dollarsFromCents(savings.shared)
      },
      retirementMatch: {
        me: publicMatch(matches.me),
        partner: withPartner ? publicMatch(matches.partner) : null
      },
      goal,
      sideHoursPerWeek: Math.min(80, toCents(source.sideHoursPerWeek) / 100),
      goalShare
    };

    const hasIncome = streams.some(stream => stream.normalMonthlyCents > 0);
    const billsProvided = billLines.length > 0 || roughBills.given;
    const matchAnswered = matches.me.answered || (withPartner && matches.partner.answered);
    const nudges = [];
    if (!hasIncome) nudges.push("Add at least one paycheck.");
    if (!billsProvided) nudges.push("Add a rough total for monthly bills.");
    if (hasIncome && billsProvided && !billLines.length) nudges.push("Add each bill when you can.");
    if (hasIncome && billsProvided && !typedDebts.length) nudges.push("Add each debt, and its monthly payment, when you can.");
    if (hasIncome && billsProvided && !setAsides.length) nudges.push("Add costs that don't come every month, as a monthly amount.");
    if (hasIncome && billsProvided && !matchAnswered) nudges.push("Say whether a job matches retirement savings.");
    const detailLevel = !(hasIncome && billsProvided)
      ? "incomplete"
      : (billLines.length > 0 || typedDebts.length > 0 || setAsides.length > 0 || matchAnswered)
        ? "detailed"
        : "quick";

    return {
      planVersion: PLAN_VERSION,
      disclaimer: "This is an educational plan, not financial, tax, or credit advice.",
      detailLevel,
      completeness: {
        level: detailLevel,
        ready: hasIncome && billsProvided,
        nudges
      },
      householdType,
      householdTypeLabel: HOUSEHOLD_TYPES[householdType],
      moneySplit: moneySplit || null,
      moneySplitLabel: MONEY_SPLITS[moneySplit] || "",
      moneySplitAssumed: Boolean(notes.some(note => note.startsWith("How you split money was blank"))),
      follows: separate ? "each-person" : "household",
      notes,
      inputs,
      household: {
        ...householdPlan,
        note: separate
          ? "You keep money separate, so each person follows their own plan. These household numbers are the combined total, for reference."
          : (streams.some(stream => stream.changesALot)
            ? `Pay that changes a lot is planned at about ${VARIABLE_PAY_PLAN_PERCENT}%. Anything above that goes to the current goal.`
            : "This plan uses the full amount of each income line.")
      },
      people: peopleOut,
      separatePlans
    };
  }

  return {
    planDebtPayoff,
    priceJob,
    planSinkingFunds,
    planHousehold,
    planMoneySnapshot: planHousehold,
    snapshotInputError,
    PLAN_VERSION,
    VARIABLE_PAY_PLAN_SHARE
  };
});
