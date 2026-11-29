"use strict";

const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn } = require("node:child_process");
const test = require("node:test");

const root = path.join(__dirname, "..");
const ADMIN_EMAIL = "owner@example.test";
const PAID_ID = "11111111-1111-4111-8111-111111111111";
const TRIAL_ID = "22222222-2222-4222-8222-222222222222";
const LAPSED_ID = "33333333-3333-4333-8333-333333333333";
const PAST_DUE_ID = "44444444-4444-4444-8444-444444444444";
const INACTIVE_ID = "66666666-6666-4666-8666-666666666666";
const LAPSED_CODE = "246810";
const LAPSED_LINK = "lapsed-magic-link-token-0123456789abcdef";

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
    if (key === "select" || key === "order" || key === "limit") continue;
    if (value.startsWith("eq.")) {
      if (String(row[key] ?? "") !== value.slice(3)) return false;
      continue;
    }
    if (value === "is.null") {
      if (row[key] != null) return false;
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

function startSupabase() {
  const members = new Map([
    [PAID_ID, {
      id: PAID_ID,
      email: "paid@example.test",
      name: "Paid Founder",
      subscription_status: "active",
      founding_member: true,
      first_paid_at: "2026-11-01T00:00:00.000Z",
      referral_code: "paid-founder"
    }],
    [TRIAL_ID, {
      id: TRIAL_ID,
      email: "trial@example.test",
      name: "Trial Member",
      subscription_status: "trialing",
      founding_member: false,
      referral_code: "trial-member"
    }],
    [LAPSED_ID, {
      id: LAPSED_ID,
      email: "lapsed@example.test",
      name: "Former Founder",
      subscription_status: "canceled",
      founding_member: true,
      first_paid_at: "2026-01-01T00:00:00.000Z",
      referral_code: "former-founder"
    }],
    [PAST_DUE_ID, {
      id: PAST_DUE_ID,
      email: "pastdue@example.test",
      name: "Past Due Member",
      subscription_status: "past_due",
      founding_member: false,
      referral_code: "past-due"
    }],
    [INACTIVE_ID, {
      id: INACTIVE_ID,
      email: "inactive@example.test",
      name: "Inactive Member",
      subscription_status: "inactive",
      founding_member: false,
      referral_code: "inactive-member"
    }],
    ["55555555-5555-4555-8555-555555555555", {
      id: "55555555-5555-4555-8555-555555555555",
      email: ADMIN_EMAIL,
      name: "Fixture Owner",
      subscription_status: "canceled",
      founding_member: false,
      referral_code: "fixture-owner"
    }]
  ]);
  const waitlist = [{
    id: "wait-1",
    email: "waitlist@example.test",
    waitlist_number: 4
  }];
  const tokens = [{
    id: "lapsed-code-token",
    member_id: LAPSED_ID,
    token_hash: sha256(`${LAPSED_ID}:${LAPSED_CODE}`),
    expires_at: "2099-01-01T00:00:00.000Z",
    used_at: null
  }, {
    id: "lapsed-link-token",
    member_id: LAPSED_ID,
    token_hash: sha256(LAPSED_LINK),
    expires_at: "2099-01-01T00:00:00.000Z",
    used_at: null
  }];
  const sessions = [];

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/__test/state") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ tokens, sessions }));
        return;
      }

      const table = url.pathname.replace(/^\/rest\/v1\//, "");
      const body = await readBody(req);
      const limit = Number(url.searchParams.get("limit") || 0);

      if (req.method === "GET" && table === "members") {
        let rows = [...members.values()].filter((row) => matches(row, url.searchParams));
        if (limit) rows = rows.slice(0, limit);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rows));
        return;
      }

      if (req.method === "GET" && table === "waitlist") {
        let rows = waitlist.filter((row) => matches(row, url.searchParams));
        if (limit) rows = rows.slice(0, limit);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rows));
        return;
      }

      if (req.method === "GET" && table === "member_auth_tokens") {
        let rows = tokens.filter((row) => matches(row, url.searchParams));
        if (limit) rows = rows.slice(0, limit);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rows));
        return;
      }

      if (req.method === "GET" && table === "member_sessions") {
        let rows = sessions.filter((row) => matches(row, url.searchParams));
        if (limit) rows = rows.slice(0, limit);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(rows));
        return;
      }

      if (req.method === "POST" && table === "member_auth_tokens") {
        tokens.push(body);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end("[]");
        return;
      }

      if (req.method === "POST" && table === "member_sessions") {
        sessions.push(body);
        res.writeHead(201, { "Content-Type": "application/json" });
        res.end("[]");
        return;
      }

      if (req.method === "PATCH" && table === "member_auth_tokens") {
        const row = tokens.find((token) => matches(token, url.searchParams));
        if (row) Object.assign(row, body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(row ? [row] : []));
        return;
      }

      if (req.method === "DELETE" && table === "member_auth_tokens") {
        for (let index = tokens.length - 1; index >= 0; index -= 1) {
          if (matches(tokens[index], url.searchParams)) tokens.splice(index, 1);
        }
        res.writeHead(204);
        res.end();
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: `Unexpected ${req.method} ${url.pathname}` }));
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: error.message }));
    }
  });

  return { server, port: () => listen(server) };
}

function startApp(port, supabasePort, sink) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["-r", path.join(root, "scripts", "mock-resend-fetch.js"), "server.js"], {
      cwd: root,
      env: {
        PATH: process.env.PATH || "",
        HOST: "127.0.0.1",
        PORT: String(port),
        SITE_URL: "http://127.0.0.1",
        SUPABASE_URL: `http://127.0.0.1:${supabasePort}`,
        SUPABASE_SECRET_KEY: "sb_secret_test_only",
        RESEND_API_KEY: "re_test_only",
        ADMIN_EMAILS: ADMIN_EMAIL,
        SIGNIN_EMAIL_SINK: sink,
        NODE_ENV: "test"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      fail(new Error(`Timed out starting server\n${stdout}\n${stderr}`));
    }, 10000);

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
      resolve({ child, output: () => `${stdout}\n${stderr}` });
    }

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.includes(`http://127.0.0.1:${port}/`)) succeed();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("exit", (code) => {
      fail(new Error(`Server exited ${code} before listening\n${stderr}`));
    });
  });
}

function requestJson(port, requestPath, { method = "GET", body, ip, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: requestPath,
      method,
      headers: {
        Accept: "application/json",
        ...(payload ? {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload)
        } : {}),
        ...(ip ? { "X-Forwarded-For": ip } : {}),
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
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: text,
          json
        });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function readEmails(sink) {
  if (!fs.existsSync(sink)) return [];
  return fs.readFileSync(sink, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function emailsTo(sink, address) {
  return readEmails(sink).filter((email) => Array.isArray(email.to) && email.to.includes(address));
}

function codeFromEmail(email) {
  const match = String(email.html || "").match(/<div class="code">(\d{6})<\/div>/);
  assert.ok(match, "sign-in email should contain a six-digit code");
  return match[1];
}

function linkTokenFromEmail(email) {
  const match = String(email.html || "").match(/\/api\/auth\/verify\?token=([a-f0-9]+)/);
  assert.ok(match, "sign-in email should contain a magic link");
  return match[1];
}

function sessionCookie(headers) {
  const raw = headers["set-cookie"];
  const joined = Array.isArray(raw) ? raw.join("\n") : String(raw || "");
  const match = joined.match(/surplus_session=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

function assertNotMember(response) {
  assert.equal(response.status, 403);
  assert.equal(response.json.ok, false);
  assert.equal(response.json.code, "not_a_member");
  assert.match(response.json.error, /doesn't have an active membership/);
  assert.match(response.json.error, /email you paid with/);
  assert.equal(sessionCookie(response.headers), "");
}

test("the sign-in page stays on the email step unless the server accepts the member", () => {
  const html = fs.readFileSync(path.join(root, "public", "surplus-member.html"), "utf8");
  assert.match(html, /id="codeStep" hidden/);
  assert.match(html, /This email doesn't have an active membership/);
  assert.match(html, /email you paid with/);
  assert.match(html, /href="\/surplus\.html#signup"/);
  assert.match(html, /href="\/founding-beta-invite\.html"/);
  const requestFn = html.slice(
    html.indexOf("async function requestSignInCode"),
    html.indexOf("async function verifySignInCode")
  );
  assert.ok(requestFn.includes("result.code === 'not_a_member'"));
  assert.ok(requestFn.indexOf("result.code === 'not_a_member'") < requestFn.indexOf("codeStep').hidden = false"));
  const verifyFn = html.slice(
    html.indexOf("async function verifySignInCode"),
    html.indexOf("function resetSignIn")
  );
  assert.ok(verifyFn.indexOf("not_a_member") < verifyFn.indexOf("applyMember"));
});

test("only paid members and allowlisted admins receive a sign-in code", async (t) => {
  const sink = path.join(os.tmpdir(), `surplus-signin-emails-${process.pid}.jsonl`);
  fs.writeFileSync(sink, "");
  t.after(() => fs.rmSync(sink, { force: true }));

  const supabase = startSupabase();
  const supabasePort = await supabase.port();
  t.after(() => new Promise((resolve) => supabase.server.close(resolve)));
  const appPort = await freePort();
  const app = await startApp(appPort, supabasePort, sink);
  t.after(() => new Promise((resolve) => {
    if (app.child.exitCode !== null || app.child.signalCode !== null) {
      resolve();
      return;
    }
    app.child.once("exit", () => resolve());
    app.child.kill();
  }));

  async function state() {
    const response = await requestJson(supabasePort, "/__test/state");
    assert.equal(response.status, 200);
    return response.json;
  }

  await t.test("an active founding member gets a code and can verify it", async () => {
    const requested = await requestJson(appPort, "/api/auth/request-link", {
      method: "POST",
      ip: "203.0.113.10",
      body: { email: "Paid@Example.Test" }
    });
    assert.equal(requested.status, 200);
    assert.equal(requested.json.ok, true);
    assert.equal(requested.json.code, undefined);
    const sent = emailsTo(sink, "paid@example.test");
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /^\d{6} is your Surplus sign-in code$/);
    const code = codeFromEmail(sent[0]);

    const verified = await requestJson(appPort, "/api/auth/verify-code", {
      method: "POST",
      ip: "203.0.113.11",
      body: { email: "paid@example.test", code }
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.ok, true);
    const cookie = sessionCookie(verified.headers);
    assert.ok(cookie);

    const session = await requestJson(appPort, "/api/member/session", { cookie });
    assert.equal(session.status, 200);
    assert.equal(session.json.authenticated, true);
    assert.equal(session.json.member.email, "paid@example.test");
    assert.equal(session.json.member.subscriptionStatus, "active");
    assert.equal(session.json.member.foundingMember, true);
    assert.equal(session.json.member.isAdmin, false);

    const link = await requestJson(appPort, `/api/auth/verify?token=${linkTokenFromEmail(sent[0])}`, {
      ip: "203.0.113.12"
    });
    assert.equal(link.status, 302);
    assert.equal(link.headers.location, "/surplus-member.html");
    assert.ok(sessionCookie(link.headers));
  });

  await t.test("a trialing member gets a code", async () => {
    const requested = await requestJson(appPort, "/api/auth/request-link", {
      method: "POST",
      ip: "203.0.113.20",
      body: { email: "trial@example.test" }
    });
    assert.equal(requested.status, 200);
    assert.equal(requested.json.ok, true);
    assert.equal(emailsTo(sink, "trial@example.test").length, 1);
  });

  await t.test("an unknown email gets no code and not-a-member", async () => {
    const requested = await requestJson(appPort, "/api/auth/request-link", {
      method: "POST",
      ip: "203.0.113.30",
      body: { email: "stranger@example.test" }
    });
    assertNotMember(requested);
    assert.equal(emailsTo(sink, "stranger@example.test").length, 0);

    const forged = await requestJson(appPort, "/api/auth/verify-code", {
      method: "POST",
      ip: "203.0.113.31",
      body: { email: "stranger@example.test", code: "000000" }
    });
    assertNotMember(forged);
  });

  await t.test("a waitlist-only email gets no code", async () => {
    const requested = await requestJson(appPort, "/api/auth/request-link", {
      method: "POST",
      ip: "203.0.113.40",
      body: { email: "waitlist@example.test" }
    });
    assertNotMember(requested);
    assert.equal(emailsTo(sink, "waitlist@example.test").length, 0);
  });

  await t.test("a canceled founding member and a past-due member get no code", async () => {
    for (const [email, ip] of [
      ["lapsed@example.test", "203.0.113.50"],
      ["pastdue@example.test", "203.0.113.51"],
      ["inactive@example.test", "203.0.113.52"]
    ]) {
      const requested = await requestJson(appPort, "/api/auth/request-link", {
        method: "POST",
        ip,
        body: { email }
      });
      assertNotMember(requested);
      assert.equal(emailsTo(sink, email).length, 0, email);
    }
  });

  await t.test("verify rejects a lapsed email even when a real unused code is presented", async () => {
    const before = await state();
    const planted = before.tokens.find((token) => token.id === "lapsed-code-token");
    assert.equal(planted.used_at, null);

    const forged = await requestJson(appPort, "/api/auth/verify-code", {
      method: "POST",
      ip: "203.0.113.60",
      body: { email: "lapsed@example.test", code: LAPSED_CODE }
    });
    assertNotMember(forged);

    const link = await requestJson(appPort, `/api/auth/verify?token=${encodeURIComponent(LAPSED_LINK)}`, {
      ip: "203.0.113.61"
    });
    assert.equal(link.status, 302);
    assert.equal(link.headers.location, "/surplus-member.html?login=invalid");
    assert.equal(sessionCookie(link.headers), "");

    const after = await state();
    assert.equal(after.tokens.find((token) => token.id === "lapsed-code-token").used_at, null);
    assert.equal(after.tokens.find((token) => token.id === "lapsed-link-token").used_at, null);
    assert.equal(after.sessions.some((session) => session.member_id === LAPSED_ID), false);
  });

  await t.test("an allowlisted admin with a canceled subscription still gets a code and a session", async () => {
    const requested = await requestJson(appPort, "/api/auth/request-link", {
      method: "POST",
      ip: "203.0.113.70",
      body: { email: "Owner@Example.Test" }
    });
    assert.equal(requested.status, 200);
    assert.equal(requested.json.ok, true);
    const sent = emailsTo(sink, ADMIN_EMAIL);
    assert.equal(sent.length, 1);

    const verified = await requestJson(appPort, "/api/auth/verify-code", {
      method: "POST",
      ip: "203.0.113.71",
      body: { email: ADMIN_EMAIL, code: codeFromEmail(sent[0]) }
    });
    assert.equal(verified.status, 200);
    const cookie = sessionCookie(verified.headers);
    assert.ok(cookie);
    const session = await requestJson(appPort, "/api/member/session", { cookie });
    assert.equal(session.status, 200);
    assert.equal(session.json.member.isAdmin, true);
    assert.equal(session.json.member.subscriptionStatus, "canceled");
  });

  await t.test("the code request endpoint is rate limited", async () => {
    const ip = "203.0.113.80";
    const statuses = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await requestJson(appPort, "/api/auth/request-link", {
        method: "POST",
        ip,
        body: { email: "rate-limit@example.test" }
      });
      statuses.push(response.status);
    }
    assert.deepEqual(statuses, [403, 403, 403, 403, 403, 429]);
    assert.equal(emailsTo(sink, "rate-limit@example.test").length, 0);
  });

  await t.test("Founding Beta checkout stays closed unless the gate is enabled", async () => {
    const response = await requestJson(appPort, "/api/checkout", {
      method: "POST",
      ip: "203.0.113.90",
      body: { email: "paid@example.test", invitationToken: "invitation-token-value" }
    });
    assert.equal(response.status, 503);
    assert.equal(response.json.code, "founding_beta_disabled");
  });
});
