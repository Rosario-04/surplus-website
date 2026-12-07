"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SurplusAiFill = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const MISSING = "Not filled, add it yourself";
  const MONEY_MAX = 99999999;
  const BALANCE_SUSPECT = 1000000;
  const MONTHLY_SUSPECT = 100000;
  const URL_LIMIT = 1800;

  const moneySchema = { type: ["number", "null"], minimum: 0, maximum: MONEY_MAX };

  const CHECKIN_JSON_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["debtTotal", "savingsTotal", "sideIncome", "takeHome", "win", "shareWin"],
    properties: {
      debtTotal: Object.assign({ description: "Debt still owed, in dollars. A balance, not a monthly payment." }, moneySchema),
      savingsTotal: Object.assign({ description: "Cash savings they can reach, including shared savings, in dollars." }, moneySchema),
      sideIncome: Object.assign({ description: "Side income that came in this month, in dollars. One total. 0 if none." }, moneySchema),
      takeHome: Object.assign({ description: "Optional take-home pay for this month, in dollars. One amount, not each paycheck." }, moneySchema),
      win: { type: ["string", "null"], maxLength: 280, description: "One optional sentence. No account numbers." },
      shareWin: { type: ["boolean", "null"], description: "True to save the win with this check-in." }
    }
  };

  const SNAPSHOT_JSON_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["householdType", "moneySplit", "income", "billsMonthly", "debtTotal", "debts", "setAsidesMonthly", "matchOffered", "matchFull"],
    properties: {
      householdType: { type: ["string", "null"], enum: ["just_me", "with_partner", null], description: "just_me, or with_partner." },
      moneySplit: { type: ["string", "null"], enum: ["share_everything", "separate", null], description: "share_everything or separate. Only when householdType is with_partner." },
      income: {
        type: ["array", "null"],
        description: "Each paycheck. amount is take-home each paycheck, or the monthly average when frequency is varies.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["label", "who", "amount", "frequency", "changesALot"],
          properties: {
            label: { type: ["string", "null"], description: "Name of this paycheck." },
            who: { type: ["string", "null"], enum: ["me", "partner", null], description: "me (mine) or partner." },
            amount: Object.assign({ description: "Take-home each paycheck, in dollars. Monthly average if frequency is varies. Not yearly." }, moneySchema),
            frequency: { type: ["string", "null"], enum: ["weekly", "biweekly", "semimonthly", "monthly", "varies", null] },
            changesALot: { type: ["boolean", "null"], description: "True when this pay changes a lot." }
          }
        }
      },
      billsMonthly: Object.assign({ description: "Must-pay bills as one monthly total, in dollars." }, moneySchema),
      debtTotal: Object.assign({ description: "Optional rough total still owed, in dollars, when individual debts are not listed." }, moneySchema),
      debts: {
        type: ["array", "null"],
        description: "Each debt with balance, monthly payment, APR, and whose it is.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "who", "balance", "minimum", "interestRate", "card"],
          properties: {
            name: { type: ["string", "null"] },
            who: { type: ["string", "null"], enum: ["me", "partner", "shared", null], description: "me (mine), partner, or shared." },
            balance: Object.assign({ description: "Balance still owed, in dollars." }, moneySchema),
            minimum: Object.assign({ description: "Monthly payment, in dollars." }, moneySchema),
            interestRate: { type: ["number", "null"], minimum: 0, maximum: 100, description: "APR from 0 to 100. null if unknown." },
            card: { type: ["boolean", "null"], description: "True if this is a credit card." }
          }
        }
      },
      setAsidesMonthly: Object.assign({ description: "Costs that are not monthly, as one monthly amount, in dollars." }, moneySchema),
      matchOffered: { type: ["string", "null"], enum: ["yes", "no", "not_sure", null], description: "Does a job match retirement savings?" },
      matchFull: { type: ["string", "null"], enum: ["yes", "no", "not_sure", null], description: "Are they getting the full match? Only when matchOffered is yes." }
    }
  };

  function schemaFor(mode) {
    return mode === "snapshot" ? SNAPSHOT_JSON_SCHEMA : CHECKIN_JSON_SCHEMA;
  }

  function buildPrompt(mode) {
    const snapshot = mode === "snapshot";
    const intro = snapshot
      ? "You are helping a Surplus member fill their starting money snapshot (the plan setup). This is not the monthly check-in."
      : "You are helping a Surplus member fill a monthly money check-in.";
    const fields = snapshot
      ? `Fields, exactly as the Surplus snapshot stores them:
- householdType: Who the plan is for. "just_me" or "with_partner". null if you cannot see it.
- moneySplit: How a couple handles money. "share_everything" or "separate". null unless householdType is "with_partner".
- income: A list of paychecks. Each line has label (its name), who ("me" for mine, or "partner"), amount (take-home each paycheck, in dollars; if frequency is "varies", the monthly average take-home; not a yearly number), frequency ("weekly", "biweekly", "semimonthly", "monthly", or "varies"), and changesALot (true when that pay changes a lot). A side job is another paycheck line with its own name, take-home, and how often it comes. There is no separate side-income list on the snapshot.
- billsMonthly: Must-pay bills as one monthly total, in dollars. null if you cannot see it.
- debtTotal: Optional rough total still owed, in dollars, when they do not list each debt. null if unknown.
- debts: A list. Each debt has name, who ("me" for mine, "partner", or "shared"), balance (dollars still owed), minimum (the monthly payment, in dollars), interestRate (APR from 0 to 100, or null if unknown), and card (true if it is a credit card).
- setAsidesMonthly: Costs that are not monthly, as one monthly amount, in dollars. null if unknown. Cash savings are not on this snapshot.
- matchOffered: Does a job match retirement savings? "yes", "no", or "not_sure". null if unknown.
- matchFull: Are they getting the full match? "yes", "no", or "not_sure". null unless matchOffered is "yes".`
      : `Fields, exactly as the monthly check-in stores them. Amounts are for this month, not the year:
- debtTotal: Debt still owed, in dollars. The total balance still owed, not a monthly payment. null if you cannot see it.
- savingsTotal: Cash savings, in dollars. Cash they can reach, including shared savings. null if you cannot see it.
- sideIncome: Side income this month, in dollars. One total for money that came in this month, not a list of streams. 0 if there was none. null if you cannot see it.
- takeHome: Take-home this month, if they want it, in dollars. The single take-home input for the month, not each paycheck and not a yearly number. null to skip it.
- win: One win, if they want. One short sentence, 280 characters or fewer, or null. No account numbers.
- shareWin: true if they want that win saved with the check-in, otherwise false. null if they did not say.`;
    return `${intro} Use only numbers you can see in what they share (a bank app, a statement, or a screenshot). Never guess. Use null for anything you cannot see. Do not include account numbers, routing numbers, card numbers, or logins.

Return ONLY a JSON object matching this schema, wrapped in a \`\`\`json block, followed by a short list of anything you were unsure about.

${fields}

Schema:
${JSON.stringify(schemaFor(mode), null, 2)}`;
  }

  function assistantUrl(site, prompt) {
    if (site === "grok") return "https://grok.com/";
    const base = "https://chatgpt.com/";
    const encoded = encodeURIComponent(String(prompt || ""));
    if (!encoded || encoded.length > URL_LIMIT) return base;
    return `${base}?q=${encoded}`;
  }

  function parseAiPaste(text) {
    const raw = String(text == null ? "" : text).trim();
    const error = "That answer could not be read. Paste what ChatGPT or Grok gave you and try again.";
    if (!raw) return { ok: false, error };
    const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fence ? fence[1] : raw;
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start < 0 || end <= start) return { ok: false, error };
    try {
      const value = JSON.parse(body.slice(start, end + 1));
      if (!value || typeof value !== "object" || Array.isArray(value)) return { ok: false, error };
      return { ok: true, value };
    } catch (caught) {
      return { ok: false, error };
    }
  }

  function blank(value) {
    if (value == null) return true;
    const text = String(value).trim();
    return text === "" || /^(null|unknown|n\/a|na|idk|\?)$/i.test(text);
  }

  function accountLike(value) {
    return String(value == null ? "" : value).replace(/\D/g, "").length >= 8;
  }

  function moneyResult(value, monthly) {
    if (blank(value)) return { status: "missing" };
    const raw = String(value).trim();
    const cleaned = raw.replace(/[$,\s]/g, "");
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
      return { status: "rejected", note: "Use a number, like 1500 or $1,500.", input: raw };
    }
    const number = Math.round(Number(cleaned) * 100) / 100;
    if (number < 0) return { status: "rejected", note: "Use a number that is 0 or more.", input: raw };
    if (number > MONEY_MAX) return { status: "rejected", note: "That amount is too large to use.", input: raw };
    const cap = monthly ? MONTHLY_SUSPECT : BALANCE_SUSPECT;
    if (number > cap) {
      const note = monthly
        ? "This monthly amount is over $100,000. Check this before you use it."
        : "This is over $1,000,000. Check this before you use it.";
      return { status: "suspicious", value: number, note };
    }
    return { status: "filled", value: number };
  }

  function aprResult(value) {
    if (blank(value)) return { status: "missing" };
    const raw = String(value).trim();
    const cleaned = raw.replace(/[%$,\s]/g, "");
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) {
      return { status: "rejected", note: "APR needs a number from 0 to 100.", input: raw };
    }
    const number = Math.round(Number(cleaned) * 100) / 100;
    if (number < 0 || number > 100) {
      return { status: "rejected", note: "APR needs a number from 0 to 100.", input: raw };
    }
    if (number > 36) {
      return { status: "suspicious", value: number, note: "This APR is above 36%. Check this before you use it." };
    }
    return { status: "filled", value: number };
  }

  function booleanResult(value) {
    if (typeof value === "boolean") return { status: "filled", value };
    if (blank(value)) return { status: "missing" };
    const key = String(value).trim().toLowerCase();
    if (key === "true" || key === "yes") return { status: "filled", value: true };
    if (key === "false" || key === "no") return { status: "filled", value: false };
    return { status: "rejected", note: "Use yes or no.", input: String(value) };
  }

  function enumResult(value, aliases, note) {
    if (blank(value)) return { status: "missing" };
    const key = String(value).trim().toLowerCase().replace(/['’]s$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    if (!Object.prototype.hasOwnProperty.call(aliases, key)) {
      return { status: "rejected", note, input: String(value) };
    }
    return { status: "filled", value: aliases[key] };
  }

  const WHO = {
    me: "me", mine: "me", my: "me",
    partner: "partner", spouse: "partner",
    shared: "shared", both: "shared", ours: "shared", joint: "shared"
  };
  const FREQUENCY = {
    weekly: "weekly", "every week": "weekly", week: "weekly",
    biweekly: "biweekly", "bi weekly": "biweekly", "every 2 weeks": "biweekly", "every two weeks": "biweekly",
    semimonthly: "semimonthly", "semi monthly": "semimonthly", "twice a month": "semimonthly",
    monthly: "monthly", "once a month": "monthly", month: "monthly",
    varies: "varies", variable: "varies", "it varies": "varies"
  };
  const HOUSEHOLD = {
    "just me": "just_me", just_me: "just_me", solo: "just_me",
    "with partner": "with_partner", with_partner: "with_partner", "me + partner": "with_partner", couple: "with_partner"
  };
  const SPLIT = {
    "share everything": "share_everything", share_everything: "share_everything", together: "share_everything",
    separate: "separate", "keep separate": "separate"
  };
  const MATCH = {
    yes: "yes", no: "no", "not sure": "not_sure", not_sure: "not_sure", unsure: "not_sure"
  };

  function textResult(value, max) {
    if (blank(value)) return { status: "missing" };
    const text = String(value).trim();
    if (accountLike(text)) return { status: "rejected", note: "Leave account numbers out.", input: text };
    if (max && text.length > max) {
      return { status: "rejected", note: `Keep this to ${max} characters.`, input: text };
    }
    return { status: "filled", value: text };
  }

  function formatCurrency(number) {
    const digits = Number.isInteger(number) ? 0 : 2;
    return number.toLocaleString("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
  }

  function formatPercent(number) {
    const text = number.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    return `${text}%`;
  }

  function displayAmount(item) {
    if (item.status === "rejected" || item.input === "") return item.input;
    const number = Number(item.input);
    if (!Number.isFinite(number)) return item.input;
    if (item.kind === "money") return formatCurrency(number);
    if (item.kind === "apr") return formatPercent(number);
    return item.input;
  }

  function row(spec, result) {
    const status = result.status;
    const input = result.input != null
      ? String(result.input)
      : result.value == null
        ? ""
        : String(result.value);
    return {
      path: spec.path,
      label: spec.label,
      unit: spec.unit || "",
      kind: spec.kind,
      options: spec.options || null,
      status,
      note: status === "missing" ? MISSING : (result.note || ""),
      input
    };
  }

  function take(rows, spec, result, target, key) {
    const item = row(spec, result);
    rows.push(item);
    if ((item.status === "filled" || item.status === "suspicious") && result.value != null) {
      target[key] = result.value;
    } else {
      target[key] = null;
    }
    return item;
  }

  function reviewCheckin(source) {
    const data = source && typeof source === "object" ? source : {};
    const rows = [];
    const value = {};
    take(rows, { path: "debtTotal", label: "Debt still owed", unit: "dollars", kind: "money" }, moneyResult(data.debtTotal, false), value, "debtTotal");
    take(rows, { path: "savingsTotal", label: "Cash savings", unit: "dollars", kind: "money" }, moneyResult(data.savingsTotal, false), value, "savingsTotal");
    const side = take(rows, { path: "sideIncome", label: "Side income this month", unit: "dollars this month", kind: "money" }, moneyResult(data.sideIncome, true), value, "sideIncome");
    const home = take(rows, { path: "takeHome", label: "Take-home this month, if you want", unit: "dollars this month", kind: "money" }, moneyResult(data.takeHome, true), value, "takeHome");
    if (side.status !== "rejected" && home.status !== "rejected" && side.status !== "missing" && home.status !== "missing" && value.sideIncome > value.takeHome && value.takeHome > 0 && side.status !== "suspicious") {
      side.status = "suspicious";
      side.note = "Side income is higher than take-home this month. Check this before you use it.";
    }
    take(rows, { path: "win", label: "One win, if you want", unit: "one short sentence", kind: "text" }, textResult(data.win, 280), value, "win");
    take(rows, { path: "shareWin", label: "Save this win with the check-in", unit: "yes or no", kind: "boolean" }, booleanResult(data.shareWin), value, "shareWin");
    return { ok: rows.every(item => item.status !== "rejected"), rows, value };
  }

  function reviewIncome(list, rows, value) {
    if (list == null || (Array.isArray(list) && list.length === 0)) {
      rows.push(row({ path: "income", label: "Paychecks", unit: "each paycheck", kind: "note" }, { status: "missing" }));
      value.income = null;
      return;
    }
    if (!Array.isArray(list)) {
      rows.push(row({ path: "income", label: "Paychecks", kind: "note" }, { status: "rejected", note: "Paychecks need to be a list." }));
      value.income = null;
      return;
    }
    const streams = [];
    list.slice(0, 12).forEach((item, index) => {
      const source = item && typeof item === "object" ? item : {};
      const stream = {};
      const prefix = `income.${index}`;
      const label = `Paycheck ${index + 1}`;
      take(rows, { path: `${prefix}.label`, label: `${label} name`, unit: "name", kind: "text" }, textResult(source.label), stream, "label");
      take(rows, { path: `${prefix}.who`, label: `${label} whose`, unit: "mine or partner", kind: "enum", options: [["me", "Mine"], ["partner", "Partner"]] }, enumResult(source.who, { me: "me", mine: "me", my: "me", partner: "partner", spouse: "partner" }, "Use mine or partner."), stream, "who");
      take(rows, { path: `${prefix}.amount`, label: `${label} take-home`, unit: "dollars each paycheck", kind: "money" }, moneyResult(source.amount, true), stream, "amount");
      take(rows, { path: `${prefix}.frequency`, label: `${label} how often`, unit: "weekly, every 2 weeks, twice a month, monthly, or varies", kind: "enum", options: [["weekly", "Every week"], ["biweekly", "Every 2 weeks"], ["semimonthly", "Twice a month"], ["monthly", "Once a month"], ["varies", "It varies"]] }, enumResult(source.frequency, FREQUENCY, "Use weekly, every 2 weeks, twice a month, monthly, or varies."), stream, "frequency");
      take(rows, { path: `${prefix}.changesALot`, label: `${label} changes a lot`, unit: "yes or no", kind: "boolean" }, booleanResult(source.changesALot), stream, "changesALot");
      const any = ["label", "who", "amount", "frequency", "changesALot"].some(key => stream[key] != null);
      if (any) streams.push(stream);
    });
    if (list.length > 12) {
      rows.push(row({ path: "income.extra", label: "Extra paychecks", kind: "note" }, { status: "suspicious", note: "Only the first 12 paychecks can be filled. Add the rest yourself." }));
    }
    value.income = streams.length ? streams : null;
    if (!streams.length) {
      rows.push(row({ path: "income", label: "Paychecks", kind: "note" }, { status: "missing" }));
    }
  }

  function reviewDebts(list, rows, value) {
    if (list == null || (Array.isArray(list) && list.length === 0)) {
      rows.push(row({ path: "debts", label: "Debts", unit: "balance, monthly payment, APR", kind: "note" }, { status: "missing" }));
      value.debts = null;
      return;
    }
    if (!Array.isArray(list)) {
      rows.push(row({ path: "debts", label: "Debts", kind: "note" }, { status: "rejected", note: "Debts need to be a list." }));
      value.debts = null;
      return;
    }
    const debts = [];
    list.slice(0, 20).forEach((item, index) => {
      const source = item && typeof item === "object" ? item : {};
      const debt = {};
      const prefix = `debts.${index}`;
      const label = `Debt ${index + 1}`;
      take(rows, { path: `${prefix}.name`, label: `${label} name`, unit: "name", kind: "text" }, textResult(source.name), debt, "name");
      take(rows, { path: `${prefix}.who`, label: `${label} whose`, unit: "mine, partner, or shared", kind: "enum", options: [["me", "Mine"], ["partner", "Partner"], ["shared", "Shared"]] }, enumResult(source.who, WHO, "Use mine, partner, or shared."), debt, "who");
      const balance = take(rows, { path: `${prefix}.balance`, label: `${label} balance`, unit: "dollars still owed", kind: "money" }, moneyResult(source.balance, false), debt, "balance");
      const minimum = take(rows, { path: `${prefix}.minimum`, label: `${label} monthly payment`, unit: "dollars a month", kind: "money" }, moneyResult(source.minimum, true), debt, "minimum");
      if (balance.status !== "rejected" && minimum.status !== "rejected" && debt.balance > 0 && debt.minimum > debt.balance && minimum.status !== "suspicious") {
        minimum.status = "suspicious";
        minimum.note = "The monthly payment is higher than the balance. Check this before you use it.";
      }
      take(rows, { path: `${prefix}.interestRate`, label: `${label} APR`, unit: "percent, 0 to 100", kind: "apr" }, aprResult(source.interestRate), debt, "interestRate");
      take(rows, { path: `${prefix}.card`, label: `${label} credit card`, unit: "yes or no", kind: "boolean" }, booleanResult(source.card), debt, "card");
      const any = ["name", "who", "balance", "minimum", "interestRate", "card"].some(key => debt[key] != null);
      if (any) debts.push(debt);
    });
    if (list.length > 20) {
      rows.push(row({ path: "debts.extra", label: "Extra debts", kind: "note" }, { status: "suspicious", note: "Only the first 20 debts can be filled. Add the rest yourself." }));
    }
    value.debts = debts.length ? debts : null;
  }

  function reviewSnapshot(source) {
    const data = source && typeof source === "object" ? source : {};
    const rows = [];
    const value = {};
    take(rows, { path: "householdType", label: "Who is this plan for?", unit: "just me, or me + partner", kind: "enum", options: [["just_me", "Just me"], ["with_partner", "Me + partner"]] }, enumResult(data.householdType, HOUSEHOLD, "Use just me, or me + partner."), value, "householdType");
    take(rows, { path: "moneySplit", label: "How do you handle money together?", unit: "share everything, or separate", kind: "enum", options: [["share_everything", "Share everything"], ["separate", "Separate"]] }, enumResult(data.moneySplit, SPLIT, "Use share everything, or separate."), value, "moneySplit");
    reviewIncome(data.income, rows, value);
    take(rows, { path: "billsMonthly", label: "Must-pay bills each month", unit: "dollars a month", kind: "money" }, moneyResult(data.billsMonthly, true), value, "billsMonthly");
    take(rows, { path: "debtTotal", label: "Rough total still owed", unit: "dollars", kind: "money" }, moneyResult(data.debtTotal, false), value, "debtTotal");
    reviewDebts(data.debts, rows, value);
    take(rows, { path: "setAsidesMonthly", label: "Costs that are not monthly", unit: "dollars a month", kind: "money" }, moneyResult(data.setAsidesMonthly, true), value, "setAsidesMonthly");
    take(rows, { path: "matchOffered", label: "Job matches retirement savings?", unit: "yes, no, or not sure", kind: "enum", options: [["yes", "Yes"], ["no", "No"], ["not_sure", "Not sure"]] }, enumResult(data.matchOffered, MATCH, "Use yes, no, or not sure."), value, "matchOffered");
    take(rows, { path: "matchFull", label: "Getting the full match?", unit: "yes, no, or not sure", kind: "enum", options: [["yes", "Yes"], ["no", "No"], ["not_sure", "Not sure"]] }, enumResult(data.matchFull, MATCH, "Use yes, no, or not sure."), value, "matchFull");
    return { ok: rows.every(item => item.status !== "rejected"), rows, value };
  }

  function reviewFill(mode, source) {
    return mode === "snapshot" ? reviewSnapshot(source) : reviewCheckin(source);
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

  function reviewHtml(review) {
    return review.rows.map(item => {
      const note = item.note ? `<span class="ai-fill-note">${escapeHtml(item.note)}</span>` : "";
      let control = "";
      if (item.kind === "enum" && item.options) {
        const options = [`<option value="">Not filled</option>`].concat(item.options.map(([id, label]) => (
          `<option value="${escapeHtml(id)}"${item.input === id ? " selected" : ""}>${escapeHtml(label)}</option>`
        )));
        control = `<select data-ai-path="${escapeHtml(item.path)}">${options.join("")}</select>`;
      } else if (item.kind === "boolean") {
        control = `<select data-ai-path="${escapeHtml(item.path)}">
          <option value="">Not filled</option>
          <option value="true"${item.input === "true" ? " selected" : ""}>Yes</option>
          <option value="false"${item.input === "false" ? " selected" : ""}>No</option>
        </select>`;
      } else if (item.kind === "text") {
        control = `<input data-ai-path="${escapeHtml(item.path)}" type="text" value="${escapeHtml(item.input)}" maxlength="280">`;
      } else if (item.kind === "money" || item.kind === "apr") {
        control = `<input data-ai-path="${escapeHtml(item.path)}" inputmode="decimal" autocomplete="off" value="${escapeHtml(displayAmount(item))}">`;
      }
      return `<label class="ai-fill-row is-${escapeHtml(item.status)}"><span class="ai-fill-label">${escapeHtml(item.label)}</span>${item.unit ? `<span class="ai-fill-unit">${escapeHtml(item.unit)}</span>` : ""}${control}${note}</label>`;
    }).join("");
  }

  function collectReview(root) {
    const value = {};
    root.querySelectorAll("[data-ai-path]").forEach(input => {
      const parts = input.dataset.aiPath.split(".");
      let cursor = value;
      for (let index = 0; index < parts.length - 1; index += 1) {
        const key = parts[index];
        const next = parts[index + 1];
        if (cursor[key] == null) cursor[key] = /^\d+$/.test(next) ? [] : {};
        cursor = cursor[key];
      }
      const leaf = parts[parts.length - 1];
      cursor[leaf] = input.value === "" ? null : input.value;
    });
    return value;
  }

  function pressTick() {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(10);
        return;
      }
    } catch (error) {
      // A browser without vibration still keeps the press highlight.
    }
    try {
      const proto = typeof HTMLInputElement === "function" ? HTMLInputElement.prototype : null;
      const coarse = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
      if (!proto || !("switch" in proto) || !coarse) return;
      let input = document.getElementById("aiFillSwitch");
      if (!input) {
        const label = document.createElement("label");
        label.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)";
        input = document.createElement("input");
        input.type = "checkbox";
        input.id = "aiFillSwitch";
        input.setAttribute("switch", "");
        label.appendChild(input);
        document.body.appendChild(label);
      }
      input.click();
    } catch (error) {
      // Haptics are optional. The tap still works.
    }
  }

  function boot() {
    const sheet = document.getElementById("aiFillSheet");
    if (!sheet || sheet.dataset.bound) return;
    sheet.dataset.bound = "1";
    const views = {
      steps: sheet.querySelector("[data-ai-view=steps]"),
      review: sheet.querySelector("[data-ai-view=review]"),
      error: sheet.querySelector("[data-ai-view=error]")
    };
    const paste = sheet.querySelector("[data-ai-paste]");
    const promptBox = sheet.querySelector("[data-ai-prompt]");
    const reviewList = sheet.querySelector("[data-ai-list]");
    const errorText = sheet.querySelector("[data-ai-error]");
    const copyButton = sheet.querySelector("[data-ai-copy]");
    let mode = "checkin";
    let prompt = buildPrompt(mode);
    let copyTimer = 0;

    function show(name) {
      Object.keys(views).forEach(key => {
        views[key].hidden = key !== name;
      });
    }

    function outerBottom(node) {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.bottom + (parseFloat(style.marginBottom) || 0);
    }

    function outerTop(node) {
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return rect.top - (parseFloat(style.marginTop) || 0);
    }

    function placeSheet() {
      const head = sheet.querySelector("[data-ai-head]");
      const pageBar = document.querySelector(".topbar");
      const tab = document.querySelector(".mobile-nav");
      const rootStyle = getComputedStyle(document.documentElement);
      const safeTop = parseFloat(rootStyle.getPropertyValue("--safe-top")) || 0;
      const safeBottom = parseFloat(rootStyle.getPropertyValue("--safe-bottom")) || 0;
      const belowPill = pageBar && pageBar.offsetHeight ? outerBottom(pageBar) : safeTop;
      const tabVisible = tab && tab.offsetHeight > 0 && getComputedStyle(tab).display !== "none";
      const aboveTab = tabVisible ? Math.max(0, window.innerHeight - outerTop(tab) + 8) : safeBottom;
      sheet.style.setProperty("--ai-safe-top", `${Math.round(Math.max(safeTop, belowPill))}px`);
      sheet.style.setProperty("--ai-safe-bottom", `${Math.round(Math.max(safeBottom, aboveTab))}px`);
      if (head) sheet.style.setProperty("--ai-head-h", `${head.offsetHeight}px`);
    }

    function open(nextMode) {
      mode = nextMode === "snapshot" ? "snapshot" : "checkin";
      prompt = buildPrompt(mode);
      promptBox.textContent = prompt;
      paste.value = "";
      reviewList.innerHTML = "";
      show("steps");
      sheet.hidden = false;
      placeSheet();
      document.body.classList.add("ai-fill-open");
      const title = mode === "snapshot" ? "Fill the snapshot with AI" : "Fill this check-in with AI";
      sheet.querySelector("#aiFillTitle").textContent = title;
      copyButton.textContent = "Copy the prompt";
      const focus = sheet.querySelector("[data-ai-copy]");
      if (focus) focus.focus();
    }

    function close() {
      paste.value = "";
      reviewList.innerHTML = "";
      sheet.hidden = true;
      document.body.classList.remove("ai-fill-open");
    }

    function apply(value) {
      if (mode === "snapshot") {
        if (window.SurplusSnapshot && typeof window.SurplusSnapshot.applyAiDraft === "function") {
          window.SurplusSnapshot.applyAiDraft(value);
        }
      } else if (window.SurplusPlanHome && typeof window.SurplusPlanHome.fillCheckin === "function") {
        window.SurplusPlanHome.fillCheckin(value);
      }
      close();
    }

    sheet.addEventListener("click", event => {
      const closer = event.target.closest("[data-ai-close]");
      if (closer) {
        event.preventDefault();
        close();
        return;
      }
      if (event.target.closest("[data-ai-copy]")) {
        pressTick();
        const done = () => {
          copyButton.textContent = "Copied";
          clearTimeout(copyTimer);
          copyTimer = setTimeout(() => {
            copyButton.textContent = "Copy the prompt";
          }, 2000);
        };
        const fallback = () => {
          const area = document.createElement("textarea");
          area.value = prompt;
          document.body.appendChild(area);
          area.select();
          document.execCommand("copy");
          area.remove();
          done();
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(prompt).then(done).catch(fallback);
        } else fallback();
        return;
      }
      const opener = event.target.closest("[data-ai-open]");
      if (opener) {
        pressTick();
        window.open(assistantUrl(opener.dataset.aiOpen, prompt), "_blank", "noopener,noreferrer");
        return;
      }
      if (event.target.closest("[data-ai-read]")) {
        pressTick();
        const parsed = parseAiPaste(paste.value);
        if (!parsed.ok) {
          errorText.textContent = parsed.error;
          show("error");
          return;
        }
        const review = reviewFill(mode, parsed.value);
        reviewList.innerHTML = reviewHtml(review);
        show("review");
        return;
      }
      if (event.target.closest("[data-ai-retry]") || event.target.closest("[data-ai-back]")) {
        pressTick();
        show("steps");
        paste.focus();
        return;
      }
      if (event.target.closest("[data-ai-use]")) {
        pressTick();
        const review = reviewFill(mode, collectReview(reviewList));
        reviewList.innerHTML = reviewHtml(review);
        if (!review.ok) {
          const problem = reviewList.querySelector(".is-rejected");
          if (problem) problem.scrollIntoView({ block: "nearest" });
          return;
        }
        apply(review.value);
      }
    });

    document.addEventListener("click", event => {
      const button = event.target.closest("[data-ai-fill]");
      if (!button) return;
      pressTick();
      open(button.dataset.aiFill);
    });

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !sheet.hidden) close();
    });
    if (typeof ResizeObserver === "function") {
      const head = sheet.querySelector("[data-ai-head]");
      const pageBar = document.querySelector(".topbar");
      const tab = document.querySelector(".mobile-nav");
      const observer = new ResizeObserver(() => { if (!sheet.hidden) placeSheet(); });
      if (head) observer.observe(head);
      if (pageBar) observer.observe(pageBar);
      if (tab) observer.observe(tab);
    }
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }

  return {
    MISSING,
    CHECKIN_JSON_SCHEMA,
    SNAPSHOT_JSON_SCHEMA,
    schemaFor,
    buildPrompt,
    assistantUrl,
    parseAiPaste,
    reviewFill,
    reviewHtml,
    collectReview
  };
});
