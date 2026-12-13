/**
 * Customer app (business decisions, user 2026-12-14), end to end in a fresh tenant:
 *
 *   Sign-in: the officer issues a one-time activation code; the customer sets a PIN.
 *   Wrong codes and PINs fail generically; five wrong PINs lock the account.
 *   Customer tokens and staff tokens are not interchangeable.
 *
 *   Repeat loans: only after a fully repaid loan, with nothing running; capped at
 *   1.5x the last repaid principal. The officer in charge recommends (creating the
 *   loan), and the branch manager approves and disburses.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };

test("customer app: activation, PIN sign-in and repeat-loan approval chain", async () => {
  const { baseUrl, stop } = await startServer({ envOverrides: { MAKER_CHECKER_ADMIN_OVERRIDE: "false" } });
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `cust_${suffix}`;
    const tenantHeaders = { "X-Tenant-ID": tenantId };
    const tenant = await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: tenantId, name: `Customer MFI ${suffix}` } });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));

    const login = async (email: string, password: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      return { token: res.data.token, headers: tenantHeaders };
    };
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });
    const createUser = async (creator: string | Session, role: string, label: string, extra: Record<string, unknown> = {}) => {
      const email = `${label}.${suffix}@example.com`;
      const options = { method: "POST", body: { fullName: `Cust ${label}`, email, password: "CustStaff@12345", role, ...extra } };
      const created = typeof creator === "string"
        ? await api(baseUrl, "/api/users", { ...options, token: creator, headers: tenantHeaders })
        : await api(baseUrl, "/api/users", as(creator, options));
      assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
      return login(email, "CustStaff@12345");
    };

    const hq = await createUser(platformAdmin, "admin", "hq_admin");
    const tree = await api(baseUrl, "/api/hierarchy/tree", as(hq));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const code6 = suffix.slice(-6);
    const branch = await api(baseUrl, "/api/branches", as(hq, {
      method: "POST", body: { name: `Cust Branch ${code6}`, locationAddress: "3 Market St", county: "Nairobi", town: "Nairobi", regionId, branchCode: `CB-${code6}` },
    }));
    assert.equal(branch.status, 201, JSON.stringify(branch.data));
    const branchId = Number(branch.data.id);

    const officer = await createUser(hq, "loan_officer", "officer", { branchId });
    const otherOfficer = await createUser(hq, "loan_officer", "officer_two", { branchId });
    const manager = await createUser(hq, "branch_manager", "manager", { branchId });

    const product = await api(baseUrl, "/api/loan-products", as(hq, {
      method: "POST",
      body: {
        name: `Biashara ${code6}`, interestRate: 10, interestAccrualMethod: "flat", registrationFee: 0, processingFee: 0,
        penaltyRateDaily: 0, penaltyFlatAmount: 0, penaltyGraceDays: 0, minPrincipal: 1000, maxPrincipal: 50000,
        minTermWeeks: 4, maxTermWeeks: 12, isActive: true,
      },
    }));
    assert.equal(product.status, 201, JSON.stringify(product.data));
    const productId = Number(product.data.id || product.data.product?.id);

    const phoneLocal = `07${suffix.slice(-8)}`;
    const client = await api(baseUrl, "/api/clients", as(officer, {
      method: "POST", body: { fullName: `Wanjiru Customer ${suffix}`, phone: phoneLocal, branchId },
    }));
    assert.equal(client.status, 201, JSON.stringify(client.data));
    const clientId = Number(client.data.id);
    const security = await ensureClientLoanOnboarding(baseUrl, clientId, hq.token, { tenantId, adminToken: hq.token });

    // ── Invite and activation ──────────────────────────────────────────────
    const deniedInvite = await api(baseUrl, `/api/clients/${clientId}/app-invite`, as(otherOfficer, { method: "POST" }));
    assert.equal(deniedInvite.status, 403, "an officer not in charge cannot invite the client");

    const invite = await api(baseUrl, `/api/clients/${clientId}/app-invite`, as(officer, { method: "POST" }));
    assert.equal(invite.status, 201, JSON.stringify(invite.data));
    assert.match(String(invite.data.code), /^\d{6}$/);
    const activationCode = String(invite.data.code);
    const wrongCode = activationCode === "000000" ? "000001" : "000000";

    const customer = (extra: Record<string, unknown> = {}) => ({ headers: tenantHeaders, ...extra });
    const badCode = await api(baseUrl, "/api/customer/auth/activate", customer({ method: "POST", body: { phone: phoneLocal, code: wrongCode, pin: "4826" } }));
    assert.equal(badCode.status, 400);
    const weakPin = await api(baseUrl, "/api/customer/auth/activate", customer({ method: "POST", body: { phone: phoneLocal, code: activationCode, pin: "1234" } }));
    assert.equal(weakPin.status, 400, "obvious PINs are refused");
    const activated = await api(baseUrl, "/api/customer/auth/activate", customer({ method: "POST", body: { phone: `+254${phoneLocal.slice(1)}`, code: activationCode, pin: "4826" } }));
    assert.equal(activated.status, 200, JSON.stringify(activated.data));
    assert.ok(activated.data.token);
    const reused = await api(baseUrl, "/api/customer/auth/activate", customer({ method: "POST", body: { phone: phoneLocal, code: activationCode, pin: "4826" } }));
    assert.equal(reused.status, 400, "an activation code works once");

    const wrongPin = await api(baseUrl, "/api/customer/auth/login", customer({ method: "POST", body: { phone: phoneLocal, pin: "9999" } }));
    assert.equal(wrongPin.status, 401);
    const signIn = await api(baseUrl, "/api/customer/auth/login", customer({ method: "POST", body: { phone: phoneLocal, pin: "4826" } }));
    assert.equal(signIn.status, 200, JSON.stringify(signIn.data));
    const cust = (extra: Record<string, unknown> = {}) => ({ token: signIn.data.token, headers: tenantHeaders, ...extra });

    // Token separation, both ways.
    assert.equal((await api(baseUrl, "/api/customer/me", as(officer))).status, 401, "staff token is not a customer token");
    assert.equal((await api(baseUrl, `/api/clients/${clientId}`, cust())).status, 401, "customer token is not a staff token");

    const me = await api(baseUrl, "/api/customer/me", cust());
    assert.equal(me.status, 200, JSON.stringify(me.data));
    assert.equal(me.data.id, clientId);
    assert.equal(me.data.pin_hash, undefined);

    // ── Not eligible before a repaid loan ───────────────────────────────────
    const firstEligibility = await api(baseUrl, "/api/customer/eligibility", cust());
    assert.equal(firstEligibility.status, 200);
    assert.equal(firstEligibility.data.eligible, false);
    assert.ok(firstEligibility.data.reasons.some((reason: string) => /fully repaid/.test(reason)), JSON.stringify(firstEligibility.data));

    const firstLoan = await api(baseUrl, "/api/loans", as(officer, { method: "POST", body: { clientId, principal: 4000, termWeeks: 4, productId, branchId } }));
    assert.equal(firstLoan.status, 201, JSON.stringify(firstLoan.data));
    const firstLoanId = Number(firstLoan.data.id);
    assert.equal((await api(baseUrl, `/api/loans/${firstLoanId}/approve`, as(manager, { method: "POST", body: { notes: "ok" } }))).status, 200);
    const firstDisburse = await api(baseUrl, `/api/loans/${firstLoanId}/disburse`, as(manager, { method: "POST", body: { notes: "cash" } }));
    assert.equal(firstDisburse.status, 200, JSON.stringify(firstDisburse.data));

    const running = await api(baseUrl, "/api/customer/eligibility", cust());
    assert.equal(running.data.eligible, false);
    assert.ok(running.data.reasons.some((reason: string) => /still running/.test(reason)));

    const loans = await api(baseUrl, "/api/customer/loans", cust());
    assert.equal(loans.status, 200);
    assert.equal(loans.data.data.length, 1);
    assert.equal(loans.data.data[0].status, "active");
    assert.ok(loans.data.data[0].nextDueDate, "next instalment is shown");

    const loanState = await api(baseUrl, `/api/loans/${firstLoanId}`, as(hq));
    const repay = await api(baseUrl, `/api/loans/${firstLoanId}/repayments`, as(officer, {
      method: "POST", body: { amount: Number(loanState.data.balance), clientIdempotencyKey: `full-${suffix}` },
    }));
    assert.equal(repay.status, 201, JSON.stringify(repay.data));
    assert.equal((await api(baseUrl, `/api/loans/${firstLoanId}`, as(hq))).data.status, "closed");

    const detail = await api(baseUrl, `/api/customer/loans/${firstLoanId}`, cust());
    assert.equal(detail.status, 200);
    assert.ok(detail.data.installments.length > 0);
    assert.equal(detail.data.repayments.length, 1);

    // ── Repeat-loan request ─────────────────────────────────────────────────
    const eligible = await api(baseUrl, "/api/customer/eligibility", cust());
    assert.equal(eligible.data.eligible, true, JSON.stringify(eligible.data));
    assert.equal(eligible.data.maxPrincipal, 6000, "1.5x the last repaid principal");
    const offered = eligible.data.products.find((item: any) => item.id === productId);
    assert.ok(offered, "the active product is offered");
    assert.equal(offered.maxPrincipal, 6000);

    const overCap = await api(baseUrl, "/api/customer/loan-requests", cust({ method: "POST", body: { productId, principal: 6500, termWeeks: 6, purpose: "Restock shop" } }));
    assert.equal(overCap.status, 400, "above the cap is refused");
    const submitted = await api(baseUrl, "/api/customer/loan-requests", cust({ method: "POST", body: { productId, principal: 6000, termWeeks: 6, purpose: "Restock shop" } }));
    assert.equal(submitted.status, 201, JSON.stringify(submitted.data));
    assert.equal(submitted.data.stage, "officer_review");
    const requestId = Number(submitted.data.id);
    const duplicate = await api(baseUrl, "/api/customer/loan-requests", cust({ method: "POST", body: { productId, principal: 5000, termWeeks: 6, purpose: "Again" } }));
    assert.equal(duplicate.status, 409, "one request at a time");

    const officerQueue = await api(baseUrl, "/api/customer-loan-requests", as(officer));
    assert.equal(officerQueue.status, 200);
    assert.ok(officerQueue.data.data.some((item: any) => item.id === requestId));
    const otherQueue = await api(baseUrl, "/api/customer-loan-requests", as(otherOfficer));
    assert.ok(!otherQueue.data.data.some((item: any) => item.id === requestId), "other officers do not see it");

    assert.equal((await api(baseUrl, `/api/customer-loan-requests/${requestId}/recommend`, as(otherOfficer, { method: "POST", body: {} }))).status, 403);
    assert.equal((await api(baseUrl, `/api/customer-loan-requests/${requestId}/recommend`, as(manager, { method: "POST", body: {} }))).status, 403, "the officer in charge recommends");
    const aboveLimit = await api(baseUrl, `/api/customer-loan-requests/${requestId}/recommend`, as(officer, { method: "POST", body: { principal: 9000 } }));
    assert.equal(aboveLimit.status, 400);

    const recommended = await api(baseUrl, `/api/customer-loan-requests/${requestId}/recommend`, as(officer, { method: "POST", body: { note: "Good history" } }));
    assert.equal(recommended.status, 200, JSON.stringify(recommended.data));
    const repeatLoanId = Number(recommended.data.loanId);
    assert.ok(repeatLoanId > 0);
    const repeatLoan = await api(baseUrl, `/api/loans/${repeatLoanId}`, as(hq));
    assert.equal(repeatLoan.data.status, "pending_approval");
    assert.equal(Number(repeatLoan.data.principal), 6000);

    // The officer links the client's guarantor and collateral on file to the new loan
    // (every loan needs its own security before approval; the rule is unchanged).
    const blocked = await api(baseUrl, `/api/loans/${repeatLoanId}/approve`, as(manager, { method: "POST", body: { notes: "too early" } }));
    assert.equal(blocked.status, 409, "approval waits for linked security");
    for (const guarantorId of security.guarantorIds.slice(0, 1)) {
      const linked = await api(baseUrl, `/api/loans/${repeatLoanId}/guarantors`, as(officer, { method: "POST", body: { guarantorId } }));
      assert.equal(linked.status, 201, `guarantor: ${JSON.stringify(linked.data)}`);
    }
    for (const collateralAssetId of security.collateralAssetIds.slice(0, 2)) {
      const linked = await api(baseUrl, `/api/loans/${repeatLoanId}/collaterals`, as(officer, { method: "POST", body: { collateralAssetId } }));
      assert.equal(linked.status, 201, `collateral: ${JSON.stringify(linked.data)}`);
    }

    const stage = async () => (await api(baseUrl, "/api/customer/loan-requests", cust())).data.data.find((item: any) => item.id === requestId).stage;
    assert.equal(await stage(), "manager_approval");

    assert.notEqual((await api(baseUrl, `/api/loans/${repeatLoanId}/approve`, as(officer, { method: "POST", body: { notes: "self" } }))).status, 200, "officers cannot approve");
    const managerApproval = await api(baseUrl, `/api/loans/${repeatLoanId}/approve`, as(manager, { method: "POST", body: { notes: "approved" } }));
    assert.equal(managerApproval.status, 200, JSON.stringify(managerApproval.data));
    assert.equal(await stage(), "awaiting_disbursement");
    assert.equal((await api(baseUrl, `/api/loans/${repeatLoanId}/disburse`, as(manager, { method: "POST", body: { notes: "released" } }))).status, 200);
    assert.equal(await stage(), "disbursed");

    // ── Lockout and sign-out ────────────────────────────────────────────────
    const logout = await api(baseUrl, "/api/customer/auth/logout", cust({ method: "POST" }));
    assert.equal(logout.status, 200);
    assert.equal((await api(baseUrl, "/api/customer/me", cust())).status, 401, "signed-out token no longer works");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await api(baseUrl, "/api/customer/auth/login", customer({ method: "POST", body: { phone: phoneLocal, pin: "9999" } }));
    }
    const locked = await api(baseUrl, "/api/customer/auth/login", customer({ method: "POST", body: { phone: phoneLocal, pin: "4826" } }));
    assert.equal(locked.status, 423, "locked after five wrong PINs");
  } finally {
    await stop();
  }
});
