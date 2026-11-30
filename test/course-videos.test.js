"use strict";

const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("node:child_process");
const test = require("node:test");

const root = path.join(__dirname, "..");
const {
  parseExternalVideo,
  parseDuration,
  formatDuration,
  publicHomepageVideo,
  courseVideoMaxBytes
} = require("../course-videos");
const { uploadWithTus, TUS_CHUNK_BYTES } = require("../public/course-video-upload");
const { memberProfileDeletionPlan } = require("../server").__test;

const ADMIN_EMAIL = "owner@example.test";
const ADMIN_TOKEN = "course-admin-session";
const MEMBER_TOKEN = "course-member-session";
const LAPSED_TOKEN = "course-lapsed-session";
const ADMIN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LAPSED_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SECRET = "sb_secret_test_only";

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

function matches(row, params) {
  for (const [key, raw] of params.entries()) {
    if (["select", "order", "limit"].includes(key)) continue;
    const value = String(raw);
    if (value.startsWith("eq.")) {
      if (String(row[key]) !== value.slice(3)) return false;
    } else if (value.startsWith("neq.")) {
      if (String(row[key]) === value.slice(4)) return false;
    } else if (value.startsWith("gt.")) {
      if (!(String(row[key]) > value.slice(3))) return false;
    } else if (value === "is.null") {
      if (row[key] != null) return false;
    } else if (value.startsWith("in.(") && value.endsWith(")")) {
      const allowed = value.slice(4, -1).split(",");
      if (!allowed.includes(String(row[key]))) return false;
    }
  }
  return true;
}

function startSupabase() {
  const sessions = [
    { id: "session-admin", member_id: ADMIN_ID, token_hash: hashToken(ADMIN_TOKEN), expires_at: "2099-01-01T00:00:00.000Z" },
    { id: "session-member", member_id: MEMBER_ID, token_hash: hashToken(MEMBER_TOKEN), expires_at: "2099-01-01T00:00:00.000Z" },
    { id: "session-lapsed", member_id: LAPSED_ID, token_hash: hashToken(LAPSED_TOKEN), expires_at: "2099-01-01T00:00:00.000Z" }
  ];
  const members = [
    { id: ADMIN_ID, email: "Owner@Example.Test", name: "Fixture Owner", subscription_status: "active" },
    { id: MEMBER_ID, email: "member@example.test", name: "Fixture Member", subscription_status: "active", current_period_end: null },
    { id: LAPSED_ID, email: "lapsed@example.test", name: "Lapsed Member", subscription_status: "canceled", current_period_end: "2020-01-01T00:00:00.000Z" }
  ];
  const tables = {
    member_sessions: sessions,
    members,
    course_videos: [],
    course_video_uploads: [],
    course_video_completions: []
  };
  const signed = new Set();
  const calls = [];

  function send(res, status, payload) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(typeof payload === "string" ? payload : JSON.stringify(payload));
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method, path: url.pathname, apikey: req.headers.apikey || "" });
      if (req.headers.apikey !== SECRET) return send(res, 401, { message: "missing key" });

      const objectPath = decodeURIComponent(url.pathname).split("course-videos/")[1] || "";
      if (url.pathname.startsWith("/storage/v1/object/upload/sign/")) {
        signed.add(objectPath);
        return send(res, 200, { url: `/object/upload/sign/course-videos/${objectPath}?token=upload-token` });
      }
      if (url.pathname.startsWith("/storage/v1/object/info/")) {
        if (!signed.has(objectPath)) return send(res, 404, { message: "not found" });
        return send(res, 200, { size: 2048, contentType: "video/mp4" });
      }
      if (req.method === "POST" && url.pathname.startsWith("/storage/v1/object/sign/")) {
        return send(res, 200, { signedURL: `/object/sign/course-videos/${objectPath}?token=play-token` });
      }
      if (req.method === "DELETE" && url.pathname.startsWith("/storage/v1/object/")) {
        return send(res, 200, []);
      }

      const table = url.pathname.replace(/^\/rest\/v1\//, "");
      const rows = tables[table];
      if (!rows) return send(res, 404, { code: "PGRST205", message: `Could not find the table '${table}' in the schema cache` });
      if (req.method === "GET") {
        let found = rows.filter((row) => matches(row, url.searchParams));
        const order = url.searchParams.get("order");
        if (order) {
          const [field, direction] = order.split(".").slice(0, 2);
          found.sort((a, b) => (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0) * (direction === "desc" ? -1 : 1));
        }
        const limit = Number(url.searchParams.get("limit") || found.length);
        return send(res, 200, found.slice(0, limit));
      }
      if (req.method === "POST" && url.searchParams.get("on_conflict")) {
        const existing = rows.find((row) => row.member_id === body.member_id && row.video_id === body.video_id);
        if (existing) Object.assign(existing, body);
        else rows.push({ ...body });
        return send(res, 201, [existing || rows[rows.length - 1]]);
      }
      if (req.method === "POST") {
        const saved = { ...body };
        rows.push(saved);
        return send(res, 201, [saved]);
      }
      if (req.method === "PATCH") {
        const found = rows.filter((row) => matches(row, url.searchParams));
        found.forEach((row) => Object.assign(row, body));
        return send(res, 200, found);
      }
      if (req.method === "DELETE") {
        const keep = rows.filter((row) => !matches(row, url.searchParams));
        rows.splice(0, rows.length, ...keep);
        return send(res, 200, []);
      }
      return send(res, 405, { message: "method" });
    });
  });

  return { server, calls, port: () => listen(server) };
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
        SUPABASE_SECRET_KEY: SECRET,
        ADMIN_EMAILS: ADMIN_EMAIL,
        NODE_ENV: "test"
      },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`server did not start\n${output}`));
    }, 8000);
    child.stdout.on("data", (chunk) => {
      output += chunk;
      if (!settled && output.includes("Surplus website running")) {
        settled = true;
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`server exited ${code}\n${output}`));
    });
  });
}

function request(port, requestPath, { method = "GET", cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: requestPath,
      method,
      headers: {
        Accept: requestPath.startsWith("/api/") ? "application/json" : "text/html",
        ...(payload ? { "Content-Type": "application/json", "Content-Length": String(payload.length) } : {}),
        ...(cookie ? { Cookie: `surplus_session=${encodeURIComponent(cookie)}` } : {})
      }
    }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function fakeFile(size) {
  const data = Buffer.alloc(size, 7);
  return { size: data.length, slice: (start, end) => data.subarray(start, end) };
}

test("lesson links, length, and the public homepage shape stay strict", () => {
  const youtube = parseExternalVideo("https://youtu.be/abcdefghijk?t=12");
  assert.equal(youtube.provider, "youtube");
  assert.equal(youtube.id, "abcdefghijk");
  assert.equal(youtube.embedUrl, "https://www.youtube-nocookie.com/embed/abcdefghijk");
  const shorts = parseExternalVideo("https://www.youtube.com/shorts/abcdefghijk");
  assert.equal(shorts.id, "abcdefghijk");
  const vimeo = parseExternalVideo("https://vimeo.com/123456789");
  assert.equal(vimeo.provider, "vimeo");
  assert.equal(vimeo.embedUrl, "https://player.vimeo.com/video/123456789");
  assert.equal(parseExternalVideo("https://example.com/watch?v=abcdefghijk").error, "Paste a YouTube or Vimeo link.");
  assert.equal(parseDuration("12:04").value, 724);
  assert.equal(parseDuration("1:02:03").value, 3723);
  assert.equal(formatDuration(3723), "1:02:03");
  assert.equal(courseVideoMaxBytes(), 50 * 1024 * 1024);

  const homepage = publicHomepageVideo({
    title: "Welcome",
    description: "Start here",
    source_type: "upload",
    storage_path: "videos/1/private.mp4",
    thumbnail_path: "thumbnails/1/cover.jpg",
    duration_seconds: 90
  }, "https://liveinsurplus.com");
  assert.equal(homepage.player, "video");
  assert.equal(homepage.url, "https://liveinsurplus.com/api/public/homepage-video/media");
  assert.equal(homepage.posterUrl, "https://liveinsurplus.com/api/public/homepage-video/poster");
  assert.equal(JSON.stringify(homepage).includes("private.mp4"), false);
});

test("a dropped upload chunk resumes from the saved offset", async () => {
  const file = fakeFile(TUS_CHUNK_BYTES + 32);
  let offset = 0;
  let failed = false;
  await uploadWithTus(file, {
    endpoint: "https://storage.test/storage/v1/upload/resumable",
    token: "signed-token",
    bucket: "course-videos",
    objectPath: "videos/1/lesson.mp4",
    contentType: "video/mp4"
  }, {
    async fetch(url, options) {
      const header = (name) => options.headers[name] ?? options.headers[name.toLowerCase()] ?? null;
      if (options.method === "POST") {
        assert.equal(header("x-signature"), "signed-token");
        assert.match(header("Upload-Metadata"), /bucketName /);
        assert.doesNotMatch(header("Upload-Metadata"), /sb_secret/);
        return { ok: true, status: 201, headers: { get: (name) => name.toLowerCase() === "location" ? "https://storage.test/upload/1" : null }, text: async () => "" };
      }
      if (options.method === "HEAD") {
        return { ok: true, status: 200, headers: { get: (name) => name.toLowerCase() === "upload-offset" ? String(offset) : null }, text: async () => "" };
      }
      const start = Number(header("Upload-Offset"));
      if (!failed && start === 0) {
        failed = true;
        return { ok: false, status: 500, headers: { get: () => null }, text: async () => "dropped" };
      }
      offset = start + options.body.length;
      return { ok: true, status: 204, headers: { get: (name) => name.toLowerCase() === "upload-offset" ? String(offset) : null }, text: async () => "" };
    }
  });
  assert.equal(failed, true);
  assert.equal(offset, file.size);
});

test("course video tables stay private and erasure clears lesson completion", () => {
  const sql = fs.readFileSync(path.join(root, "supabase-course-videos.sql"), "utf8");
  for (const table of ["course_videos", "course_video_uploads", "course_video_completions"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
    assert.match(sql, new RegExp(`alter table public\\.${table} force row level security`));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon`));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from authenticated`));
    assert.match(sql, new RegExp(`grant select, insert, update, delete on table public\\.${table} to service_role`));
    assert.doesNotMatch(sql, new RegExp(`grant [^;]*\\bon table public\\.${table} to anon`, "i"));
    assert.doesNotMatch(sql, new RegExp(`create policy[^;]*\\bon public\\.${table}`, "i"));
  }
  assert.match(sql, /insert into storage\.buckets/);
  assert.match(sql, /course-videos/);
  assert.match(sql, /public = false/);
  const erasure = sql.slice(sql.lastIndexOf("create or replace function public.erase_ended_member_profile"));
  const completion = erasure.indexOf("delete from public.course_video_completions");
  const members = erasure.indexOf("delete from public.members");
  assert.ok(completion > 0 && completion < members);
  const plan = memberProfileDeletionPlan(MEMBER_ID).map((step) => step.table);
  assert.ok(plan.indexOf("course_video_completions") > -1);
  assert.ok(plan.indexOf("course_video_completions") < plan.lastIndexOf("members"));
});

test("only an allowlisted admin can manage videos, and only active members can watch", async (t) => {
  const supabase = startSupabase();
  const supabasePort = await supabase.port();
  t.after(() => new Promise((resolve) => supabase.server.close(resolve)));
  const appPort = await freePort();
  const child = await startApp(appPort, supabasePort);
  t.after(() => new Promise((resolve) => {
    child.once("exit", () => resolve());
    child.kill();
  }));

  const hidden = await request(appPort, "/surplus-admin-videos.html");
  const missing = await request(appPort, "/no-such-page.html");
  assert.equal(hidden.status, 404);
  assert.equal(hidden.text, missing.text);
  assert.equal((await request(appPort, "/surplus-admin-videos.html", { cookie: MEMBER_TOKEN })).status, 404);
  const page = await request(appPort, "/surplus-admin-videos.html", { cookie: ADMIN_TOKEN });
  assert.equal(page.status, 200);
  assert.match(page.headers["cache-control"], /private, no-store/);
  assert.match(page.headers["x-robots-tag"], /noindex/);
  assert.match(page.text, /Drop a video here/);
  assert.match(page.text, /state\.mode === "upload" && state\.file/);
  assert.doesNotMatch(page.text, /sb_secret|ADMIN_EMAILS/);
  assert.match(fs.readFileSync(path.join(root, "public", "robots.txt"), "utf8"), /Disallow:\s*\/surplus-admin-videos\.html/);

  assert.equal((await request(appPort, "/api/admin/course-videos")).status, 403);
  assert.equal((await request(appPort, "/api/admin/course-videos", { cookie: MEMBER_TOKEN })).status, 403);
  assert.equal((await request(appPort, "/api/admin/course-videos/uploads", {
    method: "POST",
    cookie: MEMBER_TOKEN,
    body: { moduleKey: "1", kind: "video", fileName: "lesson.mp4", contentType: "video/mp4", fileSize: 1024 }
  })).status, 403);

  const tooBig = await request(appPort, "/api/admin/course-videos/uploads", {
    method: "POST",
    cookie: ADMIN_TOKEN,
    body: { moduleKey: "1", kind: "video", fileName: "huge.mp4", contentType: "video/mp4", fileSize: 51 * 1024 * 1024 }
  });
  assert.equal(tooBig.status, 400);
  assert.match(tooBig.json.error, /50 MB/);
  assert.equal(supabase.calls.some((call) => call.path.includes("/object/upload/sign/")), false);

  const upload = await request(appPort, "/api/admin/course-videos/uploads", {
    method: "POST",
    cookie: ADMIN_TOKEN,
    body: { moduleKey: "1", kind: "video", fileName: "welcome.mp4", contentType: "video/mp4", fileSize: 2048 }
  });
  assert.equal(upload.status, 200);
  assert.equal(upload.json.upload.bucket, "course-videos");
  assert.match(upload.json.upload.token, /^upload-/);
  assert.match(upload.json.upload.endpoint, /\/storage\/v1\/upload\/resumable$/);
  assert.doesNotMatch(JSON.stringify(upload.json), new RegExp(SECRET));

  const both = await request(appPort, "/api/admin/course-videos", {
    method: "POST",
    cookie: ADMIN_TOKEN,
    body: {
      moduleKey: "1",
      title: "Both sources",
      uploadId: upload.json.upload.uploadId,
      externalUrl: "https://youtu.be/abcdefghijk"
    }
  });
  assert.equal(both.status, 400);
  assert.match(both.json.error, /not both/);

  const created = await request(appPort, "/api/admin/course-videos", {
    method: "POST",
    cookie: ADMIN_TOKEN,
    body: {
      moduleKey: "1",
      title: "Welcome to the module",
      description: "Start with the money you actually have.",
      uploadId: upload.json.upload.uploadId,
      published: true,
      duration: 95
    }
  });
  assert.equal(created.status, 200);
  assert.equal(created.json.video.provider, "file");
  assert.equal(created.json.video.published, true);
  assert.equal(JSON.stringify(created.json).includes("videos/1/"), false);

  const linked = await request(appPort, "/api/admin/course-videos", {
    method: "POST",
    cookie: ADMIN_TOKEN,
    body: {
      moduleKey: "1",
      title: "The public intro",
      externalUrl: "https://www.youtube.com/watch?v=abcdefghijk",
      published: false,
      homepage: true,
      duration: "3:00"
    }
  });
  assert.equal(linked.status, 200);
  assert.equal(linked.json.video.homepage, true);
  assert.equal(linked.json.video.published, false);

  const ids = [linked.json.video.id, created.json.video.id];
  const reorder = await request(appPort, "/api/admin/course-videos/reorder", {
    method: "POST",
    cookie: ADMIN_TOKEN,
    body: { moduleKey: "1", ids }
  });
  assert.equal(reorder.status, 200);

  const loggedOut = await request(appPort, "/api/member/course-videos?module=1");
  assert.equal(loggedOut.status, 401);
  const lapsed = await request(appPort, "/api/member/course-videos?module=1", { cookie: LAPSED_TOKEN });
  assert.equal(lapsed.status, 403);
  const memberList = await request(appPort, "/api/member/course-videos?module=1", { cookie: MEMBER_TOKEN });
  assert.equal(memberList.status, 200);
  assert.equal(memberList.json.videos.length, 1);
  assert.equal(memberList.json.videos[0].title, "Welcome to the module");
  assert.match(memberList.json.videos[0].playbackUrl, /token=play-token/);
  assert.equal(memberList.json.videos[0].completed, false);
  const playbackExpires = Date.parse(memberList.json.videos[0].expiresAt);
  assert.ok(playbackExpires > Date.now() + 50 * 60 * 1000);
  assert.ok(playbackExpires < Date.now() + 70 * 60 * 1000);
  assert.doesNotMatch(JSON.stringify(memberList.json), /storage_path|sb_secret/);

  const done = await request(appPort, `/api/member/course-videos/${created.json.video.id}/complete`, {
    method: "POST",
    cookie: MEMBER_TOKEN,
    body: { completed: true }
  });
  assert.equal(done.status, 200);
  assert.equal(done.json.completed, true);
  const hiddenComplete = await request(appPort, `/api/member/course-videos/${linked.json.video.id}/complete`, {
    method: "POST",
    cookie: MEMBER_TOKEN,
    body: { completed: true }
  });
  assert.equal(hiddenComplete.status, 404);
  const again = await request(appPort, "/api/member/course-videos?module=1", { cookie: MEMBER_TOKEN });
  assert.equal(again.json.videos[0].completed, true);
  const adminWatch = await request(appPort, "/api/member/course-videos?module=1", { cookie: ADMIN_TOKEN });
  assert.equal(adminWatch.json.videos[0].completed, false);

  const homepage = await request(appPort, "/api/public/homepage-video");
  assert.equal(homepage.status, 200);
  assert.equal(homepage.json.video.provider, "youtube");
  assert.equal(homepage.json.video.player, "iframe");
  assert.equal(homepage.json.video.url, "https://www.youtube-nocookie.com/embed/abcdefghijk");
  assert.doesNotMatch(JSON.stringify(homepage.json), /play-token|storage_path/);
  const media = await request(appPort, "/api/public/homepage-video/media");
  assert.equal(media.status, 302);
  assert.equal(media.headers.location, "https://www.youtube-nocookie.com/embed/abcdefghijk");

  await request(appPort, `/api/admin/course-videos/${linked.json.video.id}`, {
    method: "PATCH",
    cookie: ADMIN_TOKEN,
    body: { homepage: false }
  });
  await request(appPort, `/api/admin/course-videos/${created.json.video.id}`, {
    method: "PATCH",
    cookie: ADMIN_TOKEN,
    body: { homepage: true }
  });
  const fileHome = await request(appPort, "/api/public/homepage-video");
  assert.equal(fileHome.json.video.player, "video");
  assert.match(fileHome.json.video.url, /\/api\/public\/homepage-video\/media$/);
  const fileMedia = await request(appPort, "/api/public/homepage-video/media");
  assert.equal(fileMedia.status, 302);
  assert.match(fileMedia.headers.location, /token=play-token/);
  assert.match(fileMedia.headers["cache-control"], /no-store/);

  const removed = await request(appPort, `/api/admin/course-videos/${created.json.video.id}`, {
    method: "DELETE",
    cookie: ADMIN_TOKEN
  });
  assert.equal(removed.status, 200);
  const afterDelete = await request(appPort, "/api/member/course-videos?module=1", { cookie: MEMBER_TOKEN });
  assert.equal(afterDelete.json.videos.length, 0);
  const cleared = await request(appPort, "/api/public/homepage-video");
  assert.equal(cleared.json.video, null);
});
