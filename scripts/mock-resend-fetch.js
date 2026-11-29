"use strict";

// Test-only fetch stand-in. Sign-in tests load it with node -r and record Resend calls.
const fs = require("fs");

const sink = process.env.SIGNIN_EMAIL_SINK;
if (sink) {
  const originalFetch = global.fetch;
  global.fetch = async function patchedFetch(url, options = {}) {
    if (String(url).startsWith("https://api.resend.com/")) {
      fs.appendFileSync(sink, `${options.body || ""}\n`);
      return new Response(JSON.stringify({ id: "email_test" }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return originalFetch(url, options);
  };
}
