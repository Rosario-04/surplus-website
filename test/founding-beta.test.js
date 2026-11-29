const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.STRIPE_FOUNDING_PRICE_ID = "price_founding_test";
process.env.SITE_URL = "https://example.test";

const {
  FoundingBetaCheckoutError,
  calculateFoundingBetaCapacity,
  claimFoundingBetaPayment,
  createFoundingBetaCheckout,
  foundingInvoiceQualifies,
  hashFoundingInvitationToken,
  memberStripeIdentityFilters,
  membershipAllowsAccess,
  resolveCheckoutMember,
  resolveSubscriptionOwnership,
  subscriptionCancellationTimestamp,
  syncDeletedSubscription,
  syncStripeSubscriptionEvent,
  validateFoundingPriceConfiguration
} = require("../server").__test;

const TEST_ATTEMPT = "11111111-1111-4111-8111-111111111111";

test("Founding Beta capacity counts permanently paid ledger spots", () => {
  const unpaidSpots = Array.from({ length: 10 }, (_, index) => ({
    spot_number: index + 1,
    paid_at: null,
    subscription_canceled_at: null
  }));
  assert.deepEqual(calculateFoundingBetaCapacity(unpaidSpots), {
    total: 10,
    consumed: 0,
    remaining: 10
  });

  const oneCanceledPaidSpot = unpaidSpots.map((spot, index) => index === 0 ? {
    ...spot,
    paid_at: "2027-01-15T08:00:00.000Z",
    subscription_canceled_at: "2027-02-15T08:00:00.000Z"
  } : spot);
  assert.deepEqual(calculateFoundingBetaCapacity(oneCanceledPaidSpot), {
    total: 10,
    consumed: 1,
    remaining: 9
  });

  assert.deepEqual(calculateFoundingBetaCapacity(Array.from({ length: 10 }, (_, index) => ({
    spot_number: index + 1,
    paid_at: "2027-01-15T08:00:00.000Z",
    subscription_canceled_at: index === 0 ? "2027-02-15T08:00:00.000Z" : null
  }))), {
    total: 10,
    consumed: 10,
    remaining: 0
  });
});

function validPrice(overrides = {}) {
  return {
    id: "price_founding_test",
    active: true,
    type: "recurring",
    currency: "usd",
    unit_amount: 3000,
    recurring: { interval: "month", interval_count: 1 },
    ...overrides
  };
}

function ownershipSubscription(id, customer, overrides = {}) {
  return {
    id,
    customer,
    status: "active",
    created: 1_800_000_000,
    items: { data: [{ price: validPrice() }] },
    ...overrides
  };
}

function resourceMissing(message = "No such Stripe resource") {
  return Object.assign(new Error(message), { code: "resource_missing" });
}

function ownershipStripeClient(subscriptions, missingCustomers = new Set()) {
  return {
    subscriptions: {
      retrieve: async (id) => {
        if (!subscriptions.has(id)) throw resourceMissing(`No such subscription: '${id}'`);
        return subscriptions.get(id);
      },
      list: async ({ customer }) => {
        if (missingCustomers.has(customer)) throw resourceMissing(`No such customer: '${customer}'`);
        return {
          data: [...subscriptions.values()].filter((subscription) => subscription.customer === customer)
        };
      }
    }
  };
}

test("stale stored subscription does not block a verified new checkout subscription", async () => {
  const candidate = ownershipSubscription("sub_live_new", "cus_live_new");
  const member = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    stripe_customer_id: "cus_test_old",
    stripe_subscription_id: "sub_test_old",
    subscription_sync_version: 4
  };
  const result = await resolveSubscriptionOwnership(member, candidate, {
    stripeClient: ownershipStripeClient(new Map([[candidate.id, candidate]]))
  });

  assert.equal(result.accepted, true);
  assert.equal(result.subscription.id, candidate.id);
  assert.deepEqual(memberStripeIdentityFilters(member), {
    id: `eq.${member.id}`,
    stripe_customer_id: "eq.cus_test_old",
    stripe_subscription_id: "eq.sub_test_old",
    subscription_sync_version: "eq.4"
  });
});

test("stale stored customer does not block a verified new checkout subscription", async () => {
  const candidate = ownershipSubscription("sub_live_new", "cus_live_new");
  const result = await resolveSubscriptionOwnership({
    stripe_customer_id: "cus_test_old",
    stripe_subscription_id: null
  }, candidate, {
    stripeClient: ownershipStripeClient(
      new Map([[candidate.id, candidate]]),
      new Set(["cus_test_old"])
    )
  });

  assert.equal(result.accepted, true);
  assert.equal(result.subscription.id, candidate.id);
});

test("non-resource-missing errors for stored Stripe identities still throw", async () => {
  const candidate = ownershipSubscription("sub_live_new", "cus_live_new");
  const stripeClient = ownershipStripeClient(new Map([[candidate.id, candidate]]));
  const retrieve = stripeClient.subscriptions.retrieve;
  stripeClient.subscriptions.retrieve = async (id) => {
    if (id === "sub_stored") throw Object.assign(new Error("Stripe unavailable"), { code: "api_error" });
    return retrieve(id);
  };

  await assert.rejects(
    resolveSubscriptionOwnership({
      stripe_customer_id: "cus_stored",
      stripe_subscription_id: "sub_stored"
    }, candidate, { stripeClient }),
    /Stripe unavailable/
  );

  const customerListClient = ownershipStripeClient(new Map([[candidate.id, candidate]]));
  const list = customerListClient.subscriptions.list;
  customerListClient.subscriptions.list = async (params) => {
    if (params.customer === "cus_stored") {
      throw Object.assign(new Error("Stripe rate limited"), { code: "rate_limit" });
    }
    return list(params);
  };
  await assert.rejects(
    resolveSubscriptionOwnership({ stripe_customer_id: "cus_stored" }, candidate, {
      stripeClient: customerListClient
    }),
    /Stripe rate limited/
  );
});

test("valid stored subscription still participates in ownership selection", async () => {
  const candidate = ownershipSubscription("sub_live_new", "cus_live_new", { created: 1_800_000_000 });
  const stored = ownershipSubscription("sub_live_existing", "cus_live_existing", { created: 1_900_000_000 });
  const subscriptions = new Map([[candidate.id, candidate], [stored.id, stored]]);
  const result = await resolveSubscriptionOwnership({
    stripe_customer_id: stored.customer,
    stripe_subscription_id: stored.id
  }, candidate, { stripeClient: ownershipStripeClient(subscriptions) });

  assert.equal(result.accepted, false);
  assert.equal(result.subscription.id, stored.id);
});

test("missing candidate subscription remains a hard failure", async () => {
  const candidate = ownershipSubscription("sub_missing_candidate", "cus_live_new");
  await assert.rejects(
    resolveSubscriptionOwnership(null, candidate, {
      stripeClient: ownershipStripeClient(new Map())
    }),
    (error) => error.code === "resource_missing"
  );
});

test("checkout linkage still rejects cross-member Stripe identity takeover", () => {
  const emailMember = { id: "member_email", email: "buyer@example.com" };
  const linkedMember = { id: "member_other", email: "other@example.com" };

  assert.throws(
    () => resolveCheckoutMember(emailMember, linkedMember, null, "buyer@example.com"),
    /already linked to another member/
  );
  assert.throws(
    () => resolveCheckoutMember(null, linkedMember, null, "buyer@example.com"),
    /cannot replace another member's billing identity/
  );
  assert.throws(
    () => resolveCheckoutMember(
      emailMember,
      emailMember,
      linkedMember,
      "buyer@example.com"
    ),
    /already linked to another member/
  );
});

function createCheckoutHarness(invitations) {
  const spots = new Map(invitations.map((invitation, index) => [hashFoundingInvitationToken(invitation.token), {
    spotNumber: index + 1,
    email: invitation.email,
    paid: Boolean(invitation.paid),
    attemptId: invitation.attemptId || TEST_ATTEMPT.replace(/^1/, String((index % 9) + 1)),
    reservationToken: null,
    sessionId: invitation.sessionId || null
  }]));
  const sessions = new Map();
  const idempotentSessions = new Map();
  let createCalls = 0;
  let failAfterCreateOnce = false;

  for (const spot of spots.values()) {
    if (spot.sessionId) {
      sessions.set(spot.sessionId, {
        id: spot.sessionId,
        status: "open",
        url: `https://checkout.test/${spot.sessionId}`,
        expires_at: 2_000_000_000
      });
    }
  }

  const rpc = async (name, payload) => {
    if (name === "reserve_founding_beta_checkout") {
      const spot = spots.get(payload.p_invitation_token_hash);
      if (!spot) {
        return { ok: false, status: [...spots.values()].every((item) => item.paid) ? "exhausted" : "invalid" };
      }
      if (spot.paid) return { ok: false, status: "consumed" };
      if (spot.email !== payload.p_invited_email) return { ok: false, status: "email_mismatch" };
      if (spot.reservationToken && spot.reservationToken !== payload.p_reservation_token) {
        return { ok: false, status: "busy" };
      }
      spot.reservationToken = payload.p_reservation_token;
      return {
        ok: true,
        status: "reserved",
        spot_number: spot.spotNumber,
        checkout_attempt_id: spot.attemptId,
        stripe_checkout_session_id: spot.sessionId
      };
    }
    const spot = [...spots.values()].find((item) => item.spotNumber === Number(payload.p_spot_number));
    if (!spot) return false;
    if (name === "attach_founding_beta_checkout") {
      if (spot.reservationToken !== payload.p_reservation_token || spot.attemptId !== payload.p_checkout_attempt_id) return false;
      spot.sessionId = payload.p_stripe_checkout_session_id;
      return true;
    }
    if (name === "rotate_founding_beta_checkout_attempt") {
      if (spot.reservationToken !== payload.p_reservation_token || spot.sessionId !== payload.p_expected_stripe_checkout_session_id) {
        return { ok: false };
      }
      spot.attemptId = `${spot.spotNumber}2222222-2222-4222-8222-222222222222`;
      spot.sessionId = null;
      return { ok: true, checkout_attempt_id: spot.attemptId };
    }
    if (name === "release_founding_beta_checkout_reservation") {
      if (spot.reservationToken !== payload.p_reservation_token) return false;
      spot.reservationToken = null;
      return true;
    }
    throw new Error(`Unexpected RPC ${name}`);
  };

  const stripeClient = {
    checkout: {
      sessions: {
        retrieve: async (id) => sessions.get(id),
        create: async (params, options) => {
          createCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 15));
          let session = idempotentSessions.get(options.idempotencyKey);
          if (!session) {
            session = {
              id: `cs_test_${idempotentSessions.size + 1}`,
              status: "open",
              url: `https://checkout.test/${idempotentSessions.size + 1}`,
              expires_at: 2_000_000_000,
              params
            };
            idempotentSessions.set(options.idempotencyKey, session);
            sessions.set(session.id, session);
          }
          if (failAfterCreateOnce) {
            failAfterCreateOnce = false;
            throw Object.assign(new Error("simulated timeout"), { name: "StripeConnectionError" });
          }
          return session;
        }
      }
    }
  };

  return {
    rpc,
    stripeClient,
    spots,
    sessions,
    get createCalls() { return createCalls; },
    get sessionCount() { return idempotentSessions.size; },
    failNextAfterCreate() { failAfterCreateOnce = true; }
  };
}

function checkout(body, harness) {
  return createFoundingBetaCheckout(body, {
    rpc: harness.rpc,
    stripeClient: harness.stripeClient,
    validatePrice: async () => validPrice()
  });
}

test("Founding price must be active USD $30 monthly recurring", () => {
  assert.equal(validateFoundingPriceConfiguration(validPrice()), true);
  assert.equal(validateFoundingPriceConfiguration(validPrice({ unit_amount: 0 })), false);
  assert.equal(validateFoundingPriceConfiguration(validPrice({ currency: "eur" })), false);
  assert.equal(validateFoundingPriceConfiguration(validPrice({ recurring: { interval: "year", interval_count: 1 } })), false);
  assert.equal(validateFoundingPriceConfiguration(validPrice({ active: false })), false);
});

test("Invalid invitation and mismatched invited email fail closed", async () => {
  const harness = createCheckoutHarness([{ token: "valid-invitation-token-0001", email: "invitee@example.com" }]);
  await assert.rejects(
    checkout({ email: "invitee@example.com", invitationToken: "invalid-invitation-token" }, harness),
    (error) => error instanceof FoundingBetaCheckoutError && error.code === "invalid_invitation"
  );
  await assert.rejects(
    checkout({ email: "other@example.com", invitationToken: "valid-invitation-token-0001" }, harness),
    (error) => error instanceof FoundingBetaCheckoutError && error.code === "invitation_email_mismatch"
  );
  assert.equal(harness.createCalls, 0);
});

test("Founding checkout uses one $30 monthly price with no trial or discounts", async () => {
  const harness = createCheckoutHarness([{ token: "checkout-configuration-token-01", email: "checkout@example.com" }]);
  await checkout({ email: "checkout@example.com", invitationToken: "checkout-configuration-token-01" }, harness);

  const session = [...harness.sessions.values()].find((item) => item.params)?.params;
  assert.ok(session);
  assert.equal(session.mode, "subscription");
  assert.deepEqual(session.line_items, [{ price: "price_founding_test", quantity: 1 }]);
  assert.equal(session.customer_email, "checkout@example.com");
  assert.equal("allow_promotion_codes" in session, false);
  assert.equal("discounts" in session, false);
  assert.equal("trial_period_days" in (session.subscription_data || {}), false);
  assert.equal("trial_end" in (session.subscription_data || {}), false);
});

test("Twenty simultaneous requests create one Stripe Checkout Session", async () => {
  const harness = createCheckoutHarness([{ token: "parallel-invitation-token-01", email: "parallel@example.com" }]);
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => (
    checkout({ email: "parallel@example.com", invitationToken: "parallel-invitation-token-01" }, harness)
  )));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected" && result.reason.code === "checkout_busy").length, 19);
  assert.equal(harness.createCalls, 1);
  assert.equal(harness.sessionCount, 1);

  const retry = await checkout({ email: "parallel@example.com", invitationToken: "parallel-invitation-token-01" }, harness);
  assert.equal(retry.reused, true);
  assert.equal(harness.createCalls, 1);
});

test("Stripe timeout retry reuses the same idempotent session", async () => {
  const harness = createCheckoutHarness([{ token: "timeout-invitation-token-0001", email: "timeout@example.com" }]);
  harness.failNextAfterCreate();
  await assert.rejects(
    checkout({ email: "timeout@example.com", invitationToken: "timeout-invitation-token-0001" }, harness),
    /simulated timeout/
  );
  const retry = await checkout({ email: "timeout@example.com", invitationToken: "timeout-invitation-token-0001" }, harness);
  assert.equal(retry.url, "https://checkout.test/1");
  assert.equal(harness.createCalls, 2);
  assert.equal(harness.sessionCount, 1);
});

test("Ten permanently paid spots reject an eleventh checkout", async () => {
  const invitations = Array.from({ length: 10 }, (_, index) => ({
    token: `paid-invitation-token-${String(index + 1).padStart(4, "0")}`,
    email: `paid${index + 1}@example.com`,
    paid: true
  }));
  const harness = createCheckoutHarness(invitations);
  await assert.rejects(
    checkout({ email: "eleventh@example.com", invitationToken: "eleventh-invitation-token" }, harness),
    (error) => error instanceof FoundingBetaCheckoutError && error.code === "founding_beta_full"
  );
  assert.equal(harness.createCalls, 0);
});

test("Expired abandoned Checkout Session rotates to one new attempt", async () => {
  const harness = createCheckoutHarness([{
    token: "abandoned-invitation-token-01",
    email: "abandoned@example.com",
    sessionId: "cs_expired_1"
  }]);
  harness.sessions.get("cs_expired_1").status = "expired";
  const result = await checkout({ email: "abandoned@example.com", invitationToken: "abandoned-invitation-token-01" }, harness);
  assert.equal(result.reused, false);
  assert.equal(harness.createCalls, 1);
  assert.equal(harness.spots.values().next().value.sessionId, "cs_test_1");
});

function foundingSubscription(overrides = {}) {
  return {
    id: "sub_test_1",
    customer: "cus_test_1",
    latest_invoice: "in_test_1",
    metadata: {
      founding_beta_spot_number: "1",
      founding_beta_checkout_attempt_id: TEST_ATTEMPT
    },
    items: { data: [{ price: validPrice() }] },
    ...overrides
  };
}

function paidInvoice(overrides = {}) {
  return {
    id: "in_test_1",
    customer: "cus_test_1",
    subscription: "sub_test_1",
    status: "paid",
    billing_reason: "subscription_create",
    currency: "usd",
    amount_paid: 3000,
    status_transitions: { paid_at: 1_800_000_000 },
    lines: { data: [{ price: validPrice() }] },
    ...overrides
  };
}

test("Only the expected positive first invoice qualifies", () => {
  const subscription = foundingSubscription();
  assert.equal(foundingInvoiceQualifies(paidInvoice(), subscription), true);
  assert.equal(foundingInvoiceQualifies(paidInvoice({ amount_paid: 0 }), subscription), false);
  assert.equal(foundingInvoiceQualifies(paidInvoice({ status: "open" }), subscription), false);
  assert.equal(foundingInvoiceQualifies(paidInvoice({ billing_reason: "subscription_cycle" }), subscription), false);
  assert.equal(foundingInvoiceQualifies(paidInvoice({ lines: { data: [{ price: validPrice({ id: "price_other" }) }] } }), subscription), false);
});

test("Invoice-before-member defers, duplicate paid claims remain idempotent, and legacy subscriptions are ignored", async () => {
  const invoice = paidInvoice();
  const subscription = foundingSubscription();
  const deferred = await claimFoundingBetaPayment(invoice, subscription, null);
  assert.deepEqual(deferred, { applicable: true, claimed: false, deferred: true });

  const member = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    email: "paid@example.com",
    stripe_customer_id: "cus_test_1",
    stripe_subscription_id: "sub_test_1",
    founding_member: false
  };
  const spot = {
    spot_number: 1,
    invited_email: "paid@example.com",
    checkout_attempt_id: TEST_ATTEMPT,
    stripe_checkout_session_id: "cs_test_paid"
  };
  const payloads = [];
  const dependencies = {
    findSpot: async () => spot,
    findMember: async () => ({ ...member, founding_member: true }),
    rpc: async (name, payload) => {
      assert.equal(name, "claim_founding_beta_spot");
      payloads.push(payload);
      return true;
    }
  };
  const first = await claimFoundingBetaPayment(invoice, subscription, member, dependencies);
  const duplicate = await claimFoundingBetaPayment(invoice, subscription, member, dependencies);
  assert.equal(first.claimed, true);
  assert.equal(duplicate.claimed, true);
  assert.deepEqual(payloads[0], payloads[1]);

  const legacy = await claimFoundingBetaPayment(invoice, { ...subscription, metadata: {} }, member, dependencies);
  assert.deepEqual(legacy, { applicable: false, claimed: false });
});

function deletedSubscription(overrides = {}) {
  return foundingSubscription({
    status: "canceled",
    canceled_at: 1_800_000_100,
    ended_at: 1_800_000_110,
    ...overrides
  });
}

function cancellationHarness(options = {}) {
  const member = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    email: "paid@example.com",
    stripe_customer_id: "cus_test_1",
    stripe_subscription_id: options.memberSubscriptionId || "sub_test_1",
    subscription_status: "active",
    founding_member: true
  };
  const spot = {
    member_id: member.id,
    stripe_subscription_id: "sub_test_1",
    paid_at: "2027-01-15T08:00:00.000Z",
    subscription_canceled_at: null
  };
  const calls = { rpc: 0, lifecycle: 0, discord: 0 };
  const dependencies = {
    shouldSyncDiscord: false,
    syncEntitlement: async (subscription) => {
      if (options.accepted === false) return null;
      member.subscription_status = subscription.status;
      member.stripe_subscription_id = subscription.id;
      return { ...member };
    },
    rpc: async (name, payload) => {
      assert.equal(name, "mark_founding_beta_subscription_canceled");
      calls.rpc += 1;
      if (spot.stripe_subscription_id !== payload.p_stripe_subscription_id || !spot.paid_at) return false;
      spot.subscription_canceled_at ||= payload.p_canceled_at;
      return true;
    },
    recordLifecycle: async () => { calls.lifecycle += 1; },
    syncDiscord: async () => { calls.discord += 1; }
  };
  return { member, spot, calls, dependencies };
}

test("Paid Founding Beta deletion stamps cancellation without reopening the spot and is duplicate-safe", async () => {
  const harness = cancellationHarness();
  const subscription = deletedSubscription();
  const event = { type: "customer.subscription.deleted", created: 1_800_000_200, data: { object: subscription } };

  const first = await syncDeletedSubscription(subscription, event, harness.dependencies);
  const duplicate = await syncDeletedSubscription(subscription, { ...event, created: 1_800_000_300 }, harness.dependencies);

  assert.equal(first.accepted, true);
  assert.equal(duplicate.accepted, true);
  assert.equal(harness.member.subscription_status, "canceled");
  assert.equal(membershipAllowsAccess(harness.member.subscription_status), false);
  assert.equal(harness.spot.paid_at, "2027-01-15T08:00:00.000Z");
  assert.equal(harness.spot.member_id, harness.member.id);
  assert.equal(harness.member.founding_member, true);
  assert.equal(harness.spot.subscription_canceled_at, "2027-01-15T08:01:40.000Z");
  assert.equal(subscriptionCancellationTimestamp(subscription, event), harness.spot.subscription_canceled_at);
  assert.equal(harness.calls.rpc, 2);
  assert.equal(harness.calls.discord, 0);
});

test("Founding Beta cancellation remains stamped when later Discord synchronization fails", async () => {
  const harness = cancellationHarness();
  const subscription = deletedSubscription();
  const event = { type: "customer.subscription.deleted", created: 1_800_000_200, data: { object: subscription } };
  harness.dependencies.shouldSyncDiscord = true;
  harness.dependencies.syncDiscord = async () => {
    harness.calls.discord += 1;
    throw new Error("Discord role sync is not configured");
  };

  await assert.rejects(
    syncDeletedSubscription(subscription, event, harness.dependencies),
    /Discord role sync is not configured/
  );

  assert.equal(harness.member.subscription_status, "canceled");
  assert.equal(harness.spot.subscription_canceled_at, "2027-01-15T08:01:40.000Z");
  assert.equal(harness.spot.paid_at, "2027-01-15T08:00:00.000Z");
  assert.equal(harness.spot.member_id, harness.member.id);
  assert.equal(harness.calls.discord, 1);
});

test("Superseded subscription deletion cannot stamp the current Founding Beta claim", async () => {
  const harness = cancellationHarness({ accepted: false, memberSubscriptionId: "sub_current" });
  const staleSubscription = deletedSubscription({ id: "sub_stale" });
  const result = await syncDeletedSubscription(staleSubscription, {
    type: "customer.subscription.deleted",
    created: 1_800_000_200,
    data: { object: staleSubscription }
  }, harness.dependencies);

  assert.equal(result.accepted, false);
  assert.equal(harness.spot.subscription_canceled_at, null);
  assert.equal(harness.member.subscription_status, "active");
  assert.equal(harness.calls.rpc, 0);
  assert.equal(harness.calls.lifecycle, 0);
});

test("cancel_at_period_end stays active until the actual subscription.deleted event", async () => {
  const harness = cancellationHarness();
  const activeSubscription = foundingSubscription({ status: "active", cancel_at_period_end: true });
  const updateResult = await syncStripeSubscriptionEvent({
    type: "customer.subscription.updated",
    data: { object: activeSubscription }
  }, {
    retrieveSubscription: async () => activeSubscription,
    syncSubscription: async (subscription) => {
      harness.member.subscription_status = subscription.status;
      return { ...harness.member };
    },
    rpc: async () => { throw new Error("Cancellation RPC must not run for an update"); }
  });

  assert.equal(updateResult.cancellationStamped, false);
  assert.equal(harness.member.subscription_status, "active");
  assert.equal(membershipAllowsAccess(harness.member.subscription_status), true);
  assert.equal(harness.spot.subscription_canceled_at, null);

  const deleted = deletedSubscription();
  const deletionResult = await syncStripeSubscriptionEvent({
    type: "customer.subscription.deleted",
    created: 1_800_000_200,
    data: { object: deleted }
  }, {
    retrieveSubscription: async () => deleted,
    ...harness.dependencies
  });
  assert.equal(deletionResult.cancellationStamped, true);
  assert.equal(harness.member.subscription_status, "canceled");
  assert.ok(harness.spot.subscription_canceled_at);
});

test("Canceled members remain locked and the Modules UI has no automatic-unlock promise", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "surplus-member.html"), "utf8");
  assert.equal(membershipAllowsAccess("canceled"), false);
  assert.equal(membershipAllowsAccess("inactive"), false);
  assert.equal(membershipAllowsAccess("active"), true);
  assert.equal(membershipAllowsAccess({
    subscription_status: "canceled",
    current_period_end: "2000-01-01T00:00:00.000Z"
  }), false);
  assert.equal(membershipAllowsAccess({
    subscription_status: "past_due",
    current_period_end: "2999-01-01T00:00:00.000Z"
  }), false);
  assert.match(html, /Library locked · Membership required/);
  assert.doesNotMatch(html, /seconds to unlock/i);
  assert.match(html, /function memberHasAccess/);
  assert.doesNotMatch(html, /setTimeout\([^\n]*setState\(['"]active['"]/);
});

test("Migration fixes capacity at ten, keeps paid claims on cancellation, and locks RPCs to service role", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase-membership.sql"), "utf8");
  assert.match(sql, /check \(spot_number between 1 and 10\)/);
  assert.match(sql, /generate_series\(1, 10\)/);
  assert.match(sql, /set subscription_canceled_at = coalesce\(subscription_canceled_at, p_canceled_at\)/);
  assert.doesNotMatch(sql, /set paid_at = null/);
  for (const rpc of [
    "reserve_founding_beta_checkout",
    "attach_founding_beta_checkout",
    "rotate_founding_beta_checkout_attempt",
    "release_founding_beta_checkout_reservation",
    "claim_founding_beta_spot",
    "mark_founding_beta_subscription_canceled",
    "erase_ended_member_profile"
  ]) {
    assert.match(sql, new RegExp(`grant execute on function public\\.${rpc}\\([^;]+\\) to service_role;`, "i"));
    assert.match(sql, new RegExp(`revoke all on function public\\.${rpc}\\([^;]+\\) from authenticated;`, "i"));
  }
});
