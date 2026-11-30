"use strict";

const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { memberProfileDeletionPlan } = require("../server").__test;

const root = path.join(__dirname, "..");
const PAID_ID = "11111111-1111-4111-8111-111111111111";
const LAPSED_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_ID = "99999999-9999-4999-8999-999999999999";
const PAID_TOKEN = "paid-plan-session-token";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text) return resolve(null);
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function matches(row, params) {
  for (const [key, value] of params.entries()) {
    if (["select", "order", "limit", "on_conflict"].includes(key)) continue;
    if (value.startsWith("eq.")) {
      if (String(row[key] ?? "") !== value.slice(3)) return false;
      continue;
    }
    if (value.startsWith("gt.")) {
      if (!(new Date(row[key]).getTime() > new Date(value.slice(3)).getTime())) return false;
      continue;
    }
    throw new Error(`Unexpected Supabase filter ${key}=${value}`);
  }
  return true;
}

function ordered(rows, params) {
  let copy = rows.filter(row => matches(row, params));
  const order = params.get("order");
  if (order) {
    const [field, direction] = order.split(".");
    copy.sort((a, b) => String(a[field] ?? "").localeCompare(String(b[field] ?? "")));
    if (direction === "desc") copy.reverse();
  }
  const limit = Number(params.get("limit") || 0);
  return limit ? copy.slice(0, limit) : copy;
}

function startSupabase() {
  let clock = Date.parse("2026-11-01T00:00:00.000Z");
  const members = [
    {
      id: PAID_ID,
      email: "paid@example.test",
      subscription_status: "active",
      current_period_end: null,
      cancel_at_period_end: false
    },
    {
      id: LAPSED_ID,
      email: "lapsed@example.test",
      subscription_status: "canceled",
      current_period_end: "2020-01-01T00:00:00.000Z",
      cancel_at_period_end: false
    }
  ];
  const sessions = [
    {
      id: "paid-session",
      member_id: PAID_ID,
      token_hash: sha256(PAID_TOKEN),
      expires_at: "2099-01-01T00:00:00.000Z"
    },
    {
      id: "lapsed-session",
      member_id: LAPSED_ID,
      token_hash: sha256("lapsed-plan-session-token"),
      expires_at: "2099-01-01T00:00:00.000Z"
    }
  ];
  const snapshots = [{
    id: "other-snapshot",
    member_id: OTHER_ID,
    household_type: "just_me",
    money_split: null,
    detail_level: "quick",
    answers: { income: [], bills: [], debts: [] },
    plan: { detailLevel: "quick" },
    plan_version: 1,
    created_at: "2026-10-01T00:00:00.000Z"
  }];
  const checkins = [];
  const settings = [];

  function stamp() {
    clock += 1000;
    return new Date(clock).toISOString();
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const table = url.pathname.replace(/^\/rest\/v1\//, "");
      const body = await readBody(req);
      const send = (status, payload) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (req.method === "GET" && table === "members") return send(200, ordered(members, url.searchParams));
      if (req.method === "GET" && table === "member_sessions") return send(200, ordered(sessions, url.searchParams));
      if (req.method === "GET" && table === "member_money_snapshots") return send(200, ordered(snapshots, url.searchParams));
      if (req.method === "GET" && table === "member_checkins") return send(200, ordered(checkins, url.searchParams));
      if (req.method === "GET" && table === "member_plan_settings") return send(200, ordered(settings, url.searchParams));

      if (req.method === "POST" && table === "member_money_snapshots") {
        const row = { id: crypto.randomUUID(), created_at: stamp(), ...body };
        snapshots.push(row);
        return send(201, [row]);
      }
      if (req.method === "POST" && table === "member_checkins") {
        const index = checkins.findIndex(row => row.member_id === body.member_id && row.month === body.month);
        if (index >= 0) {
          checkins[index] = { ...checkins[index], ...body };
          return send(200, [checkins[index]]);
        }
        const row = { id: crypto.randomUUID(), created_at: stamp(), ...body };
        checkins.push(row);
        return send(201, [row]);
      }
      if (req.method === "POST" && table === "member_plan_settings") {
        settings.push(body);
        return send(201, [body]);
      }
      if (req.method === "PATCH" && table === "member_plan_settings") {
        const row = settings.find(item => matches(item, url.searchParams));
        if (row) Object.assign(row, body);
        return send(200, row ? [row] : []);
      }

      send(404, { error: `Unexpected ${req.method} ${url.pathname}` });
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
  });

  return { server, port: () => listen(server), snapshots, checkins, settings };
}

function startApp(port, supabasePort) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.js"], {
      cwd: root,
      env: {
        PATH: process.env.PATH || "",
        HOST: "127.0.0.1",
        PORT: String(port),
        SITE_URL: "http://127.0.0.1",
        SUPABASE_URL: `http://127.0.0.1:${supabasePort}`,
        SUPABASE_SECRET_KEY: "sb_secret_test_only",
        NODE_ENV: "test"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => fail(new Error(`Timed out starting server\n${stdout}\n${stderr}`)), 10000);
    function fail(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(error);
    }
    function succeed() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(child);
    }
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.includes(`http://127.0.0.1:${port}/`)) succeed();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("exit", (code) => fail(new Error(`Server exited ${code}\n${stderr}`)));
  });
}

function requestJson(port, requestPath, { method = "GET", body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: requestPath,
      method,
      headers: {
        Accept: "application/json",
        ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        ...(cookie ? { Cookie: `surplus_session=${encodeURIComponent(cookie)}` } : {})
      }
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch (error) {
          json = null;
        }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function sqlBundle() {
  return ["supabase-member-tools.sql", "supabase-membership.sql"].map(name => ({
    name,
    text: fs.readFileSync(path.join(root, name), "utf8")
  }));
}

test("money tables stay private, store monthly household data, and erasure clears them", () => {
  for (const file of sqlBundle()) {
    const sql = file.text;
    for (const table of ["member_money_snapshots", "member_checkins", "member_plan_settings"]) {
      assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
      assert.match(sql, new RegExp(`alter table public\\.${table} force row level security`));
      assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon`));
      assert.match(sql, new RegExp(`revoke all on table public\\.${table} from authenticated`));
      assert.match(sql, new RegExp(`grant select, insert, update, delete on table public\\.${table} to service_role`));
      assert.doesNotMatch(sql, new RegExp(`grant [^;]*\\bon table public\\.${table} to anon`, "i"));
      assert.doesNotMatch(sql, new RegExp(`create policy[^;]*\\bon public\\.${table}`, "i"));
    }
    assert.match(sql, /detail_level text not null default 'incomplete'/);
    assert.match(sql, /detail_level in \('incomplete', 'quick', 'detailed'\)/);
    assert.match(sql, /split_some/);
    assert.match(sql, /checkin_reminder text not null default 'email'/);
    assert.match(sql, /checkin_reminder in \('email', 'off'\)/);
    assert.match(sql, /side income for this month/i);
    assert.doesNotMatch(sql, /usual_check|lowest_check/);
    const fn = sql.slice(sql.lastIndexOf("create or replace function public.erase_ended_member_profile"));
    const snapshots = fn.indexOf("delete from public.member_money_snapshots");
    const checkins = fn.indexOf("delete from public.member_checkins");
    const settings = fn.indexOf("delete from public.member_plan_settings");
    const members = fn.indexOf("delete from public.members");
    assert.ok(snapshots > 0 && snapshots < members, file.name);
    assert.ok(checkins > 0 && checkins < members, file.name);
    assert.ok(settings > 0 && settings < members, file.name);
    assert.doesNotMatch(fn, /delete from public\.stripe_invoices/i);
  }

  assert.deepEqual(memberProfileDeletionPlan(PAID_ID).map(step => step.table).slice(-4), [
    "member_money_snapshots",
    "member_checkins",
    "member_plan_settings",
    "members"
  ]);
});

test("paid members can save a quick household plan and a monthly check-in", async (t) => {
  const supabase = startSupabase();
  const supabasePort = await supabase.port();
  t.after(() => new Promise(resolve => supabase.server.close(resolve)));
  const appPort = await freePort();
  const child = await startApp(appPort, supabasePort);
  t.after(() => new Promise(resolve => {
    child.once("exit", () => resolve());
    child.kill();
  }));

  const signedOut = await requestJson(appPort, "/api/member/snapshot");
  assert.equal(signedOut.status, 401);

  const lapsed = await requestJson(appPort, "/api/member/snapshot", { cookie: "lapsed-plan-session-token" });
  assert.equal(lapsed.status, 403);

  const quick = await requestJson(appPort, "/api/member/snapshot", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: {
      householdType: "Me + partner",
      moneySplit: "We share everything",
      income: [
        { label: "Trevi job", who: "me", amount: 900, frequency: "weekly", changesALot: true },
        { label: "Side business", who: "me", kind: "side", amount: 200, frequency: "varies" },
        { label: "Partner job", who: "partner", amount: 1600, frequency: "every 2 weeks" }
      ],
      billsMonthly: 1800,
      debtTotal: 2500,
      bills: [{ label: "Rent", monthly: 1400, who: "me" }]
    }
  });
  assert.equal(quick.status, 200);
  assert.equal(quick.json.snapshot.detailLevel, "detailed");
  assert.equal(quick.json.snapshot.answers.income.length, 3);
  assert.equal(quick.json.snapshot.answers.debts.length, 0);
  assert.equal(quick.json.snapshot.answers.bills[0].who, "me");
  assert.equal(quick.json.reminder, "email");
  assert.equal(quick.json.lastCheckinAt, null);
  assert.equal(quick.json.snapshot.plan.household.moves.length, 3);
  assert.equal(supabase.snapshots.filter(row => row.member_id === PAID_ID).length, 1);
  assert.equal(supabase.settings[0].checkin_reminder, "email");
  assert.equal(supabase.settings[0].last_checkin_at, null);

  const rough = await requestJson(appPort, "/api/member/snapshot", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: {
      householdType: "just_me",
      income: [{ label: "Hours", amount: 700, frequency: "weekly" }],
      billsMonthly: 2000
    }
  });
  assert.equal(rough.status, 200);
  assert.equal(rough.json.snapshot.detailLevel, "quick");
  assert.equal(rough.json.snapshot.moneySplit, null);

  const current = await requestJson(appPort, "/api/member/snapshot", { cookie: PAID_TOKEN });
  assert.equal(current.status, 200);
  assert.equal(current.json.snapshot.id, rough.json.snapshot.id);
  assert.equal(current.json.snapshot.detailLevel, "quick");
  assert.equal(current.json.started.id, quick.json.snapshot.id);
  assert.equal(current.json.started.detailLevel, "detailed");
  assert.notEqual(current.json.snapshot.id, "other-snapshot");

  const yearly = await requestJson(appPort, "/api/member/snapshot", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: { income: [{ label: "Job", amount: 100, frequency: "monthly", yearly: 1200 }], billsMonthly: 50 }
  });
  assert.equal(yearly.status, 400);
  assert.match(yearly.json.error, /monthly amount/);
  assert.equal(supabase.snapshots.filter(row => row.member_id === PAID_ID).length, 2);

  const missingSplit = await requestJson(appPort, "/api/member/snapshot", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: {
      householdType: "with_partner",
      income: [{ label: "Job", who: "me", amount: 1000, frequency: "monthly" }],
      billsMonthly: 400
    }
  });
  assert.equal(missingSplit.status, 400);
  assert.match(missingSplit.json.error, /keep money separate/);

  const checkin = await requestJson(appPort, "/api/member/checkins", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: {
      month: "2026-11-18",
      debtTotal: 2400,
      savingsTotal: 300,
      sideIncome: 0,
      takeHome: 3100,
      win: "Paid the card.",
      shareWin: false,
      byPerson: { me: { sideIncome: 0, takeHome: 2100 }, partner: { takeHome: 1000 } }
    }
  });
  assert.equal(checkin.status, 200);
  assert.equal(checkin.json.checkin.month, "2026-11-01");
  assert.equal(checkin.json.checkin.sideIncome, 0);
  assert.equal(checkin.json.reminder, "email");
  assert.ok(checkin.json.lastCheckinAt);
  assert.equal(supabase.checkins.length, 1);

  const updated = await requestJson(appPort, "/api/member/checkins", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: { month: "2026-11", sideIncome: 40, reminder: "off" }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.checkin.sideIncome, 40);
  assert.equal(updated.json.checkin.debtTotal, 2400);
  assert.equal(updated.json.reminder, "off");
  assert.equal(supabase.checkins.length, 1);
  assert.equal(supabase.settings.length, 1);
  assert.equal(supabase.settings[0].checkin_reminder, "off");
  assert.ok(supabase.settings[0].last_checkin_at);

  const list = await requestJson(appPort, "/api/member/checkins", { cookie: PAID_TOKEN });
  assert.equal(list.status, 200);
  assert.equal(list.json.checkins.length, 1);
  assert.equal(list.json.reminder, "off");

  const badReminder = await requestJson(appPort, "/api/member/checkins", {
    method: "POST",
    cookie: PAID_TOKEN,
    body: { month: "2026-12", reminder: "sms" }
  });
  assert.equal(badReminder.status, 400);
  assert.match(badReminder.json.error, /email reminders/);
});
