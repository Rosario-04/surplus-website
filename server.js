const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Stripe = require("stripe");
const { MEMBER_LESSONS } = require("./member-lessons");
const { planHousehold, snapshotInputError, PLAN_VERSION } = require("./public/member-tools");
const { createCourseVideoApi } = require("./course-videos");
const { checkinsThisMonth } = require("./public/member-plan-view");

const publicDir = path.join(__dirname, "public");
const dataDir = path.join(__dirname, "data");
const waitlistFile = path.join(dataDir, "waitlist.json");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const resendApiKey = process.env.RESEND_API_KEY || "";
const resendSegmentId = process.env.RESEND_SEGMENT_ID || "";
const waitlistFromEmail = process.env.WAITLIST_FROM_EMAIL || "Surplus <hello@liveinsurplus.com>";
const siteUrl = (process.env.SITE_URL || "https://liveinsurplus.com").replace(/\/$/, "");
const stripeSecretKey = process.env.STRIPE_SECRET_KEY || "";
const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET || "";
const stripeFoundingPriceId = process.env.STRIPE_FOUNDING_PRICE_ID || "";
const stripeRegularPriceId = process.env.STRIPE_REGULAR_PRICE_ID || "";
const stripe = stripeSecretKey ? new Stripe(stripeSecretKey) : null;
const foundingBetaCheckoutEnabled = process.env.FOUNDING_BETA_CHECKOUT_ENABLED === "true";
const foundingBetaReservationSeconds = 120;
const foundingBetaSpotLimit = 10;
const foundingBetaExpectedAmount = 3000;
const foundingBetaExpectedCurrency = "usd";
const discordClientId = process.env.DISCORD_CLIENT_ID || "";
const discordClientSecret = process.env.DISCORD_CLIENT_SECRET || "";
const discordBotToken = process.env.DISCORD_BOT_TOKEN || "";
const discordGuildId = process.env.DISCORD_GUILD_ID || "";
const discordMemberRoleId = process.env.DISCORD_MEMBER_ROLE_ID || "";
const discordFoundingRoleId = process.env.DISCORD_FOUNDING_ROLE_ID || "";
const adminEmails = new Set(
  String(process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((email) => normalizeEmail(email))
    .filter(Boolean)
);
const sessionCookieName = "surplus_session";
const discordStateCookieName = "surplus_discord_state";
const memberSessionDays = 30;
const magicLinkMinutes = 20;
const discordRequestTimeoutMs = 15_000;
const discordSyncLeaseSeconds = 90;
const discordLeaseRpcTimeoutMs = 7_500;
const discordLeaseDeadlineSafetyMs = 1_000;
const discordMutationLeaseBufferMs = 10_000;
const discordMutationMinimumLeaseMs = discordRequestTimeoutMs + discordMutationLeaseBufferMs;
const rateLimitWindowMs = 15 * 60 * 1000;
const rateLimitMax = 5;
const defaultJsonBodyLimitBytes = 20_000;
const memberStateBodyLimitBytes = 512 * 1024;
const signupAttempts = new Map();
let foundingPriceValidationPromise = null;
const PROTECTED_MEMBER_TOOLS = new Map([
  ["moneyPlanner", "Money System Planner"],
  ["foundationPlan", "Foundation Plan"],
  ["offerOutreach", "Offer & Outreach Tracker"],
  ["aiWorkbench", "AI Workbench"],
  ["serviceOperations", "Service Operations"],
  ["propertyReadiness", "Property Readiness"],
  ["debtPayoff", "Debt Payoff Planner"],
  ["jobPrice", "Job Price Calculator"],
  ["sinkingFunds", "Sinking Funds"]
]);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8"
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(payload));
}

function sendPrivateJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(payload));
}

function requestPathForLog(req) {
  return String(req.url || "/")
    .split("?")[0]
    .slice(0, 300)
    .replace(/[^\x20-\x7e]/g, "?");
}

function isApiRequest(req) {
  const requestPath = String(req.url || "/").split("?")[0];
  return requestPath === "/api" || requestPath.startsWith("/api/");
}

function sendBadRequest(req, res) {
  if (isApiRequest(req)) {
    sendJson(res, 400, { error: "bad_request" });
    return;
  }
  res.writeHead(400, {
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  });
  res.end("Bad request");
}

function handleUnexpectedRequestError(req, res, error) {
  try {
    const category = String(error?.name || "Error").replace(/[^a-z0-9_.-]/gi, "").slice(0, 80) || "Error";
    const stackFrames = String(error?.stack || "")
      .split("\n")
      .slice(1, 12)
      .join("\n")
      .slice(0, 4_000);
    console.error("Unexpected request failure", {
      method: String(req.method || "UNKNOWN").slice(0, 20),
      path: requestPathForLog(req),
      category,
      stack: stackFrames ? `${category}\n${stackFrames}` : category
    });

    if (res.writableEnded || res.destroyed) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (isApiRequest(req)) {
      sendJson(res, 500, { error: "internal_server_error" });
      return;
    }
    res.writeHead(500, {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff"
    });
    res.end("Internal server error");
  } catch (responseError) {
    try {
      if (!res.destroyed) res.destroy();
    } catch (destroyError) {
      // The request boundary must never raise a second process-level error.
    }
  }
}

function safePath(urlPath) {
  const decodedPath = decodeURIComponent(urlPath.split("?")[0]);
  const requested = decodedPath === "/" ? "/surplus.html" : decodedPath;
  const filePath = path.normalize(path.join(publicDir, requested));
  if (!filePath.startsWith(publicDir)) return null;
  return filePath;
}

const adminConsolePath = path.join(publicDir, "surplus-admin.html");
const adminVideosPath = path.join(publicDir, "surplus-admin-videos.html");

function sendNotFound(res) {
  res.writeHead(404, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end("Not found");
}

function sendStaticFile(res, filePath, headers = {}) {
  fs.readFile(filePath, (error, data) => {
    if (error) {
      sendNotFound(res);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      ...headers
    });
    res.end(data);
  });
}

function readJsonBody(req, maxBytes = defaultJsonBodyLimitBytes) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (tooLarge) return;
      if (size > maxBytes) {
        tooLarge = true;
        body = "";
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      if (tooLarge) {
        const error = new Error("Request body is too large.");
        error.statusCode = 413;
        reject(error);
        return;
      }
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJsonBodyError(res, error) {
  return sendJson(res, error?.statusCode === 413 ? 413 : 400, {
    error: error?.statusCode === 413 ? "Request body is too large." : error.message
  });
}

function readRawBody(req, maxBytes = 100_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function normalizeText(value, maxLength) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase().slice(0, 254);
}

function normalizeCode(value, maxLength = 80) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, maxLength);
}

function getChangedProtectedMemberTool(existingProgress, requestedProgress) {
  const existingTools = existingProgress?.tools && typeof existingProgress.tools === "object"
    ? existingProgress.tools
    : {};
  const requestedTools = requestedProgress?.tools && typeof requestedProgress.tools === "object"
    ? requestedProgress.tools
    : {};
  for (const toolName of PROTECTED_MEMBER_TOOLS.keys()) {
    if (JSON.stringify(existingTools[toolName] || null) !== JSON.stringify(requestedTools[toolName] || null)) {
      return toolName;
    }
  }
  return null;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded) return forwarded.split(",")[0].trim();
  return req.socket.remoteAddress || "unknown";
}

function isRateLimited(ip) {
  const now = Date.now();
  const recent = (signupAttempts.get(ip) || []).filter((time) => now - time < rateLimitWindowMs);
  recent.push(now);
  signupAttempts.set(ip, recent);
  return recent.length > rateLimitMax;
}

function supabaseHeaders(prefer = "") {
  const headers = {
    apikey: supabaseSecretKey,
    "Content-Type": "application/json"
  };
  if (prefer) headers.Prefer = prefer;
  if (!supabaseSecretKey.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${supabaseSecretKey}`;
  }
  return headers;
}

function hashToken(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function parseCookies(req) {
  return String(req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim().split("="))
    .reduce((cookies, [key, ...value]) => {
      if (!key) return cookies;
      try {
        cookies[key] = decodeURIComponent(value.join("="));
      } catch (error) {
        // Malformed cookie values are invalid credentials, not server failures.
      }
      return cookies;
    }, {});
}

function setSessionCookie(res, token) {
  const secure = siteUrl.startsWith("https://") ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${memberSessionDays * 86400}${secure}`
  );
}

function clearSessionCookie(res) {
  const secure = siteUrl.startsWith("https://") ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
  );
}

function setDiscordStateCookie(res, state) {
  const secure = siteUrl.startsWith("https://") ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${discordStateCookieName}=${encodeURIComponent(state)}; Path=/api/discord; HttpOnly; SameSite=Lax; Max-Age=600${secure}`
  );
}

function clearDiscordStateCookie(res) {
  const secure = siteUrl.startsWith("https://") ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${discordStateCookieName}=; Path=/api/discord; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
  );
}

async function supabaseSelect(table, params) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}?${new URLSearchParams(params)}`, {
    headers: supabaseHeaders()
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Supabase ${table} query failed (${response.status}): ${error}`);
  }
  return response.json();
}

async function supabaseInsert(table, payload, prefer = "return=representation") {
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}`, {
    method: "POST",
    headers: supabaseHeaders(prefer),
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => []);
  if (!response.ok) {
    const detail = typeof result === "string" ? result : JSON.stringify(result || "");
    throw new Error(`Supabase ${table} insert failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return Array.isArray(result) ? result[0] || null : result;
}

async function supabaseUpsert(table, payload, onConflict) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
    method: "POST",
    headers: supabaseHeaders("resolution=merge-duplicates,return=representation"),
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => []);
  if (!response.ok) {
    console.error(`Supabase ${table} upsert error:`, response.status, result);
    const detail = typeof result === "string" ? result : JSON.stringify(result || "");
    throw new Error(`Supabase ${table} upsert failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return Array.isArray(result) ? result[0] || null : result;
}

async function supabasePatch(table, filters, payload) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}?${new URLSearchParams(filters)}`, {
    method: "PATCH",
    headers: supabaseHeaders("return=representation"),
    body: JSON.stringify(payload)
  });
  const result = await response.json().catch(() => []);
  if (!response.ok) {
    const detail = typeof result === "string" ? result : JSON.stringify(result || "");
    throw new Error(`Supabase ${table} update failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return Array.isArray(result) ? result[0] || null : result;
}

async function supabaseDelete(table, filters) {
  const response = await fetch(`${supabaseUrl}/rest/v1/${table}?${new URLSearchParams(filters)}`, {
    method: "DELETE",
    headers: supabaseHeaders("return=minimal")
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Supabase ${table} delete failed (${response.status}): ${detail.slice(0, 300)}`);
  }
}

async function storageRequest(method, storagePath, body) {
  const response = await fetch(`${supabaseUrl}/storage/v1/${storagePath}`, {
    method,
    headers: supabaseHeaders(),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const error = new Error(`Storage request failed (${response.status})`);
    error.statusCode = response.status;
    error.detail = (payload && (payload.message || payload.error)) || text.slice(0, 300);
    throw error;
  }
  return payload;
}

const courseVideos = createCourseVideoApi({
  sendJson,
  sendPrivateJson,
  readJsonBody,
  getAuthenticatedMember,
  isAdminMember,
  membershipAllowsAccess,
  supabaseSelect,
  supabaseInsert,
  supabaseUpsert,
  supabasePatch,
  supabaseDelete,
  storageRequest,
  supabaseConfigured: () => Boolean(supabaseUrl && supabaseSecretKey),
  supabaseUrl: () => supabaseUrl,
  siteUrl: () => siteUrl,
  clientIp,
  fetchImpl: (...args) => fetch(...args)
});

async function supabaseRpc(functionName, payload, options = {}) {
  const controller = options.timeoutMs ? new AbortController() : null;
  const timeout = controller
    ? setTimeout(() => controller.abort(), options.timeoutMs)
    : null;
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${functionName}`, {
      method: "POST",
      headers: supabaseHeaders(),
      body: JSON.stringify(payload),
      signal: controller?.signal
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(`Supabase ${functionName} RPC failed (${response.status})`);
    }
    return result;
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeoutError = new Error(`Supabase ${functionName} RPC timed out`);
      timeoutError.name = "SupabaseRpcTimeoutError";
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function saveToSupabase(entry) {
  const headers = {
    apikey: supabaseSecretKey,
    "Content-Type": "application/json",
    Prefer: "return=representation"
  };
  if (!supabaseSecretKey.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${supabaseSecretKey}`;
  }

  const response = await fetch(`${supabaseUrl}/rest/v1/waitlist`, {
    method: "POST",
    headers,
    body: JSON.stringify(entry)
  });

  const result = await response.json().catch(() => []);
  if (response.status === 409 || result?.code === "23505") {
    return { duplicate: true };
  }
  if (!response.ok) {
    console.error("Supabase waitlist error:", response.status, result);
    throw new Error("Unable to save waitlist signup");
  }
  const record = Array.isArray(result) ? result[0] : result;
  return { duplicate: false, record, position: record?.waitlist_number || null };
}

async function findSupabaseWaitlistEntry(email) {
  const headers = { apikey: supabaseSecretKey };
  if (!supabaseSecretKey.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${supabaseSecretKey}`;
  }
  const params = new URLSearchParams({
    select: "id,waitlist_number",
    email: `eq.${email}`,
    limit: "1"
  });
  const response = await fetch(`${supabaseUrl}/rest/v1/waitlist?${params}`, { headers });
  if (!response.ok) return null;
  const result = await response.json().catch(() => []);
  return Array.isArray(result) ? result[0] || null : null;
}

async function updateSupabaseEmailStatus(id, status) {
  if (!id) return;
  const headers = {
    apikey: supabaseSecretKey,
    "Content-Type": "application/json",
    Prefer: "return=minimal"
  };
  if (!supabaseSecretKey.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${supabaseSecretKey}`;
  }
  await fetch(`${supabaseUrl}/rest/v1/waitlist?id=eq.${id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ email_status: status })
  });
}

function splitName(name) {
  const parts = name.trim().split(/\s+/);
  return {
    firstName: parts.shift() || name,
    lastName: parts.join(" ")
  };
}

function buildEmailHtml(content) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="color-scheme" content="light dark">
  <meta name="supported-color-schemes" content="light dark">
  <style>
    :root { color-scheme: light dark; supported-color-schemes: light dark; }
    body, .email-bg { margin:0 !important; background:#f5f4f0 !important; color:#171717 !important; font-family:Arial,sans-serif !important; }
    .shell { max-width:600px; margin:0 auto; padding:48px 24px; }
    .brand { color:#8a7340; font-family:Georgia,serif; font-size:30px; margin-bottom:32px; }
    h1 { color:#171717; font-family:Georgia,serif; font-size:36px; line-height:1.15; margin:0 0 18px; }
    p { color:#4f4a43; font-size:17px; line-height:1.65; margin:0 0 22px; }
    .supporting { color:#655f57; font-size:14px; }
    .code, .offer { border:1px solid #c9b482; background:#ebe6da; color:#765e25; }
    .code { margin:0 0 28px; padding:18px 22px; font-size:38px; font-weight:700; letter-spacing:10px; text-align:center; }
    .offer { padding:20px; margin:28px 0; }
    .offer strong { color:#765e25; }
    .offer p { color:#4f4a43; font-size:15px; margin:8px 0 0; }
    .button { display:inline-block; background:#b99a55; color:#0a0a0c !important; text-decoration:none; font-weight:700; padding:14px 22px; border-radius:999px; }
    .footnote { color:#777168; font-size:12px; line-height:1.5; margin-top:36px; }
    .position { color:#655f57; font-size:15px; }
    .position strong { color:#8a7340; }
    @media (prefers-color-scheme: dark) {
      body, .email-bg { background:#0a0a0c !important; color:#f4efe2 !important; }
      .brand { color:#d4b66a !important; }
      h1 { color:#f4efe2 !important; }
      p { color:#c8c2b7 !important; }
      .supporting { color:#a8a297 !important; }
      .code, .offer { background:#141310 !important; border-color:#6f5d35 !important; color:#d4b66a !important; }
      .offer strong { color:#d4b66a !important; }
      .offer p { color:#c8c2b7 !important; }
      .footnote { color:#8f897f !important; }
      .position { color:#a8a297 !important; }
      .position strong { color:#d4b66a !important; }
    }
  </style>
</head>
<body class="email-bg" bgcolor="#f5f4f0">
  <div class="shell">${content}</div>
</body>
</html>`;
}

async function addResendContact(entry) {
  const { firstName, lastName } = splitName(entry.name);
  const payload = {
    email: entry.email,
    unsubscribed: false,
    properties: {
      first_name: firstName,
      last_name: lastName
    }
  };
  if (resendSegmentId) payload.segments = [{ id: resendSegmentId }];

  const response = await fetch("https://api.resend.com/contacts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "surplus-website/1.0"
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok && response.status !== 409) {
    throw new Error(`Resend audience sync failed (${response.status})`);
  }
}

async function sendWaitlistEmail(entry, position) {
  const safeName = entry.name.replace(/[<>&"']/g, "");
  const positionLine = position
    ? `<p class="position">Your waitlist number is <strong>#${position}</strong>.</p>`
    : "";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "surplus-website/1.0"
    },
    body: JSON.stringify({
      from: waitlistFromEmail,
      to: [entry.email],
      subject: "You're on the Surplus waitlist",
      html: buildEmailHtml(`
        <div class="brand">Surplus</div>
        <h1>You're in, ${safeName}.</h1>
        ${positionLine}
        <p>You will be among the first to hear when Surplus opens. Expect practical updates on building income, controlling your money, using AI well, and turning consistent work into more options.</p>
        <div class="offer">
          <strong>Surplus Founding Beta</strong>
          <p>Surplus is preparing 10 invitation-based Founding Beta memberships at $30/month. Joining the waitlist does not reserve or guarantee a paid spot. Invitations will be sent separately.</p>
        </div>
        <a href="${siteUrl}" class="button">Visit Live in Surplus</a>
        <p class="footnote">You received this because you joined the Surplus waitlist at ${siteUrl}.</p>
      `)
    })
  });
  if (!response.ok) {
    throw new Error(`Resend confirmation failed (${response.status})`);
  }
}

async function runWaitlistEmailTasks(entry, position, recordId) {
  if (!resendApiKey) return;

  const [contactResult, emailResult] = await Promise.allSettled([
    addResendContact(entry),
    sendWaitlistEmail(entry, position)
  ]);

  if (contactResult.status === "rejected") {
    console.warn("Resend audience sync skipped:", contactResult.reason);
  }

  const emailStatus = emailResult.status === "fulfilled" ? "sent" : "failed";
  if (emailResult.status === "rejected") {
    console.error("Waitlist confirmation email failed:", emailResult.reason);
  }

  if (supabaseUrl && supabaseSecretKey) {
    await updateSupabaseEmailStatus(recordId, emailStatus).catch((error) => {
      console.error("Unable to update waitlist email status:", error);
    });
  }
}

function subscriptionStatusAllowsAccess(status) {
  return ["active", "trialing"].includes(status);
}

function paidPeriodStillOpen(member, now = new Date()) {
  if (!member?.current_period_end) return false;
  const end = new Date(member.current_period_end).getTime();
  return Number.isFinite(end) && end > now.getTime();
}

function subscriptionIsSetToCancel(subscription) {
  if (!subscription || subscription.status === "canceled") return false;
  if (subscription.cancel_at_period_end) return true;
  const cancelAt = Number(subscription.cancel_at);
  return Number.isFinite(cancelAt) && cancelAt > 0;
}

function subscriptionPeriodEndIso(subscription) {
  const timestamp = subscription?.items?.data?.[0]?.current_period_end ?? subscription?.current_period_end;
  return stripeTimestampToIso(timestamp);
}

// A string keeps the historical status check. A member record also honors a
// cancellation that still has paid time left.
function membershipAllowsAccess(statusOrMember, now = new Date()) {
  if (statusOrMember && typeof statusOrMember === "object") {
    const status = statusOrMember.subscription_status;
    if (subscriptionStatusAllowsAccess(status)) {
      if (statusOrMember.cancel_at_period_end && statusOrMember.current_period_end && !paidPeriodStillOpen(statusOrMember, now)) {
        return false;
      }
      return true;
    }
    return status === "canceled" && paidPeriodStillOpen(statusOrMember, now);
  }
  return subscriptionStatusAllowsAccess(statusOrMember);
}

function memberProfileShouldBeErased(member, now = new Date()) {
  if (!member || typeof member !== "object") return false;
  if (isAdminMember(member)) return false;
  if (subscriptionStatusAllowsAccess(member.subscription_status)) return false;
  if (member.subscription_status !== "canceled") return false;
  return !paidPeriodStillOpen(member, now);
}

function memberProfileDeletionPlan(memberId) {
  return [
    { table: "member_auth_tokens", filters: { member_id: `eq.${memberId}` } },
    { table: "member_sessions", filters: { member_id: `eq.${memberId}` } },
    { table: "discord_role_revocations", filters: { member_id: `eq.${memberId}` } },
    { table: "discord_sync_leases", filters: { member_id: `eq.${memberId}` } },
    { table: "referral_events", filters: { referrer_member_id: `eq.${memberId}` } },
    { table: "referral_events", filters: { referred_member_id: `eq.${memberId}` } },
    { table: "analytics_events", filters: { member_id: `eq.${memberId}` } },
    { table: "course_video_completions", filters: { member_id: `eq.${memberId}` } },
    { table: "member_money_snapshots", filters: { member_id: `eq.${memberId}` } },
    { table: "member_checkins", filters: { member_id: `eq.${memberId}` } },
    { table: "member_plan_settings", filters: { member_id: `eq.${memberId}` } },
    { table: "members", filters: { id: `eq.${memberId}` } }
  ];
}

function calculateFoundingBetaCapacity(spots = []) {
  const consumed = Math.min(
    foundingBetaSpotLimit,
    spots.filter((spot) => Boolean(spot?.paid_at)).length
  );
  return {
    total: foundingBetaSpotLimit,
    consumed,
    remaining: foundingBetaSpotLimit - consumed
  };
}

function isAdminMember(member) {
  return Boolean(member && adminEmails.has(normalizeEmail(member.email)));
}

// Paid access is the same Stripe status the rest of the site already trusts.
// checkout.session.completed writes that status before it emails a new member.
function memberCanSignIn(member) {
  return Boolean(member && (membershipAllowsAccess(member) || isAdminMember(member)));
}

function notAMemberResponse() {
  return {
    ok: false,
    code: "not_a_member",
    error: "This email doesn't have an active membership. Use the email you paid with."
  };
}

function discordConfigured() {
  return Boolean(
    discordClientId &&
    discordClientSecret &&
    discordBotToken &&
    discordGuildId &&
    discordMemberRoleId
  );
}

async function discordRequest(endpoint, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), discordRequestTimeoutMs);
  try {
    const response = await fetch(`https://discord.com/api/v10${endpoint}`, {
      method: options.method || "GET",
      headers: {
        Authorization: options.authorization || `Bot ${discordBotToken}`,
        ...(options.body ? { "Content-Type": "application/json" } : {})
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    const rawBody = response.status === 204 ? "" : await response.text();
    let result = null;
    if (rawBody) {
      try {
        result = JSON.parse(rawBody);
      } catch {
        result = null;
      }
    }
    if (!response.ok) {
      const error = new Error(`Discord API request failed (${response.status})`);
      error.name = "DiscordApiError";
      error.status = response.status;
      error.discordCode = result?.code ?? null;
      throw error;
    }
    return result;
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeoutError = new Error("Discord API request timed out");
      timeoutError.name = "DiscordApiTimeoutError";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function discordSyncBusyError() {
  const error = new Error("Discord access is already being updated. Please retry in a moment.");
  error.name = "DiscordSyncLeaseBusyError";
  error.code = "discord_sync_busy";
  return error;
}

async function discordLeaseRpc(functionName, payload) {
  try {
    return await supabaseRpc(functionName, payload, { timeoutMs: discordLeaseRpcTimeoutMs });
  } catch (error) {
    const busyError = discordSyncBusyError();
    busyError.cause = error;
    throw busyError;
  }
}

function applyDiscordLeaseTiming(leaseContext, result, rpcStartedAt, rpcReturnedAt) {
  const serverNow = Date.parse(result?.server_now || "");
  const leaseExpiresAt = Date.parse(result?.lease_expires_at || "");
  if (
    result?.ok !== true ||
    !Number.isFinite(serverNow) ||
    !Number.isFinite(leaseExpiresAt) ||
    leaseExpiresAt <= serverNow
  ) {
    throw discordSyncBusyError();
  }

  const roundTripMs = Math.max(0, rpcReturnedAt - rpcStartedAt);
  const remainingAtServerMs = leaseExpiresAt - serverNow;
  // Treat the full RPC round trip as response age so delayed success fails closed.
  const conservativeRemainingMs = Math.max(
    0,
    remainingAtServerMs - roundTripMs - discordLeaseDeadlineSafetyMs
  );
  leaseContext.deadlineMonotonic = rpcReturnedAt + conservativeRemainingMs;
  if (conservativeRemainingMs <= 0) throw discordSyncBusyError();
  return leaseContext;
}

async function refreshDiscordSyncLease(leaseContext, functionName) {
  const rpcStartedAt = performance.now();
  const result = await discordLeaseRpc(functionName, {
    p_member_id: leaseContext.memberId,
    p_lease_token: leaseContext.leaseToken,
    p_lease_seconds: discordSyncLeaseSeconds
  });
  const rpcReturnedAt = performance.now();
  return applyDiscordLeaseTiming(leaseContext, result, rpcStartedAt, rpcReturnedAt);
}

async function acquireDiscordSyncLease(leaseContext) {
  return refreshDiscordSyncLease(leaseContext, "acquire_discord_sync_lease");
}

async function renewDiscordSyncLease(leaseContext) {
  return refreshDiscordSyncLease(leaseContext, "renew_discord_sync_lease");
}

async function releaseDiscordSyncLease(leaseContext) {
  return discordLeaseRpc("release_discord_sync_lease", {
    p_member_id: leaseContext.memberId,
    p_lease_token: leaseContext.leaseToken
  });
}

async function withDiscordSyncLease(memberId, operation) {
  const leaseContext = {
    memberId,
    leaseToken: crypto.randomUUID(),
    deadlineMonotonic: 0
  };
  await acquireDiscordSyncLease(leaseContext);
  try {
    return await operation(leaseContext);
  } finally {
    await releaseDiscordSyncLease(leaseContext).catch((error) => {
      console.warn("Discord sync lease release failed", {
        memberId,
        message: error?.message || "Lease release failed"
      });
    });
  }
}

async function ensureDiscordLeaseForMutation(leaseContext) {
  if (leaseContext.deadlineMonotonic - performance.now() < discordMutationMinimumLeaseMs) {
    await renewDiscordSyncLease(leaseContext);
  }
  if (leaseContext.deadlineMonotonic - performance.now() < discordMutationMinimumLeaseMs) {
    throw discordSyncBusyError();
  }
}

async function setDiscordRole(leaseContext, discordUserId, roleId, enabled) {
  if (!discordUserId || !roleId) return { skipped: true };
  await ensureDiscordLeaseForMutation(leaseContext);
  try {
    await discordRequest(
      `/guilds/${discordGuildId}/members/${discordUserId}/roles/${roleId}`,
      { method: enabled ? "PUT" : "DELETE" }
    );
    return { ok: true };
  } catch (error) {
    if (!enabled && error.status === 404 && error.discordCode === 10007) {
      return { ok: true, alreadyAbsent: true };
    }
    throw error;
  }
}

async function revokeDiscordRoles(member, leaseContext) {
  if (!member?.discord_user_id) return { skipped: true };
  if (!discordConfigured()) throw new Error("Discord role sync is not configured");
  await setDiscordRole(leaseContext, member.discord_user_id, discordMemberRoleId, false);
  if (discordFoundingRoleId) {
    await setDiscordRole(leaseContext, member.discord_user_id, discordFoundingRoleId, false);
  }
  return { ok: true };
}

function logDiscordRoleFailure(operation, member, error, discordUserId = error?.discordUserId || member?.discord_user_id) {
  console.error("Discord role sync failed", {
    operation,
    memberId: member?.id || null,
    discordUserId: discordUserId || null,
    status: error?.status || null,
    code: error?.discordCode || null,
    message: error?.message || "Discord role sync failed"
  });
}

async function findPendingDiscordRoleRevocations(memberId) {
  return supabaseSelect("discord_role_revocations", {
    select: "member_id,discord_user_id,obligation_token,created_at,last_failed_at",
    member_id: `eq.${memberId}`,
    order: "created_at.asc"
  });
}

async function queueDiscordRoleRevocation(memberId, discordUserId) {
  if (!memberId || !discordUserId) return null;
  return supabaseUpsert("discord_role_revocations", {
    member_id: memberId,
    discord_user_id: discordUserId,
    obligation_token: crypto.randomUUID()
  }, "member_id,discord_user_id");
}

async function completeDiscordRoleRevocation(pending) {
  await supabaseDelete("discord_role_revocations", {
    member_id: `eq.${pending.member_id}`,
    discord_user_id: `eq.${pending.discord_user_id}`,
    obligation_token: `eq.${pending.obligation_token}`
  });
}

async function processPendingDiscordRoleRevocation(pending, leaseContext) {
  try {
    await revokeDiscordRoles({
      id: pending.member_id,
      discord_user_id: pending.discord_user_id
    }, leaseContext);
    await completeDiscordRoleRevocation(pending);
  } catch (error) {
    await supabasePatch("discord_role_revocations", {
      member_id: `eq.${pending.member_id}`,
      discord_user_id: `eq.${pending.discord_user_id}`,
      obligation_token: `eq.${pending.obligation_token}`
    }, {
      last_failed_at: new Date().toISOString()
    }).catch(() => {});
    throw error;
  }
}

async function syncDiscordRolesWithLease(memberId, leaseContext) {
  if (!memberId) return { skipped: true };
  if (!discordConfigured()) throw new Error("Discord role sync is not configured");

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const member = await findMemberById(memberId);
    if (!member) throw new Error("Member could not be found during Discord role sync");

    const discordUserId = member.discord_user_id;
    const syncVersion = Number(member.subscription_sync_version || 0);
    const pendingRevocations = await findPendingDiscordRoleRevocations(memberId);

    for (const pending of pendingRevocations) {
      if (pending.discord_user_id !== discordUserId) {
        await processPendingDiscordRoleRevocation(pending, leaseContext);
      }
    }

    if (!discordUserId) {
      const remainingRevocations = await findPendingDiscordRoleRevocations(memberId);
      if (remainingRevocations.length === 0) return { skipped: true };
      continue;
    }

    const hasAccess = membershipAllowsAccess(member);
    // Persist a conservative cleanup path before any operation can grant access.
    // A later successful verification resolves this exact token generation.
    if (hasAccess) await ensureDiscordLeaseForMutation(leaseContext);
    const grantGuard = hasAccess
      ? await queueDiscordRoleRevocation(memberId, discordUserId)
      : null;
    let roleActionError = null;
    try {
      await setDiscordRole(leaseContext, discordUserId, discordMemberRoleId, hasAccess);
      if (discordFoundingRoleId) {
        await setDiscordRole(
          leaseContext,
          discordUserId,
          discordFoundingRoleId,
          hasAccess && member.founding_member
        );
      }
    } catch (error) {
      roleActionError = error;
    }

    const currentMember = await findMemberById(memberId);
    if (!currentMember) throw new Error("Member could not be found during Discord role sync");
    const currentIdentityChanged = currentMember.discord_user_id !== discordUserId;
    const currentRevisionChanged = Number(currentMember.subscription_sync_version || 0) !== syncVersion;

    if (currentIdentityChanged && hasAccess) {
      // The pre-grant guard already records the acted-on identity. Requeue only
      // as defense in depth if a future non-guarded grant path reaches here.
      const pending = grantGuard || await queueDiscordRoleRevocation(memberId, discordUserId);
      await processPendingDiscordRoleRevocation(pending, leaseContext);
    }
    if (currentIdentityChanged || currentRevisionChanged) continue;
    if (roleActionError) throw roleActionError;

    const currentIdentityPending = grantGuard || pendingRevocations.find(
      (pending) => pending.discord_user_id === discordUserId
    );
    if (currentIdentityPending) {
      await completeDiscordRoleRevocation(currentIdentityPending);
    }

    await ensureDiscordLeaseForMutation(leaseContext);
    const finalized = await supabaseRpc("finalize_discord_role_sync", {
      p_member_id: member.id,
      p_expected_subscription_sync_version: syncVersion,
      p_expected_discord_user_id: discordUserId,
      p_expected_lease_token: leaseContext.leaseToken
    });
    if (finalized === true) return { ok: true, member: currentMember };
  }

  throw new Error("Discord entitlement changed during role sync");
}

async function syncDiscordRoles(memberId, leaseContext = null) {
  if (leaseContext) return syncDiscordRolesWithLease(memberId, leaseContext);
  return withDiscordSyncLease(memberId, (ownedLeaseContext) => (
    syncDiscordRolesWithLease(memberId, ownedLeaseContext)
  ));
}

class FoundingBetaCheckoutError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = "FoundingBetaCheckoutError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function hashFoundingInvitationToken(token) {
  return crypto.createHash("sha256").update(String(token || ""), "utf8").digest("hex");
}

function foundingBetaMetadata(object) {
  const metadata = object?.metadata || {};
  const spotNumber = Number(metadata.founding_beta_spot_number);
  const checkoutAttemptId = normalizeText(metadata.founding_beta_checkout_attempt_id, 80);
  return {
    spotNumber: Number.isInteger(spotNumber) && spotNumber >= 1 && spotNumber <= 10 ? spotNumber : null,
    checkoutAttemptId: /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(checkoutAttemptId) ? checkoutAttemptId : null
  };
}

function validateFoundingPriceConfiguration(price) {
  if (!price || price.id !== stripeFoundingPriceId) return false;
  return price.active === true &&
    price.type === "recurring" &&
    price.currency === foundingBetaExpectedCurrency &&
    price.unit_amount === foundingBetaExpectedAmount &&
    price.recurring?.interval === "month" &&
    Number(price.recurring?.interval_count || 1) === 1;
}

async function ensureFoundingPriceConfiguration(stripeClient = stripe) {
  if (!stripeClient || !stripeFoundingPriceId) {
    throw new FoundingBetaCheckoutError(503, "checkout_not_configured", "Founding Beta checkout is not configured.");
  }
  if (!foundingPriceValidationPromise) {
    foundingPriceValidationPromise = stripeClient.prices.retrieve(stripeFoundingPriceId)
      .then((price) => {
        if (!validateFoundingPriceConfiguration(price)) {
          throw new Error("Founding Beta price must be an active USD $30 monthly recurring price");
        }
        return price;
      })
      .catch((error) => {
        foundingPriceValidationPromise = null;
        throw error;
      });
  }
  return foundingPriceValidationPromise;
}

function foundingReservationError(status) {
  if (status === "busy") {
    return new FoundingBetaCheckoutError(409, "checkout_busy", "Checkout is already being prepared. Please try again shortly.");
  }
  if (status === "expired") {
    return new FoundingBetaCheckoutError(410, "invitation_expired", "This Founding Beta invitation has expired.");
  }
  if (status === "revoked") {
    return new FoundingBetaCheckoutError(403, "invitation_revoked", "This Founding Beta invitation is no longer active.");
  }
  if (status === "email_mismatch") {
    return new FoundingBetaCheckoutError(403, "invitation_email_mismatch", "Use the email address that received this invitation.");
  }
  if (status === "consumed") {
    return new FoundingBetaCheckoutError(409, "invitation_consumed", "This Founding Beta membership has already been claimed.");
  }
  if (status === "exhausted") {
    return new FoundingBetaCheckoutError(409, "founding_beta_full", "All Founding Beta memberships have been claimed.");
  }
  return new FoundingBetaCheckoutError(403, "invalid_invitation", "A valid Founding Beta invitation is required.");
}

function foundingCheckoutSessionParams(email, spotNumber, checkoutAttemptId) {
  const metadata = {
    founding_beta_spot_number: String(spotNumber),
    founding_beta_checkout_attempt_id: checkoutAttemptId
  };
  return {
    mode: "subscription",
    customer_email: email,
    client_reference_id: `founding-beta-${spotNumber}`,
    line_items: [{ price: stripeFoundingPriceId, quantity: 1 }],
    success_url: `${siteUrl}/checkout-success.html?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/surplus.html#pricing`,
    billing_address_collection: "auto",
    metadata,
    subscription_data: { metadata }
  };
}

async function createFoundingBetaCheckout(body, dependencies = {}) {
  const stripeClient = dependencies.stripeClient || stripe;
  const rpc = dependencies.rpc || supabaseRpc;
  const validatePrice = dependencies.validatePrice || (() => ensureFoundingPriceConfiguration(stripeClient));
  const email = normalizeEmail(body.email);
  const invitationToken = String(body.invitationToken || "").trim();
  if (!isValidEmail(email)) {
    throw new FoundingBetaCheckoutError(400, "invalid_email", "Please enter a valid email address.");
  }
  if (invitationToken.length < 16 || invitationToken.length > 512) {
    throw foundingReservationError("invalid");
  }

  await validatePrice();
  const reservationToken = crypto.randomUUID();
  const reservation = await rpc("reserve_founding_beta_checkout", {
    p_invited_email: email,
    p_invitation_token_hash: hashFoundingInvitationToken(invitationToken),
    p_reservation_token: reservationToken,
    p_reservation_seconds: foundingBetaReservationSeconds
  });
  if (!reservation?.ok) throw foundingReservationError(reservation?.status);

  const spotNumber = Number(reservation.spot_number);
  let checkoutAttemptId = reservation.checkout_attempt_id;
  let sessionId = reservation.stripe_checkout_session_id || null;
  try {
    if (sessionId) {
      const currentSession = await stripeClient.checkout.sessions.retrieve(sessionId);
      if (currentSession.status === "open" && currentSession.url) {
        return { url: currentSession.url, reused: true };
      }
      if (currentSession.status === "complete") {
        throw new FoundingBetaCheckoutError(409, "checkout_completed", "This invitation already has a completed checkout awaiting payment confirmation.");
      }
      if (currentSession.status !== "expired") {
        throw new FoundingBetaCheckoutError(409, "checkout_unavailable", "This checkout is still being reconciled. Please try again shortly.");
      }
      const rotated = await rpc("rotate_founding_beta_checkout_attempt", {
        p_spot_number: spotNumber,
        p_reservation_token: reservationToken,
        p_expected_stripe_checkout_session_id: sessionId
      });
      if (!rotated?.ok || !rotated.checkout_attempt_id) {
        throw new FoundingBetaCheckoutError(409, "checkout_busy", "Checkout changed while it was being prepared. Please try again.");
      }
      checkoutAttemptId = rotated.checkout_attempt_id;
      sessionId = null;
    }

    const params = foundingCheckoutSessionParams(email, spotNumber, checkoutAttemptId);
    const idempotencyKey = `surplus-founding-beta-v1-${spotNumber}-${checkoutAttemptId}`;
    const session = await stripeClient.checkout.sessions.create(params, { idempotencyKey });
    const attached = await rpc("attach_founding_beta_checkout", {
      p_spot_number: spotNumber,
      p_reservation_token: reservationToken,
      p_checkout_attempt_id: checkoutAttemptId,
      p_stripe_checkout_session_id: session.id,
      p_checkout_session_expires_at: stripeTimestampToIso(session.expires_at)
    });
    if (attached !== true) {
      throw new FoundingBetaCheckoutError(409, "checkout_retry", "Checkout was created but is still being reconciled. Please try again to continue safely.");
    }
    return { url: session.url, reused: false };
  } finally {
    await rpc("release_founding_beta_checkout_reservation", {
      p_spot_number: spotNumber,
      p_reservation_token: reservationToken
    }).catch(() => {});
  }
}

async function findMemberByEmail(email) {
  const rows = await supabaseSelect("members", {
    select: "*",
    email: `eq.${email}`,
    limit: "1"
  });
  return rows[0] || null;
}

async function findMemberByCustomer(customerId) {
  if (!customerId) return null;
  const rows = await supabaseSelect("members", {
    select: "*",
    stripe_customer_id: `eq.${customerId}`,
    limit: "1"
  });
  return rows[0] || null;
}

async function findMemberById(memberId) {
  if (!memberId) return null;
  const rows = await supabaseSelect("members", {
    select: "*",
    id: `eq.${memberId}`,
    limit: "1"
  });
  return rows[0] || null;
}

async function findMemberBySubscription(subscriptionId) {
  if (!subscriptionId) return null;
  const rows = await supabaseSelect("members", {
    select: "*",
    stripe_subscription_id: `eq.${subscriptionId}`,
    limit: "1"
  });
  return rows[0] || null;
}

function stripeObjectId(value) {
  return typeof value === "string" ? value : value?.id || null;
}

function stripeTimestampToIso(timestamp) {
  return Number.isFinite(Number(timestamp))
    ? new Date(Number(timestamp) * 1000).toISOString()
    : null;
}

function invoiceSubscriptionId(invoice) {
  return stripeObjectId(invoice.subscription) ||
    stripeObjectId(invoice.parent?.subscription_details?.subscription);
}

function stripeInvoiceLinePriceId(line) {
  return stripeObjectId(line?.price) || line?.pricing?.price_details?.price || null;
}

async function findFoundingBetaSpot(spotNumber) {
  if (!Number.isInteger(Number(spotNumber))) return null;
  const rows = await supabaseSelect("founding_beta_spots", {
    select: "*",
    spot_number: `eq.${Number(spotNumber)}`,
    limit: "1"
  });
  return rows[0] || null;
}

function foundingInvoiceQualifies(invoice, subscription) {
  if (!invoice || !subscription) return false;
  const subscriptionPrice = subscription?.items?.data?.find(
    (item) => stripeObjectId(item?.price) === stripeFoundingPriceId
  )?.price;
  const hasExpectedInvoiceLine = Boolean(invoice?.lines?.data?.some(
    (line) => stripeInvoiceLinePriceId(line) === stripeFoundingPriceId
  ));
  return invoice.status === "paid" &&
    invoice.billing_reason === "subscription_create" &&
    invoice.currency === foundingBetaExpectedCurrency &&
    Number(invoice.amount_paid) >= foundingBetaExpectedAmount &&
    invoiceSubscriptionId(invoice) === subscription.id &&
    stripeObjectId(invoice.customer) === stripeObjectId(subscription.customer) &&
    stripeObjectId(subscription.latest_invoice) === invoice.id &&
    subscriptionPrice?.active === true &&
    subscriptionPrice?.currency === foundingBetaExpectedCurrency &&
    subscriptionPrice?.unit_amount === foundingBetaExpectedAmount &&
    subscriptionPrice?.recurring?.interval === "month" &&
    Number(subscriptionPrice?.recurring?.interval_count || 1) === 1 &&
    hasExpectedInvoiceLine;
}

async function verifyFoundingCheckoutSession(session, email) {
  const metadata = foundingBetaMetadata(session);
  if (!metadata.spotNumber && !metadata.checkoutAttemptId) return null;
  if (!metadata.spotNumber || !metadata.checkoutAttemptId) {
    throw new Error("Founding Beta checkout metadata is incomplete");
  }
  const spot = await findFoundingBetaSpot(metadata.spotNumber);
  if (!spot ||
      spot.checkout_attempt_id !== metadata.checkoutAttemptId ||
      spot.stripe_checkout_session_id !== session.id ||
      normalizeEmail(spot.invited_email) !== normalizeEmail(email)) {
    throw new Error("Founding Beta checkout could not be matched to its invitation");
  }
  return spot;
}

async function claimFoundingBetaPayment(invoice, subscription, member, dependencies = {}) {
  const rpc = dependencies.rpc || supabaseRpc;
  const findSpot = dependencies.findSpot || findFoundingBetaSpot;
  const findMember = dependencies.findMember || findMemberById;
  const metadata = foundingBetaMetadata(subscription);
  if (!metadata.spotNumber && !metadata.checkoutAttemptId) return { applicable: false, claimed: false };
  if (!metadata.spotNumber || !metadata.checkoutAttemptId || !member) {
    return { applicable: true, claimed: false, deferred: true };
  }
  if (!foundingInvoiceQualifies(invoice, subscription)) {
    return { applicable: true, claimed: false, deferred: false };
  }

  const spot = await findSpot(metadata.spotNumber);
  const customerId = stripeObjectId(subscription.customer);
  if (!spot ||
      spot.checkout_attempt_id !== metadata.checkoutAttemptId ||
      !spot.stripe_checkout_session_id ||
      normalizeEmail(spot.invited_email) !== normalizeEmail(member.email) ||
      member.stripe_customer_id !== customerId ||
      member.stripe_subscription_id !== subscription.id) {
    throw new Error("Founding Beta payment ownership could not be verified");
  }

  const paidAt = stripeTimestampToIso(invoice.status_transitions?.paid_at) || new Date().toISOString();
  const claimed = await rpc("claim_founding_beta_spot", {
    p_spot_number: metadata.spotNumber,
    p_checkout_attempt_id: metadata.checkoutAttemptId,
    p_stripe_checkout_session_id: spot.stripe_checkout_session_id,
    p_member_id: member.id,
    p_stripe_customer_id: customerId,
    p_stripe_subscription_id: subscription.id,
    p_stripe_invoice_id: invoice.id,
    p_paid_at: paidAt
  });
  if (claimed !== true) throw new Error("Founding Beta payment claim was rejected");
  return { applicable: true, claimed: true, member: await findMember(member.id) };
}

async function reconcileFoundingCheckoutPayment(session, member, subscription) {
  const spot = await verifyFoundingCheckoutSession(session, member.email);
  if (!spot) return member;
  const latestInvoiceId = stripeObjectId(subscription.latest_invoice);
  if (!latestInvoiceId) return member;
  const invoice = await stripe.invoices.retrieve(latestInvoiceId, { expand: ["lines.data.price"] });
  const result = await claimFoundingBetaPayment(invoice, subscription, member);
  return result.member || member;
}

function subscriptionBillingFields(subscription) {
  const item = subscription?.items?.data?.[0];
  const unitAmount = item?.price?.unit_amount;
  const quantity = Number(item?.quantity || 1);
  const interval = item?.price?.recurring?.interval;
  if (!Number.isInteger(unitAmount) || !Number.isFinite(quantity) || quantity < 1 || !interval) {
    return {};
  }
  return {
    recurring_amount: unitAmount * quantity,
    recurring_interval: interval
  };
}

function configuredMembershipPriceIds() {
  return new Set([stripeFoundingPriceId, stripeRegularPriceId].filter(Boolean));
}

function isSurplusMembershipSubscription(subscription) {
  const priceIds = configuredMembershipPriceIds();
  if (!priceIds.size) {
    throw new Error("Stripe membership price IDs are not configured");
  }
  return Boolean(subscription?.items?.data?.some((item) => priceIds.has(stripeObjectId(item?.price))));
}

// Surplus has one membership entitlement: valid access wins, then the newest Stripe-created subscription.
function compareSubscriptionOwnership(first, second) {
  const firstAccess = membershipAllowsAccess(first.status) ? 1 : 0;
  const secondAccess = membershipAllowsAccess(second.status) ? 1 : 0;
  if (firstAccess !== secondAccess) return secondAccess - firstAccess;
  const createdDifference = Number(second.created || 0) - Number(first.created || 0);
  if (createdDifference) return createdDifference;
  return String(second.id || "").localeCompare(String(first.id || ""));
}

function isStripeResourceMissing(error) {
  return error?.code === "resource_missing"
    || error?.raw?.code === "resource_missing"
    || error?.raw?.error?.code === "resource_missing";
}

async function resolveSubscriptionOwnership(member, candidateSubscription, dependencies = {}) {
  const stripeClient = dependencies.stripeClient || stripe;
  if (!candidateSubscription?.id) {
    return { accepted: false, subscription: null };
  }
  const freshCandidate = await stripeClient.subscriptions.retrieve(candidateSubscription.id);
  if (!isSurplusMembershipSubscription(freshCandidate)) {
    return { accepted: false, subscription: null };
  }
  const candidateCustomerId = stripeObjectId(freshCandidate.customer);
  if (!candidateCustomerId) throw new Error("Stripe subscription customer could not be verified");

  const subscriptions = new Map([[freshCandidate.id, freshCandidate]]);
  const customerIds = new Map([[candidateCustomerId, false]]);
  if (member?.stripe_subscription_id && member.stripe_subscription_id !== freshCandidate.id) {
    let currentSubscription = null;
    try {
      currentSubscription = await stripeClient.subscriptions.retrieve(member.stripe_subscription_id);
    } catch (error) {
      if (!isStripeResourceMissing(error)) throw error;
    }
    if (currentSubscription) {
      const currentCustomerId = stripeObjectId(currentSubscription.customer);
      if (!currentCustomerId || (member.stripe_customer_id && currentCustomerId !== member.stripe_customer_id)) {
        throw new Error("Stored Stripe subscription ownership could not be verified");
      }
      subscriptions.set(currentSubscription.id, currentSubscription);
      customerIds.set(currentCustomerId, currentCustomerId !== candidateCustomerId);
    }
  } else if (member?.stripe_customer_id) {
    customerIds.set(member.stripe_customer_id, member.stripe_customer_id !== candidateCustomerId);
  }

  const subscriptionLists = await Promise.all([...customerIds].map(async ([customerId, allowMissing]) => {
    try {
      return await stripeClient.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
    } catch (error) {
      if (allowMissing && isStripeResourceMissing(error)) return { data: [] };
      throw error;
    }
  }));
  subscriptionLists.forEach((list) => {
    (list?.data || []).forEach((subscription) => subscriptions.set(subscription.id, subscription));
  });

  const eligible = [...subscriptions.values()]
    .filter((subscription) => customerIds.has(stripeObjectId(subscription.customer)))
    .filter(isSurplusMembershipSubscription)
    .sort(compareSubscriptionOwnership);
  const selected = eligible[0] || null;
  return {
    accepted: selected?.id === freshCandidate.id,
    subscription: selected
  };
}

function resolveCheckoutMember(emailMember, customerMember, subscriptionMember, sessionEmail) {
  if (customerMember && subscriptionMember && customerMember.id !== subscriptionMember.id) {
    throw new Error("Stripe checkout identifiers are already linked to another member");
  }
  const linkedMember = subscriptionMember || customerMember;
  if (linkedMember && emailMember && linkedMember.id !== emailMember.id) {
    throw new Error("Stripe checkout identifiers are already linked to another member");
  }
  if (linkedMember && normalizeEmail(linkedMember.email) !== sessionEmail) {
    throw new Error("Stripe checkout cannot replace another member's billing identity");
  }
  return linkedMember || emailMember;
}

function memberStripeIdentityFilters(member) {
  return {
    id: `eq.${member.id}`,
    stripe_customer_id: member.stripe_customer_id
      ? `eq.${member.stripe_customer_id}`
      : "is.null",
    stripe_subscription_id: member.stripe_subscription_id
      ? `eq.${member.stripe_subscription_id}`
      : "is.null",
    subscription_sync_version: `eq.${Number(member.subscription_sync_version || 0)}`
  };
}

function subscriptionMemberPayload(subscription, member, extra = {}) {
  const customerId = stripeObjectId(subscription.customer);
  return {
    stripe_customer_id: customerId,
    stripe_subscription_id: subscription.id,
    subscription_status: subscription.status,
    ...subscriptionBillingFields(subscription),
    cancel_at_period_end: subscriptionIsSetToCancel(subscription),
    current_period_end: subscriptionPeriodEndIso(subscription),
    discord_role_synced_at: member?.discord_user_id ? null : member?.discord_role_synced_at || null,
    ...extra,
    updated_at: new Date().toISOString()
  };
}

async function applyVerifiedSubscription(member, candidateSubscription, extra = {}) {
  let currentMember = member;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ownership = await resolveSubscriptionOwnership(currentMember, candidateSubscription);
    if (!ownership.accepted) return { accepted: false, member: currentMember };
    const currentSyncVersion = Number(currentMember.subscription_sync_version || 0);
    const payload = {
      ...subscriptionMemberPayload(ownership.subscription, currentMember, extra),
      subscription_sync_version: currentSyncVersion + 1
    };
    const updated = await supabasePatch("members", memberStripeIdentityFilters(currentMember), payload);
    if (updated) return { accepted: true, member: updated };
    currentMember = await findMemberByEmail(currentMember.email);
    if (!currentMember) throw new Error("Member changed during Stripe ownership update");
  }
  throw new Error("Stripe membership ownership changed during processing");
}

async function findStripeInvoice(stripeInvoiceId) {
  if (!stripeInvoiceId) return null;
  const rows = await supabaseSelect("stripe_invoices", {
    select: "*",
    stripe_invoice_id: `eq.${stripeInvoiceId}`,
    limit: "1"
  });
  return rows[0] || null;
}

async function resolveInvoiceMember(invoice) {
  const customerId = stripeObjectId(invoice.customer);
  const subscriptionId = invoiceSubscriptionId(invoice);
  return (await findMemberByCustomer(customerId)) || await findMemberBySubscription(subscriptionId);
}

async function persistStripeInvoice(invoice, event, eventType, member) {
  const stripeInvoiceId = invoice.id;
  if (!stripeInvoiceId) return null;

  const existing = await findStripeInvoice(stripeInvoiceId);
  const eventAt = stripeTimestampToIso(event.created) || new Date().toISOString();
  const eventAtMs = new Date(eventAt).getTime();
  const existingEventAtMs = existing?.last_stripe_event_at
    ? new Date(existing.last_stripe_event_at).getTime()
    : Number.NEGATIVE_INFINITY;
  const isPaid = eventType === "invoice.paid" || invoice.status === "paid";

  // A paid invoice is terminal for this foundation. Do not let stale failure retries regress it.
  if (existing?.paid_at && !isPaid) return existing;
  if (existing && eventAtMs < existingEventAtMs && !isPaid) return existing;

  const subscriptionId = invoiceSubscriptionId(invoice) || existing?.stripe_subscription_id || null;
  const customerId = stripeObjectId(invoice.customer) || existing?.stripe_customer_id || null;
  const invoiceCreatedAt = stripeTimestampToIso(invoice.created) || existing?.invoice_created_at || null;
  const paidAt = isPaid
    ? stripeTimestampToIso(invoice.status_transitions?.paid_at) || eventAt || existing?.paid_at || null
    : existing?.paid_at || null;
  const payload = {
    stripe_invoice_id: stripeInvoiceId,
    member_id: member?.id || existing?.member_id || null,
    stripe_customer_id: customerId,
    stripe_subscription_id: subscriptionId,
    status: isPaid ? "paid" : invoice.status || existing?.status || "open",
    amount_due: Number.isInteger(invoice.amount_due) ? invoice.amount_due : existing?.amount_due || 0,
    amount_paid: Number.isInteger(invoice.amount_paid) ? invoice.amount_paid : existing?.amount_paid || 0,
    currency: invoice.currency || existing?.currency || null,
    billing_reason: invoice.billing_reason || existing?.billing_reason || null,
    invoice_created_at: invoiceCreatedAt,
    paid_at: paidAt,
    last_failed_at: eventType === "invoice.payment_failed" ? eventAt : existing?.last_failed_at || null,
    last_stripe_event_at: existingEventAtMs > eventAtMs ? existing.last_stripe_event_at : eventAt,
    updated_at: new Date().toISOString()
  };

  if (existing) {
    return supabasePatch("stripe_invoices", { stripe_invoice_id: `eq.${stripeInvoiceId}` }, payload);
  }
  try {
    return await supabaseInsert("stripe_invoices", payload);
  } catch (error) {
    // Concurrent Stripe retries can both observe a missing invoice before one insert wins.
    const racedInvoice = await findStripeInvoice(stripeInvoiceId);
    if (!racedInvoice) throw error;
    return persistStripeInvoice(invoice, event, eventType, member);
  }
}

async function recordSubscriptionLifecycle(event, eventType, member, subscriptionId) {
  if (!event?.id || !subscriptionId) return;
  await supabaseUpsert("subscription_lifecycle_events", {
    stripe_event_id: event.id,
    member_id: member?.id || null,
    stripe_subscription_id: subscriptionId,
    event_type: eventType,
    occurred_at: stripeTimestampToIso(event.created) || new Date().toISOString()
  }, "stripe_event_id");
}

async function findMemberByReferralCode(referralCode) {
  if (!referralCode) return null;
  const rows = await supabaseSelect("members", {
    select: "*",
    referral_code: `eq.${referralCode}`,
    limit: "1"
  });
  return rows[0] || null;
}

async function ensureReferralCode(member) {
  if (!member || member.referral_code) return member;
  const nameSlug = normalizeCode(member.name).replace(/_+/g, "-").slice(0, 18) || "builder";
  const referralCode = `${nameSlug}-${String(member.id).replace(/-/g, "").slice(0, 6)}`;
  const updated = await supabasePatch("members", { id: `eq.${member.id}` }, {
    referral_code: referralCode,
    updated_at: new Date().toISOString()
  });
  return updated || { ...member, referral_code: referralCode };
}

async function sendMemberAccessEmail(member, token, code) {
  if (!resendApiKey) throw new Error("Member email delivery is not configured");
  const url = `${siteUrl}/api/auth/verify?token=${encodeURIComponent(token)}`;
  const safeName = String(member.name || "Builder").replace(/[<>&"']/g, "");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
      "User-Agent": "surplus-website/1.0"
    },
    body: JSON.stringify({
      from: waitlistFromEmail,
      to: [member.email],
      subject: `${code} is your Surplus sign-in code`,
      html: buildEmailHtml(`
        <div class="brand">Surplus</div>
        <h1>Welcome back, ${safeName}.</h1>
        <p>Enter this one-time code on the Surplus sign-in screen. It expires in ${magicLinkMinutes} minutes and can only be used once.</p>
        <div class="code">${code}</div>
        <p class="supporting">Or use the secure button below to sign in immediately. If the button ever looks expired, use the code above instead.</p>
        <a href="${url}" class="button">Sign in to Surplus</a>
        <p class="footnote">If you did not request this link, you can safely ignore this email.</p>
      `)
    })
  });
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Member sign-in email failed (${response.status}): ${details}`);
  }
}

async function issueMagicLink(member) {
  const token = crypto.randomBytes(32).toString("hex");
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const codeHash = hashToken(`${member.id}:${code}`);
  const expiresAt = new Date(Date.now() + magicLinkMinutes * 60_000).toISOString();
  await supabaseDelete("member_auth_tokens", {
    member_id: `eq.${member.id}`,
    used_at: "is.null"
  });
  await Promise.all([
    supabaseInsert("member_auth_tokens", {
      id: crypto.randomUUID(),
      member_id: member.id,
      token_hash: hashToken(token),
      expires_at: expiresAt
    }, "return=minimal"),
    supabaseInsert("member_auth_tokens", {
      id: crypto.randomUUID(),
      member_id: member.id,
      token_hash: codeHash,
      expires_at: expiresAt
    }, "return=minimal")
  ]);
  await sendMemberAccessEmail(member, token, code);
}

async function createMemberSession(memberId) {
  const token = crypto.randomBytes(32).toString("hex");
  await supabaseInsert("member_sessions", {
    id: crypto.randomUUID(),
    member_id: memberId,
    token_hash: hashToken(token),
    expires_at: new Date(Date.now() + memberSessionDays * 86400_000).toISOString()
  }, "return=minimal");
  return token;
}

async function getAuthenticatedMember(req) {
  if (!supabaseUrl || !supabaseSecretKey) return null;
  const token = parseCookies(req)[sessionCookieName];
  if (!token) return null;
  const sessions = await supabaseSelect("member_sessions", {
    select: "id,member_id,expires_at",
    token_hash: `eq.${hashToken(token)}`,
    expires_at: `gt.${new Date().toISOString()}`,
    limit: "1"
  });
  const session = sessions[0];
  if (!session) return null;
  const members = await supabaseSelect("members", {
    select: "*",
    id: `eq.${session.member_id}`,
    limit: "1"
  });
  return members[0] || null;
}

async function handleCreateCheckout(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  if (!foundingBetaCheckoutEnabled) {
    return sendJson(res, 503, { error: "Founding Beta checkout is not open yet.", code: "founding_beta_disabled" });
  }
  if (isRateLimited(clientIp(req))) {
    return sendJson(res, 429, { error: "Too many attempts. Please try again shortly.", code: "rate_limited" });
  }
  if (!stripe || !stripeFoundingPriceId) {
    return sendJson(res, 503, { error: "Founding Beta checkout is not configured.", code: "checkout_not_configured" });
  }
  if (!supabaseUrl || !supabaseSecretKey) {
    return sendJson(res, 503, { error: "Member storage is not configured." });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJsonBodyError(res, error);
  }

  try {
    const checkout = await createFoundingBetaCheckout(body);
    sendJson(res, 200, { url: checkout.url });
  } catch (error) {
    if (error instanceof FoundingBetaCheckoutError) {
      return sendJson(res, error.statusCode, { error: error.message, code: error.code });
    }
    console.error("Founding Beta checkout creation failed:", error?.name || "Error");
    sendJson(res, 503, {
      error: "Checkout could not be started safely. Please try again.",
      code: "checkout_retry"
    });
  }
}

async function handleRequestLogin(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  if (isRateLimited(clientIp(req))) {
    return sendJson(res, 429, { error: "Too many attempts. Please try again shortly." });
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJsonBodyError(res, error);
  }
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) return sendJson(res, 400, { error: "Enter a valid email address." });

  try {
    const member = await findMemberByEmail(email);
    if (!memberCanSignIn(member)) {
      return sendJson(res, 403, notAMemberResponse());
    }
    await issueMagicLink(member);
    sendJson(res, 200, {
      ok: true,
      message: "A six-digit sign-in code is on the way. It expires in 20 minutes."
    });
  } catch (error) {
    console.error("Member login request failed:", error);
    sendJson(res, 500, { error: "We could not send the sign-in code. Please try again." });
  }
}

async function handleVerifyCode(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  if (isRateLimited(`verify:${clientIp(req)}`)) {
    return sendJson(res, 429, { error: "Too many attempts. Request a new code and try again shortly." });
  }
  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJsonBodyError(res, error);
  }
  const email = normalizeEmail(body.email);
  const code = String(body.code || "").replace(/\D/g, "").slice(0, 6);
  if (!isValidEmail(email) || code.length !== 6) {
    return sendJson(res, 400, { error: "Enter the six-digit code from your email." });
  }

  try {
    const member = await findMemberByEmail(email);
    if (!memberCanSignIn(member)) {
      return sendJson(res, 403, notAMemberResponse());
    }
    const submittedHash = hashToken(`${member.id}:${code}`);
    const rows = await supabaseSelect("member_auth_tokens", {
      select: "id,member_id,expires_at,used_at",
      member_id: `eq.${member.id}`,
      token_hash: `eq.${submittedHash}`,
      expires_at: `gt.${new Date().toISOString()}`,
      used_at: "is.null",
      limit: "1"
    });
    const authToken = rows[0];
    if (!authToken) throw new Error("Invalid or expired code");
    await supabasePatch("member_auth_tokens", { id: `eq.${authToken.id}` }, {
      used_at: new Date().toISOString()
    });
    const sessionToken = await createMemberSession(member.id);
    setSessionCookie(res, sessionToken);
    sendJson(res, 200, { ok: true });
  } catch (error) {
    console.warn("Member code verification failed:", error.message);
    sendJson(res, 401, { error: "That code is incorrect or has expired. Request a new code and try again." });
  }
}

async function handleVerifyLogin(req, res) {
  const url = new URL(req.url, siteUrl);
  const token = String(url.searchParams.get("token") || "");
  if (!token) {
    res.writeHead(302, { Location: "/surplus-member.html?login=invalid" });
    return res.end();
  }
  try {
    const rows = await supabaseSelect("member_auth_tokens", {
      select: "id,member_id,expires_at,used_at",
      token_hash: `eq.${hashToken(token)}`,
      expires_at: `gt.${new Date().toISOString()}`,
      used_at: "is.null",
      limit: "1"
    });
    const authToken = rows[0];
    if (!authToken) throw new Error("Invalid or expired token");
    const members = await supabaseSelect("members", {
      select: "*",
      id: `eq.${authToken.member_id}`,
      limit: "1"
    });
    const member = members[0];
    if (!memberCanSignIn(member)) {
      throw new Error("Membership is not active");
    }
    await supabasePatch("member_auth_tokens", { id: `eq.${authToken.id}` }, {
      used_at: new Date().toISOString()
    });
    const sessionToken = await createMemberSession(member.id);
    setSessionCookie(res, sessionToken);
    res.writeHead(302, { Location: "/surplus-member.html" });
    res.end();
  } catch (error) {
    console.warn("Member sign-in verification failed:", error.message);
    res.writeHead(302, { Location: "/surplus-member.html?login=invalid" });
    res.end();
  }
}

function devMemberFixtureAllowed(req) {
  if (process.env.DEV_MEMBER_FIXTURE !== "1") return false;
  if (process.env.NODE_ENV === "production") return false;
  if (process.env.SUPABASE_URL) return false;
  const host = String(req.headers.host || "").split(":")[0];
  return host === "127.0.0.1" || host === "localhost";
}

const devMemberFixture = {
  name: "Alex Rivera",
  email: "alex@localhost.test",
  subscription_status: "active",
  founding_member: true,
  current_period_end: null,
  onboarding: {
    completed: true,
    stage: "Stability",
    goal: "Build a one-month buffer and price side work.",
    paths: ["budget", "income"]
  },
  progress: {
    completedModules: ["1"],
    moduleProgress: {},
    lessonProgress: {
      "1": {
        completedLessonIds: ["1-1", "1-2", "1-3"],
        currentLessonId: "1-3",
        updatedAt: "2026-11-01T00:00:00.000Z"
      },
      "2": {
        completedLessonIds: ["2-1"],
        currentLessonId: "2-2",
        updatedAt: "2026-11-20T00:00:00.000Z"
      }
    },
    tools: {},
    accountability: {}
  },
  progress_version: 1,
  referral_code: "LOCALDEV",
  referral_count: 0,
  referral_credits: 0,
  discord_user_id: null,
  discord_username: null,
  discord_connected_at: null,
  discord_role_synced_at: null,
  moneySnapshots: [{"id":"fixture-snap-1","member_id":"dev-member-fixture","household_type":"just_me","money_split":null,"detail_level":"detailed","answers":{"householdType":"just_me","moneySplit":null,"income":[{"label":"Paycheck","who":"me","kind":"job","amount":2200,"frequency":"biweekly","changesALot":false},{"label":"Side jobs","who":"me","kind":"job","amount":600,"frequency":"monthly","changesALot":true}],"billsMonthly":2800,"bills":[],"debtTotal":null,"debtMinimumMonthly":null,"debts":[{"name":"Credit card","who":"me","type":"card","balance":4200,"minimum":150,"interestRate":24.99},{"name":"Truck loan","who":"me","type":"other","balance":9800,"minimum":310,"interestRate":0}],"setAsides":[{"label":"Truck repairs & insurance","monthly":120}],"cashSavings":{"me":0,"partner":0,"shared":0},"retirementMatch":{"me":{"offered":"not_sure","gettingFull":"not_sure"},"partner":null},"goal":"","sideHoursPerWeek":0,"goalShare":0.7},"plan":{"planVersion":1,"disclaimer":"This is an educational plan, not financial, tax, or credit advice.","detailLevel":"detailed","completeness":{"level":"detailed","ready":true,"nudges":["Add each bill when you can.","Say whether a job matches retirement savings."]},"householdType":"just_me","householdTypeLabel":"Just me","moneySplit":null,"moneySplitLabel":"","moneySplitAssumed":false,"follows":"household","notes":[],"inputs":{"householdType":"just_me","moneySplit":null,"income":[{"label":"Paycheck","who":"me","kind":"job","amount":2200,"frequency":"biweekly","changesALot":false},{"label":"Side jobs","who":"me","kind":"job","amount":600,"frequency":"monthly","changesALot":true}],"billsMonthly":2800,"bills":[],"debtTotal":null,"debtMinimumMonthly":null,"debts":[{"name":"Credit card","who":"me","type":"card","balance":4200,"minimum":150,"interestRate":24.99},{"name":"Truck loan","who":"me","type":"other","balance":9800,"minimum":310,"interestRate":0}],"setAsides":[{"label":"Truck repairs & insurance","monthly":120}],"cashSavings":{"me":0,"partner":0,"shared":0},"retirementMatch":{"me":{"offered":"not_sure","gettingFull":"not_sure"},"partner":null},"goal":"","sideHoursPerWeek":0,"goalShare":0.7},"household":{"slowMonthNumber":1904,"stage":{"number":2,"id":"starter-cushion","name":"Build a starter cushion","label":"2 · Build a starter cushion","detail":"Build a starter cushion of $1,400. That's $1,000, or half a month of must-pay bills, whichever is more.","reference":false},"moves":[{"id":"build-starter-cushion","title":"Build the starter cushion","detail":"Send the goal part of what's left each month to cash until the starter cushion reaches $1,400.","lessonId":"2-2","moduleId":"2","tool":"paycheck"},{"id":"payday-bills-first","title":"On payday, move bills and the cushion first","detail":"Give bills, debt payments, and the cushion their dollars before spending money is in hand.","lessonId":"1-1","moduleId":"1","tool":"paycheck"},{"id":"one-cushion-source","title":"Pick one way to add to the cushion this week","detail":"A skipped expense, something you can sell, or one extra shift. Name the dollar amount.","lessonId":"2-2","moduleId":"2","tool":"paycheck"}],"cushions":{"starter":1400,"full":16800,"fullMonths":6,"payChangesALot":true,"starterLabel":"$1,400. That's $1,000, or half a month of must-pay bills, whichever is more.","fullLabel":"$16,800. That's 6 months of must-pay bills."},"monthly":{"takeHome":5374,"plannedTakeHome":5284,"mustPay":2800,"debtMinimums":460,"setAsides":120,"sideIncome":0,"sideIncomeTaxSetAside":0,"slowMonthNumber":1904},"yearly":{"takeHome":64488,"plannedTakeHome":63408,"mustPay":33600,"debtMinimums":5520,"setAsides":1440,"sideIncome":0,"sideIncomeTaxSetAside":0,"slowMonthNumber":22848},"goalAmount":1332.8,"spendingAmount":571.2,"short":0,"extraToGoal":90,"debts":{"items":[{"name":"Credit card","who":"me","whoLabel":"Mine","type":"card","typeLabel":"Card","balance":4200,"minimum":150,"interestRate":24.99,"rateAssumed":false,"expensive":true,"rateNote":""},{"name":"Truck loan","who":"me","whoLabel":"Mine","type":"other","typeLabel":"Other","balance":9800,"minimum":310,"interestRate":0,"rateAssumed":false,"expensive":false,"rateNote":""}],"order":[{"name":"Credit card","who":"me","whoLabel":"Mine","balance":4200,"minimum":150,"interestRate":24.99},{"name":"Truck loan","who":"me","whoLabel":"Mine","balance":9800,"minimum":310,"interestRate":0}],"hitFirst":"Credit card","payoffMonths":8,"debtFreeMonth":"2027-01","debtFreeLabel":"January 2027","extraMonthly":1332.8,"warning":""},"streams":[{"id":"income-1","label":"Paycheck","who":"me","whoLabel":"You","kind":"job","kindLabel":"Job","frequency":"biweekly","frequencyLabel":"Every 2 weeks","amount":2200,"changesALot":false,"monthly":4774,"plannedMonthly":4774,"extraMonthly":0,"yearly":57288,"plannedYearly":57288,"note":"Every 2 weeks. About $4,774 a month."},{"id":"income-2","label":"Side jobs","who":"me","whoLabel":"You","kind":"job","kindLabel":"Job","frequency":"monthly","frequencyLabel":"Once a month","amount":600,"changesALot":true,"monthly":600,"plannedMonthly":510,"extraMonthly":90,"yearly":7200,"plannedYearly":6120,"note":"This pay changes a lot, so the plan uses about 85% of it. Anything above that goes to the goal."}],"note":"Pay that changes a lot is planned at about 85%. Anything above that goes to the current goal."},"people":{"me":{"label":"You","bringsIn":{"monthly":5374,"plannedMonthly":5284,"yearly":64488,"streams":[{"id":"income-1","label":"Paycheck","who":"me","whoLabel":"You","kind":"job","kindLabel":"Job","frequency":"biweekly","frequencyLabel":"Every 2 weeks","amount":2200,"changesALot":false,"monthly":4774,"plannedMonthly":4774,"extraMonthly":0,"yearly":57288,"plannedYearly":57288,"note":"Every 2 weeks. About $4,774 a month."},{"id":"income-2","label":"Side jobs","who":"me","whoLabel":"You","kind":"job","kindLabel":"Job","frequency":"monthly","frequencyLabel":"Once a month","amount":600,"changesALot":true,"monthly":600,"plannedMonthly":510,"extraMonthly":90,"yearly":7200,"plannedYearly":6120,"note":"This pay changes a lot, so the plan uses about 85% of it. Anything above that goes to the goal."}]},"owes":{"debts":[{"name":"Credit card","who":"me","whoLabel":"Mine","type":"card","typeLabel":"Card","balance":4200,"minimum":150,"interestRate":24.99,"rateAssumed":false,"expensive":true,"rateNote":""},{"name":"Truck loan","who":"me","whoLabel":"Mine","type":"other","typeLabel":"Other","balance":9800,"minimum":310,"interestRate":0,"rateAssumed":false,"expensive":false,"rateNote":""}],"balance":14000,"monthlyMinimums":460,"sharedDebts":[],"sharedBalance":0,"paymentShare":460},"bills":{"monthly":2800,"items":[{"label":"Monthly bills","monthly":2800,"whoPays":"Shared","yourShare":2800}]},"setAsides":120,"slowMonthNumber":1904,"goalMoney":1422.8,"spendingMoney":571.2,"short":0,"extraToGoal":90}},"separatePlans":null},"plan_version":1,"created_at":"2026-05-02T14:00:00.000Z"}],
  checkins: [
    { id: "fixture-checkin-1", member_id: "dev-member-fixture", month: "2026-06-01", debt_total: 13500, savings_total: 550, side_income: 300, take_home: 5300, by_person: null, win: "", share_win: false, created_at: "2026-06-01T12:00:00.000Z", updated_at: "2026-06-01T12:00:00.000Z" },
    { id: "fixture-checkin-2", member_id: "dev-member-fixture", month: "2026-07-01", debt_total: 13100, savings_total: 800, side_income: 650, take_home: 5450, by_person: null, win: "", share_win: false, created_at: "2026-07-01T12:00:00.000Z", updated_at: "2026-07-01T12:00:00.000Z" },
    { id: "fixture-checkin-3", member_id: "dev-member-fixture", month: "2026-08-01", debt_total: 12700, savings_total: 1050, side_income: 420, take_home: 5300, by_person: null, win: "", share_win: false, created_at: "2026-08-01T12:00:00.000Z", updated_at: "2026-08-01T12:00:00.000Z" },
    { id: "fixture-checkin-4", member_id: "dev-member-fixture", month: "2026-09-01", debt_total: 12100, savings_total: 1450, side_income: 780, take_home: 5600, by_person: null, win: "Picked up a weekend side job and finally built a real cushion.", share_win: true, created_at: "2026-09-01T12:00:00.000Z", updated_at: "2026-09-01T12:00:00.000Z" },
    { id: "fixture-checkin-5", member_id: "dev-member-fixture", month: "2026-10-01", debt_total: 11600, savings_total: 1850, side_income: 540, take_home: 5400, by_person: null, win: "", share_win: false, created_at: "2026-10-01T12:00:00.000Z", updated_at: "2026-10-01T12:00:00.000Z" }
  ],
  planSettings: { checkin_reminder: "email", last_checkin_at: "2026-10-01T12:00:00.000Z" }
};

function devMemberSessionPayload() {
  return {
    authenticated: true,
    member: {
      name: devMemberFixture.name,
      email: devMemberFixture.email,
      subscriptionStatus: devMemberFixture.subscription_status,
      foundingMember: devMemberFixture.founding_member,
      currentPeriodEnd: devMemberFixture.current_period_end,
      cancelAtPeriodEnd: false,
      onboarding: devMemberFixture.onboarding,
      progress: devMemberFixture.progress,
      progressVersion: Number(devMemberFixture.progress_version || 0),
      referralCode: devMemberFixture.referral_code,
      referralCount: 0,
      referralCredits: 0,
      isAdmin: false,
      discord: { connected: false, username: null, connectedAt: null, roleSynced: false }
    }
  };
}

async function handleMemberSession(req, res) {
  if (devMemberFixtureAllowed(req)) return sendJson(res, 200, devMemberSessionPayload());
  let member = await getAuthenticatedMember(req);
  if (!member) return sendJson(res, 401, { authenticated: false });
  member = await ensureReferralCode(member);
  sendJson(res, 200, {
    authenticated: true,
    member: {
      name: member.name,
      email: member.email,
      subscriptionStatus: member.subscription_status,
      foundingMember: member.founding_member,
      currentPeriodEnd: member.current_period_end,
      cancelAtPeriodEnd: Boolean(member.cancel_at_period_end),
      onboarding: member.onboarding || {},
      progress: member.progress || {},
      progressVersion: Number(member.progress_version || 0),
      referralCode: member.referral_code,
      referralCount: member.referral_count || 0,
      referralCredits: member.referral_credits || 0,
      isAdmin: isAdminMember(member),
      discord: {
        connected: Boolean(member.discord_user_id),
        username: member.discord_username || null,
        connectedAt: member.discord_connected_at || null,
        roleSynced: Boolean(member.discord_role_synced_at)
      }
    }
  });
}

function dateDaysAgo(days, now = new Date()) {
  return new Date(now.getTime() - days * 86400_000).toISOString();
}

function startOfCurrentDay(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

function startOfCurrentMonth(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function resolveDashboardRange(req, now = new Date()) {
  const requested = new URL(req.url, siteUrl).searchParams.get("range");
  const ranges = {
    today: { label: "Today", windowDays: 1, since: startOfCurrentDay(now) },
    "7d": { label: "Last 7 Days", windowDays: 7, since: dateDaysAgo(7, now) },
    "30d": { label: "Last 30 Days", windowDays: 30, since: dateDaysAgo(30, now) },
    "90d": { label: "Last 90 Days", windowDays: 90, since: dateDaysAgo(90, now) },
    all: { label: "All Time", windowDays: null, since: null }
  };
  const key = Object.hasOwn(ranges, requested) ? requested : "30d";
  return { key, ...ranges[key] };
}

function withTimeBoundary(params, field, range) {
  return range.since ? { ...params, [field]: `gte.${range.since}` } : params;
}

function timestampIsOnOrAfter(value, threshold) {
  const timestamp = new Date(value || 0).getTime();
  return Number.isFinite(timestamp) && (!threshold || timestamp >= new Date(threshold).getTime());
}

function invoiceAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function calculateBillingMetrics(members, paidInvoices, unresolvedInvoices, cancellationEvents, newPaidMembers, rangeStart) {
  const activeMembers = members.filter((member) => membershipAllowsAccess(member.subscription_status));
  const currentMrr = activeMembers.reduce((total, member) => {
    const hasRecurringAmount = member.recurring_amount !== null && member.recurring_amount !== undefined && member.recurring_amount !== "";
    const recurringAmount = Number(member.recurring_amount);
    return total + (hasRecurringAmount && Number.isFinite(recurringAmount) && recurringAmount >= 0
      ? recurringAmount
      : member.founding_member ? 3000 : 5000);
  }, 0);
  const paidInvoicesInRange = paidInvoices.filter((invoice) => timestampIsOnOrAfter(invoice.paid_at, rangeStart));
  const newPaidMembersInRange = newPaidMembers.length;
  return {
    currentMrr,
    grossRevenueThisMonth: paidInvoicesInRange.reduce((total, invoice) => total + invoiceAmount(invoice.amount_paid), 0),
    grossRevenueLast30Days: paidInvoices.reduce((total, invoice) => total + invoiceAmount(invoice.amount_paid), 0),
    successfulPaymentsThisMonth: paidInvoicesInRange.length,
    unresolvedPayments: unresolvedInvoices.length,
    unresolvedMemberIds: [...new Set(unresolvedInvoices.map((invoice) => invoice.member_id).filter(Boolean))],
    recoveredPaymentsThisMonth: paidInvoicesInRange.filter((invoice) => invoice.last_failed_at).length,
    newPaidMembersThisMonth: newPaidMembersInRange,
    cancellationsThisMonth: cancellationEvents.length,
    netMembershipChange: newPaidMembersInRange - cancellationEvents.length
  };
}

function cleanTrafficSource(source) {
  if (!source || source === "direct") return "Direct";
  try {
    const hostname = new URL(source).hostname.replace(/^www\./, "");
    const siteHostname = new URL(siteUrl).hostname.replace(/^www\./, "");
    return hostname === siteHostname ? "On-site" : hostname || "Direct";
  } catch {
    return "Other";
  }
}

function isPublicWebsiteEvent(event) {
  const page = String(event.page || "");
  return !event.member_id &&
    !page.startsWith("/surplus-member") &&
    !page.startsWith("/surplus-admin");
}

function summarizeCounts(items, getKey, limit = 6) {
  const totals = new Map();
  items.forEach((item) => {
    const key = getKey(item);
    if (!key) return;
    totals.set(key, (totals.get(key) || 0) + 1);
  });
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, value]) => ({ label, value }));
}

function buildRecentActivity({ members, analyticsEvents, waitlistEntries, paidInvoices, unresolvedInvoices, lifecycleEvents, paidMembers, discordMembers }) {
  const memberNames = new Map(members.map((member) => [member.id, member.name || "Surplus member"]));
  const memberName = (memberId, fallback = "Member") => memberNames.get(memberId) || fallback;
  const activity = [];

  analyticsEvents.forEach((event) => {
    const details = {
      checkout_started: "Started checkout",
      checkout_success_viewed: "Viewed the checkout success page",
      onboarding_completed: "Completed onboarding",
      module_completed: "Completed a module"
    };
    const description = details[event.event_name];
    if (!description || !event.created_at) return;
    activity.push({
      type: event.event_name,
      description,
      memberName: memberName(event.member_id, "Website visitor"),
      timestamp: event.created_at
    });
  });

  waitlistEntries.forEach((entry) => {
    if (!entry.created_at) return;
    activity.push({ type: "waitlist_signup", description: "Joined the waitlist", memberName: "Website visitor", timestamp: entry.created_at });
  });

  paidInvoices.forEach((invoice) => {
    if (!invoice.paid_at) return;
    activity.push({
      type: invoice.last_failed_at ? "payment_recovered" : "payment_succeeded",
      description: invoice.last_failed_at ? "Payment recovered" : "Payment succeeded",
      memberName: memberName(invoice.member_id),
      amount: invoiceAmount(invoice.amount_paid),
      timestamp: invoice.paid_at
    });
  });

  unresolvedInvoices.forEach((invoice) => {
    if (!invoice.last_failed_at) return;
    activity.push({
      type: "payment_failed",
      description: "Payment failed",
      memberName: memberName(invoice.member_id),
      amount: invoiceAmount(invoice.amount_due),
      timestamp: invoice.last_failed_at
    });
  });

  paidMembers.forEach((member) => {
    if (!member.first_paid_at) return;
    activity.push({ type: "new_paid_member", description: "Became a paid member", memberName: memberName(member.id, member.name || "Member"), timestamp: member.first_paid_at });
  });

  discordMembers.forEach((member) => {
    if (!member.discord_connected_at) return;
    activity.push({ type: "discord_connected", description: "Connected Discord", memberName: memberName(member.id, member.name || "Member"), timestamp: member.discord_connected_at });
  });

  lifecycleEvents.forEach((event) => {
    if (!event.occurred_at) return;
    activity.push({ type: "membership_canceled", description: "Membership canceled", memberName: memberName(event.member_id), timestamp: event.occurred_at });
  });

  return activity
    .filter((event) => Number.isFinite(new Date(event.timestamp).getTime()))
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 15);
}

async function handleAdminOverview(req, res) {
  if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed" });
  const admin = await getAuthenticatedMember(req);
  if (!isAdminMember(admin)) return sendJson(res, 403, { error: "Administrator access is required." });

  try {
    const range = resolveDashboardRange(req);
    const rangeLimit = range.key === "all" ? "10000" : "5000";
    const checkinMonth = `${new Date().toISOString().slice(0, 7)}-01`;
    const [members, foundingBetaSpots, trafficEvents, waitlistEntries, paidInvoices, unresolvedInvoices, cancellationEvents, rangePaidMembers, recentAnalyticsEvents, recentPaidInvoices, recentLifecycleEvents, recentPaidMembers, recentDiscordMembers, checkinRows] = await Promise.all([
      supabaseSelect("members", {
        select: "id,name,email,subscription_status,founding_member,created_at,current_period_end,first_paid_at,recurring_amount,recurring_interval,onboarding,progress,discord_username,referral_count,referral_credits",
        order: "created_at.desc",
        limit: "1000"
      }),
      supabaseSelect("founding_beta_spots", {
        select: "spot_number,paid_at",
        order: "spot_number.asc",
        limit: String(foundingBetaSpotLimit)
      }),
      supabaseSelect("analytics_events", withTimeBoundary({
        select: "member_id,event_name,page,source,session_id,created_at",
        order: "created_at.desc",
        limit: rangeLimit
      }, "created_at", range)),
      supabaseSelect("waitlist", withTimeBoundary({
        select: "id,created_at",
        order: "created_at.desc",
        limit: rangeLimit
      }, "created_at", range)).catch(() => []),
      supabaseSelect("stripe_invoices", withTimeBoundary({
        select: "member_id,status,amount_paid,paid_at,last_failed_at",
        status: "eq.paid",
        amount_paid: "gt.0",
        order: "paid_at.desc",
        limit: rangeLimit
      }, "paid_at", range)),
      supabaseSelect("stripe_invoices", {
        select: "member_id,status,amount_due,last_failed_at",
        status: "neq.paid",
        last_failed_at: "not.is.null",
        order: "last_failed_at.desc",
        limit: "5000"
      }),
      supabaseSelect("subscription_lifecycle_events", withTimeBoundary({
        select: "event_type,occurred_at",
        event_type: "eq.canceled",
        order: "occurred_at.desc",
        limit: rangeLimit
      }, "occurred_at", range)),
      supabaseSelect("members", withTimeBoundary({
        select: "id",
        first_paid_at: "not.is.null",
        order: "first_paid_at.desc",
        limit: rangeLimit
      }, "first_paid_at", range)),
      supabaseSelect("analytics_events", {
        select: "member_id,event_name,created_at",
        event_name: "in.(checkout_started,checkout_success_viewed,onboarding_completed,module_completed)",
        order: "created_at.desc",
        limit: "60"
      }),
      supabaseSelect("stripe_invoices", {
        select: "member_id,status,amount_paid,paid_at,last_failed_at",
        status: "eq.paid",
        amount_paid: "gt.0",
        paid_at: "not.is.null",
        order: "paid_at.desc",
        limit: "30"
      }),
      supabaseSelect("subscription_lifecycle_events", {
        select: "member_id,event_type,occurred_at",
        event_type: "eq.canceled",
        order: "occurred_at.desc",
        limit: "30"
      }),
      supabaseSelect("members", {
        select: "id,name,first_paid_at",
        first_paid_at: "not.is.null",
        order: "first_paid_at.desc",
        limit: "30"
      }),
      supabaseSelect("members", {
        select: "id,name,discord_connected_at",
        discord_connected_at: "not.is.null",
        order: "discord_connected_at.desc",
        limit: "30"
      }),
      supabaseSelect("member_checkins", {
        select: "member_id,month",
        month: `eq.${checkinMonth}`,
        limit: "1000"
      }).catch(() => [])
    ]);

    const activeMembers = members.filter((member) => membershipAllowsAccess(member.subscription_status));
    const foundingMembers = activeMembers.filter((member) => member.founding_member);
    const foundingBetaCapacity = calculateFoundingBetaCapacity(foundingBetaSpots);
    const onboardingComplete = activeMembers.filter((member) => member.onboarding?.completed).length;
    const discordConnected = activeMembers.filter((member) => member.discord_username).length;
    const moduleTotals = activeMembers.reduce((total, member) => {
      const completed = Array.isArray(member.progress?.completedModules) ? member.progress.completedModules.length : 0;
      return total + completed;
    }, 0);
    const publicTrafficEvents = trafficEvents.filter(isPublicWebsiteEvent);
    const visitorSessions = new Set(publicTrafficEvents.map((event) => event.session_id).filter(Boolean));
    const pageViews = publicTrafficEvents.filter((event) => event.event_name === "page_view");
    const checkoutStarts = publicTrafficEvents.filter((event) => event.event_name === "checkout_started").length;
    const successViews = publicTrafficEvents.filter((event) => event.event_name === "checkout_success_viewed").length;
    const newWaitlist = waitlistEntries.length;
    const billing = calculateBillingMetrics(members, paidInvoices, unresolvedInvoices, cancellationEvents, rangePaidMembers, range.since);
    const recentActivity = buildRecentActivity({
      members,
      analyticsEvents: recentAnalyticsEvents,
      waitlistEntries: waitlistEntries.slice(0, 30),
      paidInvoices: recentPaidInvoices,
      unresolvedInvoices: unresolvedInvoices.slice(0, 30),
      lifecycleEvents: recentLifecycleEvents,
      paidMembers: recentPaidMembers,
      discordMembers: recentDiscordMembers
    });
    const rosterMembers = [...new Map([
      ...members.slice(0, 100),
      ...members.filter((member) => billing.unresolvedMemberIds.includes(member.id))
    ].map((member) => [member.id, member])).values()];

    sendJson(res, 200, {
      generatedAt: new Date().toISOString(),
      range: { key: range.key, label: range.label, windowDays: range.windowDays },
      members: {
        total: members.length,
        active: activeMembers.length,
        inactive: members.length - activeMembers.length,
        founding: foundingMembers.length,
        foundingTotal: foundingBetaCapacity.total,
        foundingConsumed: foundingBetaCapacity.consumed,
        foundingRemaining: foundingBetaCapacity.remaining,
        discordConnected,
        onboardingComplete,
        checkinsThisMonth: checkinsThisMonth(activeMembers.map(member => member.id), checkinRows),
        averageModulesComplete: activeMembers.length ? Number((moduleTotals / activeMembers.length).toFixed(1)) : 0
      },
      billing,
      traffic: {
        windowDays: range.windowDays,
        events: publicTrafficEvents.length,
        uniqueVisitors: visitorSessions.size,
        pageViews: pageViews.length,
        checkoutStarts,
        checkoutSuccessViews: successViews,
        waitlistTotal: waitlistEntries.length,
        waitlistNew: newWaitlist,
        topPages: summarizeCounts(pageViews, (event) => event.page || "/"),
        topSources: summarizeCounts(publicTrafficEvents, (event) => cleanTrafficSource(event.source))
      },
      recentActivity,
      students: rosterMembers.map((member) => ({
        name: member.name,
        email: member.email,
        status: member.subscription_status,
        founding: Boolean(member.founding_member),
        joinedAt: member.created_at,
        currentPeriodEnd: member.current_period_end,
        onboardingComplete: Boolean(member.onboarding?.completed),
        modulesComplete: Array.isArray(member.progress?.completedModules) ? member.progress.completedModules.length : 0,
        discordConnected: Boolean(member.discord_username),
        referralCount: member.referral_count || 0,
        referralCredits: member.referral_credits || 0,
        hasUnresolvedBilling: billing.unresolvedMemberIds.includes(member.id)
      }))
    });
  } catch (error) {
    console.error("Admin overview failed:", error.message);
    sendJson(res, 500, { error: "Admin reporting could not be loaded." });
  }
}

async function handleDiscordConnect(req, res) {
  if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed" });
  if (!discordConfigured()) {
    res.writeHead(302, { Location: "/surplus-member.html?discord=not-configured#community" });
    return res.end();
  }
  const member = await getAuthenticatedMember(req);
  if (!member || !membershipAllowsAccess(member)) {
    res.writeHead(302, { Location: "/surplus-member.html?discord=sign-in#community" });
    return res.end();
  }
  const state = crypto.randomBytes(24).toString("hex");
  setDiscordStateCookie(res, state);
  const redirectUri = `${siteUrl}/api/discord/callback`;
  const authorizeUrl = new URL("https://discord.com/oauth2/authorize");
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: discordClientId,
    scope: "identify guilds.join",
    redirect_uri: redirectUri,
    state,
    prompt: "consent"
  }).toString();
  res.writeHead(302, { Location: authorizeUrl.toString() });
  res.end();
}

async function handleDiscordCallback(req, res) {
  if (req.method !== "GET") return sendJson(res, 405, { error: "Method not allowed" });
  const url = new URL(req.url, siteUrl);
  const code = String(url.searchParams.get("code") || "");
  const state = String(url.searchParams.get("state") || "");
  const expectedState = parseCookies(req)[discordStateCookieName];
  clearDiscordStateCookie(res);
  if (!code || !state || !expectedState || state !== expectedState) {
    res.writeHead(302, { Location: "/surplus-member.html?discord=invalid#community" });
    return res.end();
  }
  const member = await getAuthenticatedMember(req);
  if (!member || !membershipAllowsAccess(member)) {
    res.writeHead(302, { Location: "/surplus-member.html?discord=sign-in#community" });
    return res.end();
  }
  try {
    const redirectUri = `${siteUrl}/api/discord/callback`;
    const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${discordClientId}:${discordClientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri
      })
    });
    const token = await tokenResponse.json();
    if (!tokenResponse.ok || !token.access_token) {
      throw new Error(`Discord token exchange failed (${tokenResponse.status})`);
    }
    const discordUser = await discordRequest("/users/@me", {
      authorization: `Bearer ${token.access_token}`
    });
    await discordRequest(`/guilds/${discordGuildId}/members/${discordUser.id}`, {
      method: "PUT",
      body: { access_token: token.access_token }
    });
    await withDiscordSyncLease(member.id, async (leaseContext) => {
      const currentMember = await findMemberById(member.id);
      if (!currentMember || !membershipAllowsAccess(currentMember)) {
        throw new Error("Member is no longer eligible for Discord access");
      }
      if (currentMember.discord_user_id && currentMember.discord_user_id !== discordUser.id) {
        try {
          await revokeDiscordRoles(currentMember, leaseContext);
        } catch (error) {
          error.discordFlowCode = "replace-revocation-failed";
          error.discordUserId = currentMember.discord_user_id;
          throw error;
        }
      }
      const updated = await supabasePatch("members", { id: `eq.${currentMember.id}` }, {
        discord_user_id: discordUser.id,
        discord_username: discordUser.global_name || discordUser.username,
        discord_connected_at: new Date().toISOString(),
        discord_role_synced_at: null,
        updated_at: new Date().toISOString()
      });
      const connectedMember = updated || {
        ...currentMember,
        discord_user_id: discordUser.id,
        discord_username: discordUser.global_name || discordUser.username,
        discord_role_synced_at: null
      };
      try {
        await syncDiscordRoles(connectedMember.id, leaseContext);
      } catch (error) {
        if (error?.code !== "discord_sync_busy") {
          error.discordFlowCode = "role-sync-failed";
        }
        error.discordUserId = discordUser.id;
        throw error;
      }
    });
    res.writeHead(302, { Location: "/surplus-member.html?discord=connected#community" });
    res.end();
  } catch (error) {
    logDiscordRoleFailure("connect", member, error);
    const result = error?.code === "discord_sync_busy" ? "busy" : error.discordFlowCode || "failed";
    res.writeHead(302, { Location: `/surplus-member.html?discord=${result}#community` });
    res.end();
  }
}

async function handleDiscordDisconnect(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  const member = await getAuthenticatedMember(req);
  if (!member) return sendJson(res, 401, { error: "Sign in to manage Discord." });
  try {
    await withDiscordSyncLease(member.id, async (leaseContext) => {
      const currentMember = await findMemberById(member.id);
      if (!currentMember) throw new Error("Member could not be found during Discord disconnect");
      await revokeDiscordRoles(currentMember, leaseContext);
      await supabasePatch("members", { id: `eq.${currentMember.id}` }, {
        discord_user_id: null,
        discord_username: null,
        discord_connected_at: null,
        discord_role_synced_at: null,
        updated_at: new Date().toISOString()
      });
    });
    sendJson(res, 200, { ok: true });
  } catch (error) {
    logDiscordRoleFailure("disconnect", member, error);
    await supabasePatch("members", { id: `eq.${member.id}` }, {
      discord_role_synced_at: null,
      updated_at: new Date().toISOString()
    }).catch(() => {});
    if (error?.code === "discord_sync_busy") {
      return sendJson(res, 409, { error: error.message });
    }
    sendJson(res, 500, { error: "We couldn't fully disconnect Discord yet. Please try again." });
  }
}

async function handleMemberState(req, res) {
  if (devMemberFixtureAllowed(req)) {
    if (req.method === "GET") {
      return sendJson(res, 200, {
        onboarding: devMemberFixture.onboarding,
        progress: devMemberFixture.progress,
        progressVersion: Number(devMemberFixture.progress_version || 0),
        referralCode: devMemberFixture.referral_code,
        referralCount: 0,
        referralCredits: 0
      });
    }
    if (req.method !== "PATCH") return sendJson(res, 405, { error: "Method not allowed" });
    let body;
    try {
      body = await readJsonBody(req, memberStateBodyLimitBytes);
    } catch (error) {
      if (error.statusCode === 413) {
        return sendJson(res, 413, { error: "Your Surplus workspace is too large to save. Please contact support." });
      }
      return sendJson(res, 400, { error: error.message });
    }
    if (body.progress && typeof body.progress === "object" && !Array.isArray(body.progress)) {
      if (!Number.isSafeInteger(body.expectedProgressVersion) || body.expectedProgressVersion < 0) {
        return sendJson(res, 400, { error: "A valid progress version is required." });
      }
      if (body.expectedProgressVersion !== Number(devMemberFixture.progress_version || 0)) {
        return sendJson(res, 409, { error: "Your Surplus account was updated in another tab or session. Reload to get the latest saved version before making another save." });
      }
      devMemberFixture.progress = body.progress;
      devMemberFixture.progress_version += 1;
    }
    if (body.onboarding && typeof body.onboarding === "object" && !Array.isArray(body.onboarding)) {
      devMemberFixture.onboarding = body.onboarding;
    }
    return sendJson(res, 200, {
      onboarding: devMemberFixture.onboarding,
      progress: devMemberFixture.progress,
      progressVersion: Number(devMemberFixture.progress_version || 0)
    });
  }
  let member = await getAuthenticatedMember(req);
  if (!member) return sendJson(res, 401, { error: "Sign in to update your dashboard." });
  member = await ensureReferralCode(member);
  if (req.method === "GET") {
    return sendJson(res, 200, {
      onboarding: member.onboarding || {},
      progress: member.progress || {},
      progressVersion: Number(member.progress_version || 0),
      referralCode: member.referral_code,
      referralCount: member.referral_count || 0,
      referralCredits: member.referral_credits || 0
    });
  }
  if (req.method !== "PATCH") return sendJson(res, 405, { error: "Method not allowed" });
  let body;
  try {
    body = await readJsonBody(req, memberStateBodyLimitBytes);
  } catch (error) {
    if (error.statusCode === 413) {
      return sendJson(res, 413, {
        error: "Your Surplus workspace is too large to save. Please contact support."
      });
    }
    return sendJson(res, 400, { error: error.message });
  }
  const update = { updated_at: new Date().toISOString() };
  let expectedProgressVersion = null;
  if (body.onboarding && typeof body.onboarding === "object" && !Array.isArray(body.onboarding)) {
    update.onboarding = body.onboarding;
  }
  if (body.progress && typeof body.progress === "object" && !Array.isArray(body.progress)) {
    if (!Number.isSafeInteger(body.expectedProgressVersion) || body.expectedProgressVersion < 0) {
      return sendJson(res, 400, { error: "A valid progress version is required." });
    }
    expectedProgressVersion = body.expectedProgressVersion;
    const changedProtectedTool = getChangedProtectedMemberTool(member.progress, body.progress);
    if (changedProtectedTool && !membershipAllowsAccess(member)) {
      return sendJson(res, 403, {
        error: `An active Surplus membership is required to update the ${PROTECTED_MEMBER_TOOLS.get(changedProtectedTool)}.`
      });
    }
    update.progress = body.progress;
    update.progress_version = expectedProgressVersion + 1;
  }
  if (body.name) update.name = normalizeText(body.name, 100);
  try {
    const filters = { id: `eq.${member.id}` };
    if (expectedProgressVersion !== null) {
      filters.progress_version = `eq.${expectedProgressVersion}`;
    }
    const updated = await supabasePatch("members", filters, update);
    if (expectedProgressVersion !== null && !updated) {
      return sendJson(res, 409, { error: "member_state_conflict" });
    }
    sendJson(res, 200, {
      ok: true,
      onboarding: updated?.onboarding || member.onboarding || {},
      progress: updated?.progress || member.progress || {},
      progressVersion: Number(updated?.progress_version ?? member.progress_version ?? 0)
    });
  } catch (error) {
    console.error("Member state update failed:", error);
    sendJson(res, 500, { error: "Your progress could not be saved. Please try again." });
  }
}

async function handleMemberLessons(req, res) {
  if (req.method !== "GET") {
    return sendPrivateJson(res, 405, { error: "Method not allowed" });
  }
  if (devMemberFixtureAllowed(req)) return sendPrivateJson(res, 200, MEMBER_LESSONS);
  try {
    const member = await getAuthenticatedMember(req);
    if (!member) {
      return sendPrivateJson(res, 401, { error: "Sign in to access lessons." });
    }
    if (!membershipAllowsAccess(member)) {
      return sendPrivateJson(res, 403, {
        error: "An active Surplus membership is required to access lessons."
      });
    }
    sendPrivateJson(res, 200, MEMBER_LESSONS);
  } catch (error) {
    console.error("Member lesson access failed:", error.message);
    sendPrivateJson(res, 500, { error: "Lessons could not be loaded. Please try again." });
  }
}

const memberPlanBodyLimitBytes = 128 * 1024;

function snapshotResponse(row) {
  if (!row) return null;
  return {
    id: row.id,
    createdAt: row.created_at,
    householdType: row.household_type,
    moneySplit: row.money_split,
    answers: row.answers || {},
    plan: row.plan || {},
    detailLevel: row.detail_level || row.plan?.detailLevel || "incomplete",
    planVersion: Number(row.plan_version || PLAN_VERSION)
  };
}

function checkinResponse(row) {
  if (!row) return null;
  return {
    id: row.id,
    month: String(row.month || "").slice(0, 10),
    debtTotal: row.debt_total == null ? null : Number(row.debt_total),
    savingsTotal: row.savings_total == null ? null : Number(row.savings_total),
    sideIncome: row.side_income == null ? null : Number(row.side_income),
    takeHome: row.take_home == null ? null : Number(row.take_home),
    byPerson: row.by_person || null,
    win: row.win || "",
    shareWin: row.share_win === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function monthlyMoney(value) {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 99_999_999) {
    return { ok: false, error: "Enter this month's amount, or leave it blank." };
  }
  return { ok: true, value: Math.round(parsed * 100) / 100 };
}

function checkinMonth(value) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})(?:-\d{2})?$/);
  if (!match) return "";
  const month = Number(match[2]);
  if (month < 1 || month > 12) return "";
  return `${match[1]}-${match[2]}-01`;
}

function wantsShare(value) {
  return value === true || String(value || "").trim().toLowerCase() === "yes";
}

function normalizeByPerson(value) {
  if (value == null || value === "") return { ok: true, value: null };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "Enter each person's numbers for this month separately." };
  }
  const yearlyError = snapshotInputError(value);
  if (yearlyError) return { ok: false, error: yearlyError };
  const people = {};
  for (const who of ["me", "partner"]) {
    if (value[who] == null) continue;
    const source = value[who];
    if (!source || typeof source !== "object" || Array.isArray(source)) {
      return { ok: false, error: "Enter each person's numbers for this month separately." };
    }
    const stored = {};
    for (const [camel, column] of [
      ["debtTotal", "debt_total"],
      ["savingsTotal", "savings_total"],
      ["sideIncome", "side_income"],
      ["takeHome", "take_home"]
    ]) {
      const amount = monthlyMoney(source[camel] != null ? source[camel] : source[column]);
      if (!amount.ok) return amount;
      if (amount.value != null) stored[column] = amount.value;
    }
    if (Object.keys(stored).length) people[who] = stored;
  }
  return { ok: true, value: Object.keys(people).length ? people : null };
}

function normalizeCheckin(body) {
  const source = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const yearlyError = snapshotInputError(source);
  if (yearlyError) return { ok: false, error: yearlyError };
  const month = checkinMonth(source.month);
  if (!month) return { ok: false, error: "Choose the month this check-in is for." };
  const row = { month };
  for (const [camel, column] of [
    ["debtTotal", "debt_total"],
    ["savingsTotal", "savings_total"],
    ["sideIncome", "side_income"],
    ["takeHome", "take_home"]
  ]) {
    if (source[camel] === undefined) continue;
    const amount = monthlyMoney(source[camel]);
    if (!amount.ok) return amount;
    row[column] = amount.value;
  }
  if (source.byPerson !== undefined || source.by_person !== undefined) {
    const byPerson = normalizeByPerson(source.byPerson != null ? source.byPerson : source.by_person);
    if (!byPerson.ok) return byPerson;
    row.by_person = byPerson.value;
  }
  if (source.win !== undefined) {
    const win = String(source.win || "").trim();
    if (win.length > 280) return { ok: false, error: "Keep the win to a sentence or two." };
    row.win = win || null;
  }
  if (source.shareWin !== undefined || source.share_win !== undefined) {
    row.share_win = wantsShare(source.shareWin != null ? source.shareWin : source.share_win);
  }
  return { ok: true, row };
}

function buildSnapshotRecord(memberId, body) {
  const source = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const inputError = snapshotInputError(source);
  if (inputError) return { error: inputError };
  const plan = planHousehold(source);
  if (plan.moneySplitAssumed) {
    return {
      error: "Pick how you and your partner handle money: share everything, or keep money separate."
    };
  }
  const reminder = normalizeReminder(source.reminder != null ? source.reminder : source.checkinReminder);
  if (!reminder.ok) return { error: reminder.error };
  return {
    reminder: reminder.value,
    record: {
      member_id: memberId,
      household_type: plan.householdType,
      money_split: plan.moneySplit,
      detail_level: plan.detailLevel,
      answers: plan.inputs,
      plan: {
        planVersion: plan.planVersion,
        detailLevel: plan.detailLevel,
        completeness: plan.completeness,
        follows: plan.follows,
        householdType: plan.householdType,
        householdTypeLabel: plan.householdTypeLabel,
        moneySplit: plan.moneySplit,
        moneySplitLabel: plan.moneySplitLabel,
        disclaimer: plan.disclaimer,
        notes: plan.notes,
        household: plan.household,
        people: plan.people,
        separatePlans: plan.separatePlans
      },
      plan_version: PLAN_VERSION
    }
  };
}

function normalizeReminder(value) {
  if (value == null || value === "") return { ok: true, value: null };
  const key = String(value).trim().toLowerCase();
  if (key === "email" || key === "off") return { ok: true, value: key };
  return { ok: false, error: "Choose email reminders, or turn them off." };
}

function reminderResponse(settings) {
  return {
    reminder: settings?.checkin_reminder === "off" ? "off" : "email",
    lastCheckinAt: settings?.last_checkin_at || null
  };
}

function rememberPlanSettings(settings, { reminder, checkedIn }) {
  const now = new Date().toISOString();
  const next = {
    checkin_reminder: settings?.checkin_reminder === "off" ? "off" : "email",
    last_checkin_at: settings?.last_checkin_at || null,
    updated_at: now
  };
  if (reminder === "email" || reminder === "off") next.checkin_reminder = reminder;
  if (checkedIn) next.last_checkin_at = now;
  return next;
}

function fixturePlanLists() {
  if (!Array.isArray(devMemberFixture.moneySnapshots)) devMemberFixture.moneySnapshots = [];
  if (!Array.isArray(devMemberFixture.checkins)) devMemberFixture.checkins = [];
  if (!devMemberFixture.planSettings) {
    devMemberFixture.planSettings = { checkin_reminder: "email", last_checkin_at: null };
  }
  return {
    snapshots: devMemberFixture.moneySnapshots,
    checkins: devMemberFixture.checkins,
    settings: devMemberFixture.planSettings
  };
}

async function loadPlanSettings(memberId) {
  const rows = await supabaseSelect("member_plan_settings", {
    select: "member_id,checkin_reminder,last_checkin_at",
    member_id: `eq.${memberId}`,
    limit: "1"
  });
  return rows[0] || null;
}

async function savePlanSettings(memberId, current, change) {
  const next = rememberPlanSettings(current, change);
  const payload = {
    member_id: memberId,
    checkin_reminder: next.checkin_reminder,
    last_checkin_at: next.last_checkin_at,
    updated_at: next.updated_at
  };
  if (current) {
    await supabasePatch("member_plan_settings", { member_id: `eq.${memberId}` }, payload);
  } else {
    await supabaseInsert("member_plan_settings", payload);
  }
  return next;
}

async function paidMemberOrResponse(req, res) {
  if (devMemberFixtureAllowed(req)) return { fixture: true };
  if (!supabaseUrl || !supabaseSecretKey) {
    sendPrivateJson(res, 503, { error: "Member storage is not configured." });
    return null;
  }
  let member;
  try {
    member = await getAuthenticatedMember(req);
  } catch (error) {
    console.error("Member plan sign-in check failed:", error.message);
    sendPrivateJson(res, 500, { error: "We could not confirm your membership. Please try again." });
    return null;
  }
  if (!member) {
    sendPrivateJson(res, 401, { error: "Sign in to use your money plan." });
    return null;
  }
  if (!membershipAllowsAccess(member)) {
    sendPrivateJson(res, 403, { error: "An active Surplus membership is required to use your money plan." });
    return null;
  }
  return { member };
}

async function handleMemberSnapshot(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return sendPrivateJson(res, 405, { error: "Method not allowed" });
  }
  const access = await paidMemberOrResponse(req, res);
  if (!access) return;
  if (req.method === "GET") {
    if (access.fixture) {
      const lists = fixturePlanLists();
      const sorted = lists.snapshots.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      return sendPrivateJson(res, 200, {
        ok: true,
        started: snapshotResponse(sorted[0] || null),
        snapshot: snapshotResponse(sorted[sorted.length - 1] || null),
        ...reminderResponse(lists.settings)
      });
    }
    try {
      const snapshotQuery = {
        select: "id,household_type,money_split,detail_level,answers,plan,plan_version,created_at",
        member_id: `eq.${access.member.id}`,
        limit: "1"
      };
      const [latestRows, firstRows, settings] = await Promise.all([
        supabaseSelect("member_money_snapshots", { ...snapshotQuery, order: "created_at.desc" }),
        supabaseSelect("member_money_snapshots", { ...snapshotQuery, order: "created_at.asc" }),
        loadPlanSettings(access.member.id)
      ]);
      sendPrivateJson(res, 200, {
        ok: true,
        started: snapshotResponse(firstRows[0]),
        snapshot: snapshotResponse(latestRows[0]),
        ...reminderResponse(settings)
      });
    } catch (error) {
      console.error("Member snapshot read failed:", error.message);
      sendPrivateJson(res, 500, { error: "Your money plan could not be loaded. Please try again." });
    }
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, memberPlanBodyLimitBytes);
  } catch (error) {
    if (error.statusCode === 413) {
      return sendPrivateJson(res, 413, { error: "That money plan is too large to save." });
    }
    return sendPrivateJson(res, 400, { error: "We could not read that money plan." });
  }
  const built = buildSnapshotRecord(access.fixture ? "local-member" : access.member.id, body);
  if (built.error) return sendPrivateJson(res, 400, { error: built.error });
  if (access.fixture) {
    const lists = fixturePlanLists();
    const row = {
      id: crypto.randomUUID(),
      ...built.record,
      created_at: new Date().toISOString()
    };
    lists.snapshots.push(row);
    Object.assign(lists.settings, rememberPlanSettings(lists.settings, { reminder: built.reminder, checkedIn: false }));
    return sendPrivateJson(res, 200, {
      ok: true,
      snapshot: snapshotResponse(row),
      ...reminderResponse(lists.settings)
    });
  }
  try {
    const saved = await supabaseInsert("member_money_snapshots", built.record);
    const settings = await savePlanSettings(
      access.member.id,
      await loadPlanSettings(access.member.id),
      { reminder: built.reminder, checkedIn: false }
    );
    sendPrivateJson(res, 200, {
      ok: true,
      snapshot: snapshotResponse(saved),
      ...reminderResponse(settings)
    });
  } catch (error) {
    console.error("Member snapshot save failed:", error.message);
    sendPrivateJson(res, 500, { error: "Your money plan could not be saved. Please try again." });
  }
}

async function handleMemberCheckins(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return sendPrivateJson(res, 405, { error: "Method not allowed" });
  }
  const access = await paidMemberOrResponse(req, res);
  if (!access) return;
  if (req.method === "GET") {
    if (access.fixture) {
      const lists = fixturePlanLists();
      const rows = lists.checkins.slice().sort((a, b) => String(a.month).localeCompare(String(b.month)));
      return sendPrivateJson(res, 200, {
        ok: true,
        checkins: rows.map(checkinResponse),
        ...reminderResponse(lists.settings)
      });
    }
    try {
      const rows = await supabaseSelect("member_checkins", {
        select: "id,month,debt_total,savings_total,side_income,take_home,by_person,win,share_win,created_at,updated_at",
        member_id: `eq.${access.member.id}`,
        order: "month.asc"
      });
      const settings = await loadPlanSettings(access.member.id);
      sendPrivateJson(res, 200, {
        ok: true,
        checkins: rows.map(checkinResponse),
        ...reminderResponse(settings)
      });
    } catch (error) {
      console.error("Member check-in read failed:", error.message);
      sendPrivateJson(res, 500, { error: "Your check-ins could not be loaded. Please try again." });
    }
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, memberPlanBodyLimitBytes);
  } catch (error) {
    if (error.statusCode === 413) {
      return sendPrivateJson(res, 413, { error: "That check-in is too large to save." });
    }
    return sendPrivateJson(res, 400, { error: "We could not read that check-in." });
  }
  const normalized = normalizeCheckin(body);
  if (!normalized.ok) return sendPrivateJson(res, 400, { error: normalized.error });
  const reminder = normalizeReminder(body && (body.reminder != null ? body.reminder : body.checkinReminder));
  if (!reminder.ok) return sendPrivateJson(res, 400, { error: reminder.error });
  const now = new Date().toISOString();
  if (access.fixture) {
    const lists = fixturePlanLists();
    const existing = lists.checkins.find(row => row.month === normalized.row.month);
    const row = existing || {
      id: crypto.randomUUID(),
      member_id: "local-member",
      created_at: now
    };
    Object.assign(row, normalized.row, { updated_at: now });
    if (!existing) lists.checkins.push(row);
    Object.assign(lists.settings, rememberPlanSettings(lists.settings, { reminder: reminder.value, checkedIn: true }));
    return sendPrivateJson(res, 200, {
      ok: true,
      checkin: checkinResponse(row),
      ...reminderResponse(lists.settings)
    });
  }
  try {
    const saved = await supabaseUpsert("member_checkins", {
      member_id: access.member.id,
      ...normalized.row,
      updated_at: now
    }, "member_id,month");
    const settings = await savePlanSettings(
      access.member.id,
      await loadPlanSettings(access.member.id),
      { reminder: reminder.value, checkedIn: true }
    );
    sendPrivateJson(res, 200, {
      ok: true,
      checkin: checkinResponse(saved),
      ...reminderResponse(settings)
    });
  } catch (error) {
    console.error("Member check-in save failed:", error.message);
    sendPrivateJson(res, 500, { error: "Your check-in could not be saved. Please try again." });
  }
}

async function handleAnalytics(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJsonBodyError(res, error);
  }
  const eventName = normalizeCode(body.eventName, 60);
  if (!eventName) return sendJson(res, 400, { error: "Event name is required." });
  const member = await getAuthenticatedMember(req);
  const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
    ? Object.fromEntries(Object.entries(body.metadata).slice(0, 12).map(([key, value]) => [
      normalizeCode(key, 40),
      typeof value === "string" ? value.slice(0, 160) : value
    ]))
    : {};
  try {
    await supabaseInsert("analytics_events", {
      member_id: member?.id || null,
      event_name: eventName,
      page: normalizeText(body.page, 160),
      source: normalizeText(body.source, 100),
      session_id: normalizeCode(body.sessionId, 80),
      metadata
    }, "return=minimal");
  } catch (error) {
    console.warn("Analytics event was not saved:", error.message);
  }
  sendJson(res, 202, { ok: true });
}

async function handleLogout(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  const token = parseCookies(req)[sessionCookieName];
  if (token && supabaseUrl && supabaseSecretKey) {
    await supabaseDelete("member_sessions", { token_hash: `eq.${hashToken(token)}` }).catch(() => {});
  }
  clearSessionCookie(res);
  sendJson(res, 200, { ok: true });
}

async function handleBillingPortal(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  if (!stripe) return sendJson(res, 503, { error: "Billing is not configured." });
  const member = await getAuthenticatedMember(req);
  if (!member || !member.stripe_customer_id) {
    return sendJson(res, 401, { error: "Sign in to manage billing." });
  }
  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: member.stripe_customer_id,
      return_url: `${siteUrl}/surplus-member.html`
    });
    sendJson(res, 200, { url: session.url });
  } catch (error) {
    console.error("Stripe billing portal failed:", error);
    sendJson(res, 500, { error: "Billing portal could not be opened." });
  }
}

async function syncCheckoutMember(session) {
  if (session.mode !== "subscription") return null;
  const sessionEmail = normalizeEmail(session.customer_details?.email || session.customer_email);
  const customerId = stripeObjectId(session.customer);
  const subscriptionId = stripeObjectId(session.subscription);
  if (!sessionEmail || !customerId || !subscriptionId) return null;
  const [customer, subscription] = await Promise.all([
    stripe.customers.retrieve(customerId),
    stripe.subscriptions.retrieve(subscriptionId)
  ]);
  if (customer?.deleted || stripeObjectId(subscription.customer) !== customerId) {
    throw new Error("Stripe checkout ownership could not be verified");
  }
  const customerEmail = normalizeEmail(customer.email);
  if (customerEmail && customerEmail !== sessionEmail) {
    throw new Error("Stripe checkout customer email did not match the completed session");
  }
  if (!isSurplusMembershipSubscription(subscription)) return null;
  await verifyFoundingCheckoutSession(session, sessionEmail);

  const [emailMember, customerMember, subscriptionMember] = await Promise.all([
    findMemberByEmail(sessionEmail),
    findMemberByCustomer(customerId),
    findMemberBySubscription(subscriptionId)
  ]);
  const existingMember = resolveCheckoutMember(
    emailMember,
    customerMember,
    subscriptionMember,
    sessionEmail
  );
  const ownership = await resolveSubscriptionOwnership(existingMember, subscription);
  if (!ownership.accepted) return existingMember;

  const name = normalizeText(session.customer_details?.name || session.metadata?.member_name || "Surplus Member", 100);
  const referralCode = normalizeCode(session.metadata?.referral_code);
  const referrer = !existingMember && referralCode ? await findMemberByReferralCode(referralCode) : null;
  const memberFields = {
    name,
    founding_member: Boolean(existingMember?.founding_member),
    referred_by: existingMember?.referred_by || referrer?.referral_code || null
  };
  let member = null;
  let created = false;
  if (existingMember) {
    const result = await applyVerifiedSubscription(existingMember, subscription, memberFields);
    if (!result.accepted) return result.member;
    member = result.member;
  } else {
    try {
      member = await supabaseInsert("members", {
        email: sessionEmail,
        stripe_customer_id: customerId,
        stripe_subscription_id: subscription.id,
        subscription_status: "inactive",
        subscription_sync_version: 0,
        ...memberFields,
        updated_at: new Date().toISOString()
      });
      created = true;
      const result = await applyVerifiedSubscription(member, subscription, memberFields);
      if (!result.accepted) return result.member;
      member = result.member;
    } catch (error) {
      const racedMember = await findMemberByEmail(sessionEmail);
      if (!racedMember) throw error;
      const result = await applyVerifiedSubscription(racedMember, subscription, memberFields);
      if (!result.accepted) return result.member;
      member = result.member;
    }
  }
  member = await reconcileFoundingCheckoutPayment(session, member, subscription);
  if (created && member && referrer && referrer.id !== member.id) {
    try {
      await supabaseInsert("referral_events", {
        referrer_member_id: referrer.id,
        referred_member_id: member.id,
        referral_code: referrer.referral_code,
        status: "qualified"
      }, "return=minimal");
      await supabasePatch("members", { id: `eq.${referrer.id}` }, {
        referral_count: Number(referrer.referral_count || 0) + 1,
        referral_credits: Number(referrer.referral_credits || 0) + 1,
        updated_at: new Date().toISOString()
      });
    } catch (error) {
      console.warn("Referral attribution was not saved:", error.message);
    }
  }
  if (
    (!existingMember || !membershipAllowsAccess(existingMember)) &&
    member &&
    membershipAllowsAccess(member)
  ) {
    await issueMagicLink(member).catch((error) => {
      console.error("Unable to send new member access email:", error);
    });
  }
  try {
    await syncDiscordRoles(member.id);
  } catch (error) {
    logDiscordRoleFailure("checkout", member, error);
    throw error;
  }
  return member;
}

async function syncSubscriptionEntitlement(subscription) {
  const customerId = stripeObjectId(subscription.customer);
  if (!customerId || !subscription?.id || !isSurplusMembershipSubscription(subscription)) return null;
  const member = (await findMemberBySubscription(subscription.id)) || await findMemberByCustomer(customerId);
  if (!member) return null;
  const result = await applyVerifiedSubscription(member, subscription);
  if (!result.accepted) return null;
  return result.member;
}

async function syncSubscription(subscription) {
  const currentMember = await syncSubscriptionEntitlement(subscription);
  if (!currentMember) return null;
  try {
    await syncDiscordRoles(currentMember.id);
  } catch (error) {
    logDiscordRoleFailure("subscription", currentMember, error);
    throw error;
  }
  return currentMember;
}

async function retrieveCurrentSubscription(subscription) {
  if (!subscription?.id) return subscription;
  return stripe.subscriptions.retrieve(subscription.id);
}

function subscriptionCancellationTimestamp(subscription, event) {
  return stripeTimestampToIso(subscription?.canceled_at) ||
    stripeTimestampToIso(subscription?.ended_at) ||
    stripeTimestampToIso(event?.created) ||
    new Date().toISOString();
}

const memberErasureSweepMs = 15 * 60 * 1000;

async function revokeDiscordRolesForErasure(member, dependencies = {}) {
  const findPending = dependencies.findPendingDiscordRoleRevocations || findPendingDiscordRoleRevocations;
  const pending = await findPending(member.id);
  const currentDiscordUserId = member.discord_user_id || null;
  if (!currentDiscordUserId && pending.length === 0) return { skipped: true };
  const discordIsConfigured = dependencies.discordConfigured || discordConfigured;
  if (!discordIsConfigured()) {
    console.warn("Discord roles were not removed before profile erasure because Discord is not configured", {
      memberId: member.id
    });
    throw new Error("Discord role sync is not configured");
  }
  const withLease = dependencies.withDiscordSyncLease || withDiscordSyncLease;
  const processPending = dependencies.processPendingDiscordRoleRevocation || processPendingDiscordRoleRevocation;
  const revokeCurrent = dependencies.revokeDiscordRoles || revokeDiscordRoles;
  const completePending = dependencies.completeDiscordRoleRevocation || completeDiscordRoleRevocation;
  // Drain previous Discord identities before touching the current one. A full resync could
  // grant the current member again if a renewal lands, and deleting the rows later would
  // drop the only record of an old identity that still has paid roles.
  await withLease(member.id, async (leaseContext) => {
    const currentPending = [];
    for (const row of await findPending(member.id)) {
      if (row.discord_user_id === currentDiscordUserId) {
        currentPending.push(row);
        continue;
      }
      await processPending(row, leaseContext);
    }
    if (currentDiscordUserId) {
      await revokeCurrent({ ...member, discord_user_id: currentDiscordUserId }, leaseContext);
      for (const row of currentPending) {
        await completePending(row);
      }
    }
  });
  return { ok: true };
}

async function commitEndedMemberErasure(member, now = new Date()) {
  const erased = await supabaseRpc("erase_ended_member_profile", {
    p_member_id: member.id,
    p_now: now.toISOString()
  });
  return erased === true;
}

async function eraseMemberProfile(member, dependencies = {}) {
  const now = dependencies.now || new Date();
  if (!memberProfileShouldBeErased(member, now)) {
    return { erased: false, memberId: member?.id || null };
  }
  const removeRows = dependencies.removeRows || null;
  const commitErasure = dependencies.commitErasure || (removeRows ? null : commitEndedMemberErasure);
  if (!removeRows && commitErasure === commitEndedMemberErasure && (!supabaseUrl || !supabaseSecretKey)) {
    return { erased: false, memberId: member.id, skipped: "storage_unconfigured" };
  }

  const reread = dependencies.rereadMember || (commitErasure === commitEndedMemberErasure ? findMemberById : null);
  let current = member;
  if (reread) {
    current = await reread(member.id);
    if (!memberProfileShouldBeErased(current, now)) {
      return { erased: false, memberId: member.id, reason: "no_longer_eligible" };
    }
  }

  let revokedDiscord = false;
  if (!dependencies.discordAlreadyRevoked) {
    const revokeDiscord = dependencies.revokeDiscord || revokeDiscordRolesForErasure;
    const revocation = await revokeDiscord(current);
    revokedDiscord = revocation?.skipped !== true;
  }

  if (removeRows) {
    await removeRows(current);
    return { erased: true, memberId: current.id };
  }

  const erased = await commitErasure(current, now);
  if (!erased) {
    if (revokedDiscord) {
      const restoreDiscord = dependencies.restoreDiscord || ((memberId) => syncDiscordRoles(memberId));
      await restoreDiscord(current.id);
    }
    return { erased: false, memberId: current.id, reason: "membership_renewed" };
  }
  return { erased: true, memberId: current.id };
}

async function listCanceledMembers() {
  return supabaseSelect("members", {
    select: "*",
    subscription_status: "eq.canceled",
    order: "current_period_end.asc",
    limit: "200"
  });
}

async function eraseEndedMemberProfiles(dependencies = {}) {
  const list = dependencies.listCanceledMembers || listCanceledMembers;
  const erase = dependencies.eraseMember || eraseMemberProfile;
  const now = dependencies.now || new Date();
  const members = await list();
  const results = [];
  for (const member of members) {
    try {
      results.push(await erase(member, { ...dependencies, now }));
    } catch (error) {
      console.error("Member profile erasure failed:", member?.id || "unknown", error.message);
      results.push({ erased: false, memberId: member?.id || null, failed: true });
    }
  }
  return results;
}

function startEndedMembershipSweep() {
  if (!supabaseUrl || !supabaseSecretKey) return;
  const run = () => {
    eraseEndedMemberProfiles().catch((error) => {
      console.error("Ended membership sweep failed:", error.message);
    });
  };
  const startup = setTimeout(run, 20_000);
  const timer = setInterval(run, memberErasureSweepMs);
  if (typeof startup.unref === "function") startup.unref();
  if (typeof timer.unref === "function") timer.unref();
}

async function syncDeletedSubscription(subscription, event, dependencies = {}) {
  const syncEntitlement = dependencies.syncEntitlement || syncSubscriptionEntitlement;
  const rpc = dependencies.rpc || supabaseRpc;
  const recordLifecycle = dependencies.recordLifecycle || recordSubscriptionLifecycle;
  const syncDiscord = dependencies.syncDiscord || syncDiscordRoles;
  const member = await syncEntitlement(subscription);
  if (!member) return { accepted: false, member: null, cancellationStamped: false };

  const canceledAt = subscriptionCancellationTimestamp(subscription, event);
  await rpc("mark_founding_beta_subscription_canceled", {
    p_stripe_subscription_id: subscription.id,
    p_canceled_at: canceledAt
  });
  await recordLifecycle(event, "canceled", member, subscription.id);

  const shouldSyncDiscord = dependencies.shouldSyncDiscord ?? (
    discordConfigured() || Boolean(member.discord_user_id)
  );
  if (shouldSyncDiscord) {
    try {
      await syncDiscord(member.id);
    } catch (error) {
      logDiscordRoleFailure("subscription", member, error);
      throw error;
    }
  }
  let profileErased = false;
  if (memberProfileShouldBeErased(member, dependencies.now)) {
    const erase = dependencies.eraseMember || eraseMemberProfile;
    const erasure = await erase(member, {
      ...dependencies,
      discordAlreadyRevoked: Boolean(shouldSyncDiscord && member.discord_user_id && discordConfigured())
    });
    profileErased = Boolean(erasure?.erased);
  }
  return { accepted: true, member, cancellationStamped: true, canceledAt, profileErased };
}

async function syncStripeSubscriptionEvent(event, dependencies = {}) {
  const retrieveSubscription = dependencies.retrieveSubscription || retrieveCurrentSubscription;
  const subscription = await retrieveSubscription(event.data.object);
  if (event.type === "customer.subscription.deleted") {
    return syncDeletedSubscription(subscription, event, dependencies);
  }
  const syncCurrentSubscription = dependencies.syncSubscription || syncSubscription;
  return {
    accepted: Boolean(await syncCurrentSubscription(subscription)),
    cancellationStamped: false
  };
}

async function syncInvoiceSubscription(invoice, event) {
  const subscriptionId = invoiceSubscriptionId(invoice);
  const member = await resolveInvoiceMember(invoice);
  const persistedInvoice = await persistStripeInvoice(invoice, event, event.type, member);
  let entitlementMember = null;
  let subscription = null;
  if (subscriptionId) {
    subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice", "items.data.price"] });
    entitlementMember = await syncSubscription(subscription);
    const foundingClaim = await claimFoundingBetaPayment(invoice, subscription, entitlementMember);
    if (foundingClaim.claimed && foundingClaim.member) {
      entitlementMember = foundingClaim.member;
      await syncDiscordRoles(entitlementMember.id);
    }
  }

  if (
    event.type === "invoice.paid" &&
    entitlementMember &&
    subscriptionId &&
    Number(persistedInvoice?.amount_paid || 0) > 0
  ) {
    const firstPaidAt = persistedInvoice.paid_at || stripeTimestampToIso(event.created) || new Date().toISOString();
    let lifecycleMember = entitlementMember;
    if (!entitlementMember.first_paid_at) {
      lifecycleMember = await supabasePatch("members", {
        id: `eq.${entitlementMember.id}`,
        first_paid_at: "is.null"
      }, {
        first_paid_at: firstPaidAt,
        updated_at: new Date().toISOString()
      }) || entitlementMember;
    }
    await recordSubscriptionLifecycle(event, "started", lifecycleMember, subscriptionId);
  }
}

async function handleStripeWebhook(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed" });
  if (!stripe || !stripeWebhookSecret) {
    return sendJson(res, 503, { error: "Stripe webhook is not configured." });
  }
  let event;
  try {
    const payload = await readRawBody(req);
    event = stripe.webhooks.constructEvent(
      payload,
      req.headers["stripe-signature"],
      stripeWebhookSecret
    );
  } catch (error) {
    console.error("Stripe webhook verification failed:", error.message);
    return sendJson(res, 400, { error: "Webhook verification failed." });
  }
  try {
    if (event.type === "checkout.session.completed") {
      await syncCheckoutMember(event.data.object);
    } else if (
      event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted"
    ) {
      await syncStripeSubscriptionEvent(event);
    } else if (
      event.type === "invoice.payment_failed" ||
      event.type === "invoice.paid"
    ) {
      await syncInvoiceSubscription(event.data.object, event);
    }
    sendJson(res, 200, { received: true });
  } catch (error) {
    console.error("Stripe webhook processing failed:", error.message);
    sendJson(res, 500, { error: "Webhook processing failed." });
  }
}

async function saveLocally(entry) {
  await fs.promises.mkdir(dataDir, { recursive: true });
  let records = [];
  try {
    records = JSON.parse(await fs.promises.readFile(waitlistFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  if (records.some((record) => record.email === entry.email)) {
    return { duplicate: true, position: records.findIndex((record) => record.email === entry.email) + 1 };
  }

  records.push(entry);
  await fs.promises.writeFile(waitlistFile, `${JSON.stringify(records, null, 2)}\n`, "utf8");
  return { duplicate: false, position: records.length };
}

async function handleWaitlist(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const ip = clientIp(req);
  if (isRateLimited(ip)) {
    sendJson(res, 429, { error: "Too many attempts. Please try again in a few minutes." });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJsonBodyError(res, error);
  }

  if (normalizeText(body.company, 100)) {
    sendJson(res, 200, { ok: true });
    return;
  }

  const name = normalizeText(body.name, 100);
  const email = normalizeEmail(body.email);
  const message = normalizeText(body.message, 1000);
  const marketingConsent = body.marketingConsent === true;
  if (name.length < 2) {
    sendJson(res, 400, { error: "Please enter your name." });
    return;
  }
  if (!isValidEmail(email)) {
    sendJson(res, 400, { error: "Please enter a valid email address." });
    return;
  }
  if (!marketingConsent) {
    sendJson(res, 400, { error: "Please confirm that we may send you Surplus launch updates." });
    return;
  }

  const entry = {
    id: crypto.randomUUID(),
    name,
    email,
    message,
    source: normalizeText(body.source, 80) || "homepage",
    status: "waiting",
    marketing_consent: true,
    consent_at: new Date().toISOString(),
    email_status: resendApiKey ? "pending" : "not_configured",
    created_at: new Date().toISOString()
  };

  try {
    let result = supabaseUrl && supabaseSecretKey
      ? await saveToSupabase(entry)
      : await saveLocally(entry);

    if (result.duplicate && supabaseUrl && supabaseSecretKey) {
      const existing = await findSupabaseWaitlistEntry(email);
      result = { ...result, position: existing?.waitlist_number || null };
    }

    if (!result.duplicate) {
      runWaitlistEmailTasks(entry, result.position, result.record?.id || entry.id);
    }

    sendJson(res, 200, {
      ok: true,
      duplicate: result.duplicate,
      position: result.position || null,
      message: result.duplicate
        ? "You are already on the Surplus waitlist."
        : "You are on the Surplus waitlist."
    });
  } catch (error) {
    console.error("Waitlist signup failed:", error);
    sendJson(res, 500, { error: "We could not save your signup. Please try again." });
  }
}

async function handleRequest(req, res) {
  let requestUrl;
  try {
    requestUrl = new URL(req.url || "/", "http://localhost");
    decodeURIComponent(requestUrl.pathname);
  } catch (error) {
    sendBadRequest(req, res);
    return;
  }
  const requestPath = requestUrl.pathname;

  if (requestPath === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      storage: supabaseUrl && supabaseSecretKey ? "supabase" : "local",
      email: resendApiKey ? "configured" : "not_configured",
      stripe: stripe && stripeFoundingPriceId && stripeRegularPriceId ? "configured" : "not_configured",
      discord: discordConfigured() ? "configured" : "not_configured"
    });
    return;
  }

  if (requestPath === "/api/waitlist") {
    await handleWaitlist(req, res);
    return;
  }

  if (requestPath === "/api/checkout") {
    await handleCreateCheckout(req, res);
    return;
  }

  if (requestPath === "/api/auth/request-link") {
    await handleRequestLogin(req, res);
    return;
  }

  if (requestPath === "/api/auth/verify-code") {
    await handleVerifyCode(req, res);
    return;
  }

  if (requestPath === "/api/auth/verify") {
    await handleVerifyLogin(req, res);
    return;
  }

  if (requestPath === "/api/auth/logout") {
    await handleLogout(req, res);
    return;
  }

  if (requestPath === "/api/member/session") {
    await handleMemberSession(req, res);
    return;
  }

  if (requestPath === "/api/admin/overview") {
    await handleAdminOverview(req, res);
    return;
  }

  if (requestPath === "/api/admin/course-videos" || requestPath.startsWith("/api/admin/course-videos/")) {
    await courseVideos.handleAdmin(req, res, requestUrl);
    return;
  }

  if (requestPath === "/api/member/course-videos" || requestPath.startsWith("/api/member/course-videos/")) {
    await courseVideos.handleMember(req, res, requestUrl);
    return;
  }

  if (requestPath === "/api/public/homepage-video" || requestPath.startsWith("/api/public/homepage-video/")) {
    await courseVideos.handlePublic(req, res, requestUrl);
    return;
  }

  if (requestPath === "/api/member/state") {
    await handleMemberState(req, res);
    return;
  }

  if (requestPath === "/api/member/lessons") {
    await handleMemberLessons(req, res);
    return;
  }

  if (requestPath === "/api/member/snapshot") {
    await handleMemberSnapshot(req, res);
    return;
  }

  if (requestPath === "/api/member/checkins") {
    await handleMemberCheckins(req, res);
    return;
  }

  if (requestPath === "/api/discord/connect") {
    await handleDiscordConnect(req, res);
    return;
  }

  if (requestPath === "/api/discord/callback") {
    await handleDiscordCallback(req, res);
    return;
  }

  if (requestPath === "/api/discord/disconnect") {
    await handleDiscordDisconnect(req, res);
    return;
  }

  if (requestPath === "/api/analytics") {
    await handleAnalytics(req, res);
    return;
  }

  if (requestPath === "/api/billing-portal") {
    await handleBillingPortal(req, res);
    return;
  }

  if (requestPath === "/api/stripe/webhook") {
    await handleStripeWebhook(req, res);
    return;
  }

  const filePath = safePath(req.url || "/");
  if (!filePath) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  // Same member session and ADMIN_EMAILS allowlist as /api/admin/overview.
  // Match the resolved file so encoded or traversal URLs cannot skip the gate.
  if (filePath === adminConsolePath || filePath === adminVideosPath) {
    const member = await getAuthenticatedMember(req);
    if (!isAdminMember(member)) {
      sendNotFound(res);
      return;
    }
    sendStaticFile(res, filePath, {
      "Cache-Control": "private, no-store",
      Vary: "Cookie",
      "X-Robots-Tag": "noindex, nofollow, noarchive"
    });
    return;
  }

  sendStaticFile(res, filePath);
}

const server = http.createServer((req, res) => {
  Promise.resolve()
    .then(() => handleRequest(req, res))
    .catch((error) => handleUnexpectedRequestError(req, res, error));
});

if (require.main === module) {
  server.listen(port, host, () => {
    console.log(`Surplus website running at http://${host}:${port}/surplus.html`);
    startEndedMembershipSweep();
  });
}

module.exports = {
  server,
  __test: {
    FoundingBetaCheckoutError,
    claimFoundingBetaPayment,
    calculateFoundingBetaCapacity,
    createFoundingBetaCheckout,
    foundingBetaMetadata,
    foundingCheckoutSessionParams,
    foundingInvoiceQualifies,
    hashFoundingInvitationToken,
    membershipAllowsAccess,
    memberProfileDeletionPlan,
    memberProfileShouldBeErased,
    eraseMemberProfile,
    eraseEndedMemberProfiles,
    revokeDiscordRolesForErasure,
    subscriptionIsSetToCancel,
    subscriptionPeriodEndIso,
    memberStripeIdentityFilters,
    resolveCheckoutMember,
    resolveSubscriptionOwnership,
    subscriptionCancellationTimestamp,
    syncDeletedSubscription,
    syncStripeSubscriptionEvent,
    validateFoundingPriceConfiguration,
    resetFoundingPriceValidation() {
      foundingPriceValidationPromise = null;
    }
  }
};
