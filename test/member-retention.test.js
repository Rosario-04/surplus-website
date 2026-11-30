"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const test = require("node:test");

process.env.ADMIN_EMAILS = "owner@example.test";
process.env.STRIPE_FOUNDING_PRICE_ID = process.env.STRIPE_FOUNDING_PRICE_ID || "price_founding_test";
process.env.STRIPE_REGULAR_PRICE_ID = process.env.STRIPE_REGULAR_PRICE_ID || "price_regular_test";

const {
  eraseEndedMemberProfiles,
  eraseMemberProfile,
  memberProfileDeletionPlan,
  memberProfileShouldBeErased,
  membershipAllowsAccess,
  revokeDiscordRolesForErasure,
  subscriptionIsSetToCancel,
  subscriptionPeriodEndIso
} = require("../server").__test;

const NOW = new Date("2026-11-29T12:00:00.000Z");
const FUTURE = "2027-01-15T00:00:00.000Z";
const PAST = "2026-11-01T00:00:00.000Z";
const MEMBER_ID = "11111111-1111-4111-8111-111111111111";

function member(overrides = {}) {
  return {
    id: MEMBER_ID,
    email: "member@example.test",
    name: "Paid Member",
    subscription_status: "active",
    cancel_at_period_end: false,
    current_period_end: FUTURE,
    onboarding: { goal: "Build a buffer" },
    progress: { completedModules: ["1"] },
    discord_user_id: null,
    ...overrides
  };
}

test("a scheduled cancellation keeps access until the paid period ends", () => {
  const scheduled = member({
    subscription_status: "active",
    cancel_at_period_end: true,
    current_period_end: FUTURE
  });
  assert.equal(membershipAllowsAccess(scheduled, NOW), true);
  assert.equal(memberProfileShouldBeErased(scheduled, NOW), false);

  const canceledEarly = member({
    subscription_status: "canceled",
    current_period_end: FUTURE
  });
  assert.equal(membershipAllowsAccess(canceledEarly, NOW), true);
  assert.equal(memberProfileShouldBeErased(canceledEarly, NOW), false);
});

test("access ends after the paid period, including a missed cancellation webhook", () => {
  const expiredSchedule = member({
    subscription_status: "active",
    cancel_at_period_end: true,
    current_period_end: PAST
  });
  assert.equal(membershipAllowsAccess(expiredSchedule, NOW), false);
  assert.equal(memberProfileShouldBeErased(expiredSchedule, NOW), false);

  const ended = member({
    subscription_status: "canceled",
    current_period_end: PAST
  });
  assert.equal(membershipAllowsAccess(ended, NOW), false);
  assert.equal(memberProfileShouldBeErased(ended, NOW), true);
  assert.equal(membershipAllowsAccess(member({
    subscription_status: "canceled",
    current_period_end: null
  }), NOW), false);
});

test("past-due members stay locked and are not erased", () => {
  const pastDue = member({
    subscription_status: "past_due",
    current_period_end: FUTURE
  });
  assert.equal(membershipAllowsAccess(pastDue, NOW), false);
  assert.equal(memberProfileShouldBeErased(pastDue, NOW), false);
});

test("resuming before the period ends keeps the profile", async () => {
  let removed = false;
  const resumed = member({
    subscription_status: "active",
    cancel_at_period_end: false,
    current_period_end: FUTURE
  });
  const result = await eraseMemberProfile(resumed, {
    now: NOW,
    revokeDiscord: async () => { throw new Error("Discord should not be touched"); },
    removeRows: async () => { removed = true; }
  });
  assert.equal(result.erased, false);
  assert.equal(removed, false);
  assert.equal(memberProfileShouldBeErased(resumed, NOW), false);
});

test("erasure removes the member profile and Discord role, and can be repeated safely", async () => {
  const ending = member({
    subscription_status: "canceled",
    current_period_end: PAST,
    discord_user_id: "discord-user-1"
  });
  const personal = {
    sessions: [{ member_id: ending.id }],
    goals: ending.onboarding,
    progress: ending.progress
  };
  const kept = {
    stripeInvoices: [{ member_id: ending.id, stripe_invoice_id: "in_123", amount_paid: 3000 }],
    foundingSpot: { spot_number: 1, member_id: ending.id, paid_at: PAST }
  };
  const ops = [];
  const removeRows = async (target) => {
    ops.push("rows");
    assert.equal(target.id, ending.id);
    personal.sessions = [];
    personal.goals = null;
    personal.progress = null;
  };

  const first = await eraseMemberProfile(ending, {
    now: NOW,
    revokeDiscord: async (target) => {
      ops.push(`discord:${target.discord_user_id}`);
    },
    removeRows
  });
  const second = await eraseMemberProfile(ending, {
    now: NOW,
    revokeDiscord: async (target) => {
      ops.push(`discord:${target.discord_user_id}`);
    },
    removeRows
  });

  assert.equal(first.erased, true);
  assert.equal(second.erased, true);
  assert.deepEqual(ops, ["discord:discord-user-1", "rows", "discord:discord-user-1", "rows"]);
  assert.deepEqual(personal.sessions, []);
  assert.equal(personal.goals, null);
  assert.equal(personal.progress, null);
  assert.equal(kept.stripeInvoices.length, 1);
  assert.equal(kept.foundingSpot.paid_at, PAST);
  assert.deepEqual(memberProfileDeletionPlan(ending.id).map((step) => step.table), [
    "member_auth_tokens",
    "member_sessions",
    "discord_role_revocations",
    "discord_sync_leases",
    "referral_events",
    "referral_events",
    "analytics_events",
    "course_video_completions",
    "member_money_snapshots",
    "member_checkins",
    "member_plan_settings",
    "members"
  ]);
  assert.ok(!memberProfileDeletionPlan(ending.id).some((step) => (
    step.table === "stripe_invoices" || step.table === "founding_beta_spots" || step.table === "waitlist"
  )));
});

test("a renewed membership is not erased, and Discord access is restored", async () => {
  const ending = member({
    subscription_status: "canceled",
    current_period_end: PAST,
    discord_user_id: "discord-user-1"
  });
  const renewed = { ...ending, subscription_status: "active", cancel_at_period_end: false };
  const ops = [];
  const raced = await eraseMemberProfile(ending, {
    now: NOW,
    rereadMember: async () => ending,
    revokeDiscord: async () => { ops.push("revoke"); },
    commitErasure: async () => {
      ops.push("commit");
      return false;
    },
    restoreDiscord: async (memberId) => { ops.push(`restore:${memberId}`); }
  });
  const alreadyRenewed = await eraseMemberProfile(ending, {
    now: NOW,
    rereadMember: async () => renewed,
    revokeDiscord: async () => { ops.push("revoke-too-late"); },
    commitErasure: async () => { ops.push("commit-too-late"); return true; },
    restoreDiscord: async () => { ops.push("restore-too-late"); }
  });

  assert.equal(raced.erased, false);
  assert.equal(raced.reason, "membership_renewed");
  assert.deepEqual(ops, ["revoke", "commit", `restore:${ending.id}`]);
  assert.equal(alreadyRenewed.erased, false);
  assert.equal(alreadyRenewed.reason, "no_longer_eligible");
  assert.deepEqual(ops, ["revoke", "commit", `restore:${ending.id}`]);
});

test("erasure removes roles from a previous Discord account before deleting the profile", async () => {
  const ending = member({
    subscription_status: "canceled",
    current_period_end: PAST,
    discord_user_id: "discord-user-1"
  });
  const pending = [
    { member_id: ending.id, discord_user_id: "old-discord", obligation_token: "old-token" },
    { member_id: ending.id, discord_user_id: "discord-user-1", obligation_token: "current-token" }
  ];
  const ops = [];
  const result = await revokeDiscordRolesForErasure(ending, {
    findPendingDiscordRoleRevocations: async () => pending,
    discordConfigured: () => true,
    withDiscordSyncLease: async (memberId, operation) => operation({ memberId }),
    processPendingDiscordRoleRevocation: async (row) => { ops.push(`pending:${row.discord_user_id}`); },
    revokeDiscordRoles: async (target) => { ops.push(`current:${target.discord_user_id}`); },
    completeDiscordRoleRevocation: async (row) => { ops.push(`complete:${row.discord_user_id}`); }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(ops, ["pending:old-discord", "current:discord-user-1", "complete:discord-user-1"]);

  let removed = false;
  await assert.rejects(() => eraseMemberProfile(member({
    subscription_status: "canceled",
    current_period_end: PAST,
    discord_user_id: null
  }), {
    now: NOW,
    revokeDiscord: async () => { throw new Error("previous Discord role remains"); },
    removeRows: async () => { removed = true; }
  }), /previous Discord role remains/);
  assert.equal(removed, false);
});

test("a Discord failure leaves the profile in place for a later retry", async () => {
  let removed = false;
  await assert.rejects(() => eraseMemberProfile(member({
    subscription_status: "canceled",
    current_period_end: PAST,
    discord_user_id: "discord-user-1"
  }), {
    now: NOW,
    revokeDiscord: async () => { throw new Error("discord down"); },
    removeRows: async () => { removed = true; }
  }), /discord down/);
  assert.equal(removed, false);
});

test("the sweep erases only ended cancellations", async () => {
  const ended = member({ subscription_status: "canceled", current_period_end: PAST, email: "ended@example.test" });
  const stillPaid = member({
    id: "22222222-2222-4222-8222-222222222222",
    email: "still-paid@example.test",
    subscription_status: "canceled",
    current_period_end: FUTURE
  });
  const active = member({
    id: "33333333-3333-4333-8333-333333333333",
    email: "active@example.test",
    subscription_status: "active"
  });
  const admin = member({
    id: "44444444-4444-4444-8444-444444444444",
    email: "Owner@Example.Test",
    subscription_status: "canceled",
    current_period_end: PAST
  });
  const trialing = member({
    id: "55555555-5555-4555-8555-555555555555",
    email: "trial@example.test",
    subscription_status: "trialing",
    current_period_end: PAST
  });
  const removed = [];
  const results = await eraseEndedMemberProfiles({
    now: NOW,
    listCanceledMembers: async () => [ended, stillPaid, active, admin, trialing],
    eraseMember: eraseMemberProfile,
    revokeDiscord: async () => {},
    removeRows: async (target) => { removed.push(target.email); }
  });

  assert.deepEqual(removed, ["ended@example.test"]);
  assert.equal(results.filter((result) => result.erased).length, 1);
  assert.equal(memberProfileShouldBeErased(admin, NOW), false);
  assert.equal(memberProfileShouldBeErased(active, NOW), false);
  assert.equal(memberProfileShouldBeErased(trialing, NOW), false);
});

test("Stripe cancellation fields keep the paid period end", () => {
  assert.equal(subscriptionIsSetToCancel({ status: "active", cancel_at_period_end: true }), true);
  assert.equal(subscriptionIsSetToCancel({ status: "active", cancel_at: 1_800_000_000 }), true);
  assert.equal(subscriptionIsSetToCancel({ status: "canceled", cancel_at_period_end: true }), false);
  assert.equal(subscriptionIsSetToCancel({ status: "active" }), false);
  assert.equal(
    subscriptionPeriodEndIso({ items: { data: [{ current_period_end: 1_800_000_000 }] } }),
    new Date(1_800_000_000 * 1000).toISOString()
  );
  assert.equal(subscriptionPeriodEndIso({ current_period_end: 1_800_000_100 }), new Date(1_800_000_100 * 1000).toISOString());
});

test("paid founding spots can outlive the member, and erasure locks the member row", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase-membership.sql"), "utf8");
  const checkStart = sql.indexOf("constraint founding_beta_spots_paid_claim_check check");
  const check = sql.slice(checkStart, sql.indexOf(")", checkStart + 80) + 1);
  assert.match(check, /stripe_customer_id is not null/);
  assert.match(check, /stripe_subscription_id is not null/);
  assert.match(check, /stripe_invoice_id is not null/);
  assert.doesNotMatch(check, /member_id is not null/);
  assert.match(sql, /for update/);
  assert.match(sql, /subscription_status is distinct from 'canceled'/);
  assert.match(sql, /current_period_end > p_now/);
  assert.match(sql, /grant execute on function public\.erase_ended_member_profile\(uuid, timestamptz\) to service_role;/);
  assert.doesNotMatch(sql, /delete from public\.stripe_invoices/i);
  assert.doesNotMatch(sql, /delete from public\.founding_beta_spots/i);
});

test("the dashboard tells a canceling member when access and the profile end", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  assert.match(html, /id="cancellationNotice"/);
  assert.match(html, /Your access ends on/);
  assert.match(html, /resume anytime before then/);
  assert.match(html, /this profile is deleted/);
  assert.match(html, /function memberHasAccess/);
});
