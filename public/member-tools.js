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
        if (debt.balance <= 0 && !payoffOrder.includes(debt.name)) payoffOrder.push(debt.name);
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

  return { planDebtPayoff, priceJob, planSinkingFunds };
});
