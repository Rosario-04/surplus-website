"use strict";

const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("node:child_process");
const test = require("node:test");

const root = path.join(__dirname, "..");
const ADMIN_EMAIL = "owner@example.test";
const ADMIN_TOKEN = "fixture-admin-session";
const MEMBER_TOKEN = "fixture-member-session";
const UNKNOWN_TOKEN = "fixture-unknown-session";
const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const concealedPaths = [
  "/surplus-admin.html",
  "/surplus-admin.html?range=30d",
  "//surplus-admin.html",
  "/%2Fsurplus-admin.html",
  "/surplus-admin%2ehtml",
  "/./surplus-admin.html",
  "/surplus-admin.html/.",
  "/foo/../surplus-admin.html",
  "/foo/../../public/surplus-admin.html"
];

function hashToken(value) {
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

function startSupabase() {
  const sessions = new Map([
    [hashToken(ADMIN_TOKEN), {
      id: "session-admin",
      member_id: ADMIN_ID,
      expires_at: "2099-01-01T00:00:00.000Z"
    }],
    [hashToken(MEMBER_TOKEN), {
      id: "session-member",
      member_id: MEMBER_ID,
      expires_at: "2099-01-01T00:00:00.000Z"
    }]
  ]);
  const members = new Map([
    [ADMIN_ID, {
      id: ADMIN_ID,
      email: "Owner@Example.Test",
      name: "Fixture Owner",
      subscription_status: "active"
    }],
    [MEMBER_ID, {
      id: MEMBER_ID,
      email: "member@example.test",
      name: "Fixture Member",
      subscription_status: "active"
    }]
  ]);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    let rows = [];
    if (table === "member_sessions") {
      const tokenHash = String(url.searchParams.get("token_hash") || "").replace(/^eq\./, "");
      const session = sessions.get(tokenHash);
      rows = session ? [session] : [];
    } else if (table === "members") {
      const id = String(url.searchParams.get("id") || "").replace(/^eq\./, "");
      const member = members.get(id);
      rows = member ? [member] : [];
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(rows));
  });

  return { server, port: () => listen(server) };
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
        ADMIN_EMAILS: ADMIN_EMAIL,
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

function request(port, requestPath, cookie, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: requestPath,
      method,
      headers: {
        Accept: requestPath.startsWith("/api/") ? "application/json" : "text/html",
        ...(cookie ? { Cookie: `surplus_session=${encodeURIComponent(cookie)}` } : {})
      }
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8")
        });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

test("owner console source and robots.txt do not advertise the allowlist", () => {
  const html = fs.readFileSync(path.join(root, "public", "surplus-admin.html"), "utf8");
  const robots = fs.readFileSync(path.join(root, "public", "robots.txt"), "utf8");
  const member = fs.readFileSync(path.join(root, "public", "surplus-member.html"), "utf8");
  assert.doesNotMatch(html, /ADMIN_EMAILS/);
  assert.match(html, /noindex, nofollow/);
  assert.match(robots, /Disallow:\s*\/surplus-admin\.html/);
  assert.match(member, /id="memberAdminLink" href="\/surplus-admin\.html"/);
  assert.match(member, /id="topbarAdminLink" href="\/surplus-admin\.html"/);
  assert.match(member, /id="mobileOwnerDashboardLink" href="\/surplus-admin\.html"/);
});

test("owner console is served only to an allowlisted member session", async (t) => {
  const supabase = startSupabase();
  const supabasePort = await supabase.port();
  t.after(() => new Promise((resolve) => supabase.server.close(resolve)));
  const appPort = await freePort();
  const app = await startApp(appPort, supabasePort);
  t.after(() => new Promise((resolve) => {
    if (app.child.exitCode !== null || app.child.signalCode !== null) {
      resolve();
      return;
    }
    app.child.once("exit", () => resolve());
    app.child.kill();
  }));

  await t.test("a logged-out request gets the same 404 as a missing page", async () => {
    const hidden = await request(appPort, "/surplus-admin.html");
    const missing = await request(appPort, "/no-such-page.html");
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body, "Not found");
    assert.equal(hidden.body, missing.body);
    assert.equal(hidden.headers["content-type"], missing.headers["content-type"]);
    assert.equal(hidden.headers["cache-control"], missing.headers["cache-control"]);
    assert.equal(hidden.headers["cache-control"], "no-store");
    assert.equal(hidden.headers["x-robots-tag"], undefined);
    assert.doesNotMatch(hidden.body, /Owner console|ADMIN_EMAILS|Member roster/);
  });

  await t.test("HEAD and concealed paths stay 404 for a logged-out visitor", async () => {
    const head = await request(appPort, "/surplus-admin.html", undefined, "HEAD");
    assert.equal(head.status, 404);
    for (const requestPath of concealedPaths) {
      const response = await request(appPort, requestPath);
      assert.equal(response.status, 404, requestPath);
      assert.equal(response.body, "Not found", requestPath);
      assert.doesNotMatch(response.body, /Owner console/);
    }
  });

  await t.test("a signed-in member who is not on the allowlist gets 404", async () => {
    const response = await request(appPort, "/surplus-admin.html?range=30d", MEMBER_TOKEN);
    assert.equal(response.status, 404);
    assert.equal(response.body, "Not found");
    assert.doesNotMatch(response.body, /Owner console|ADMIN_EMAILS/);
  });

  await t.test("an unknown session cookie gets 404", async () => {
    const response = await request(appPort, "/surplus-admin.html", UNKNOWN_TOKEN);
    assert.equal(response.status, 404);
    assert.equal(response.body, "Not found");
  });

  await t.test("an allowlisted admin session gets the console", async () => {
    const response = await request(appPort, "/surplus-admin.html?range=7d", ADMIN_TOKEN);
    assert.equal(response.status, 200);
    assert.match(response.headers["content-type"], /^text\/html/);
    assert.match(response.headers["cache-control"], /private,\s*no-store/);
    assert.match(response.headers["vary"], /Cookie/);
    assert.match(response.headers["x-robots-tag"], /noindex/);
    assert.match(response.headers["x-robots-tag"], /nofollow/);
    assert.match(response.body, /Owner console/);
    assert.match(response.body, /Member roster/);
    assert.doesNotMatch(response.body, /ADMIN_EMAILS/);
  });

  await t.test("public pages stay public", async () => {
    const home = await request(appPort, "/surplus.html");
    const memberPage = await request(appPort, "/surplus-member.html");
    const robots = await request(appPort, "/robots.txt");
    const health = await request(appPort, "/api/health");
    assert.equal(home.status, 200);
    assert.equal(home.headers["cache-control"], undefined);
    assert.equal(home.headers["x-robots-tag"], undefined);
    assert.match(home.body, /<html/i);
    assert.equal(memberPage.status, 200);
    assert.match(memberPage.body, /id="memberAdminLink" href="\/surplus-admin\.html"/);
    assert.equal(robots.status, 200);
    assert.match(robots.body, /Disallow:\s*\/surplus-admin\.html/);
    assert.equal(health.status, 200);
  });

  await t.test("the admin API still rejects logged-out and non-admin sessions", async () => {
    const loggedOut = await request(appPort, "/api/admin/overview");
    const member = await request(appPort, "/api/admin/overview", MEMBER_TOKEN);
    assert.equal(loggedOut.status, 403);
    assert.match(loggedOut.body, /Administrator access is required/);
    assert.equal(member.status, 403);
    assert.match(member.body, /Administrator access is required/);
  });
});
