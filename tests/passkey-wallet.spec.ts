import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  attachVirtualAuthenticator,
  clientData,
  expectedChallenge,
  installPasskeyBackend,
  newState,
  NEW_WALLET,
  seedCredential,
  seedSession,
  statusFor,
  WALLET,
  type MockState,
  type SubmitRecord,
} from "./helpers/passkey-backend";

/**
 * Passkey-owned wallets — app E2E (spec §4, §5).
 *
 * Chrome's virtual authenticator (CDP WebAuthn domain, ctap2 / internal /
 * resident keys / UV) performs every ceremony for real; the backend is
 * mocked in tests/helpers/passkey-backend.ts. For every submit we assert
 * that the authProof's clientDataJSON.challenge is base64url(hashToSign)
 * of the ticket the mock issued, type is webauthn.get, and — for seeded
 * credentials with a known key — that the P-256 signature verifies.
 */

test.setTimeout(120_000);
test.skip(({ isMobile }) => isMobile, "flows are covered on desktop");

const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const EMAIL = "tester@example.com";

function expectBound(rec: SubmitRecord | undefined, credentialId?: string) {
  expect(rec, "submit recorded").toBeTruthy();
  expect(rec!.expectedHash).toMatch(/^0x[0-9a-f]{64}$/);
  expect(rec!.authProof.kind).toBe("passkey");
  const cd = clientData(rec!.authProof.client_data_json_b64);
  expect(cd.type).toBe("webauthn.get");
  expect(cd.challenge).toBe(expectedChallenge(rec!.expectedHash));
  expect(rec!.challengeOk).toBe(true);
  if (credentialId) {
    expect(rec!.authProof.cred_id_b64).toBe(credentialId);
    expect(rec!.signatureOk, "P-256 signature verifies against the seeded key").toBe(true);
  }
}

async function captureCreateOptions(page: Page) {
  await page.addInitScript(() => {
    const creds = navigator.credentials;
    const orig = creds.create.bind(creds);
    (creds as any).create = async (o: CredentialCreationOptions) => {
      const pk = o.publicKey!;
      (window as any).__createOpts = {
        algs: pk.pubKeyCredParams.map((p) => p.alg),
        residentKey: pk.authenticatorSelection?.residentKey,
        userVerification: pk.authenticatorSelection?.userVerification,
        rpId: pk.rp.id,
      };
      return orig(o);
    };
  });
}

/** Every possession proof the mock received passed all checks. */
function expectPossession(state: MockState, count: number) {
  expect(state.possessionChecks).toHaveLength(count);
  for (const c of state.possessionChecks) {
    expect(c).toEqual({ challengeOk: true, typeOk: true, credIdOk: true, signatureOk: true });
  }
  for (const a of state.attestations) {
    // Possession assertion is by the NEW credential, over the options challenge.
    expect(a.possession.cred_id_b64).toBe(a.attestation.cred_id_b64);
    expect(clientData(a.possession.client_data_json_b64).type).toBe("webauthn.get");
  }
}

/** Make the browser refuse the next navigator.credentials.get once (no user gesture). */
async function refuseNextGetOnce(page: Page) {
  await page.addInitScript(() => {
    const creds = navigator.credentials;
    const orig = creds.get.bind(creds);
    (creds as any).get = async (o: CredentialRequestOptions) => {
      if ((window as any).__refuseNextGet) {
        (window as any).__refuseNextGet = false;
        throw new DOMException("The operation requires a user gesture.", "NotAllowedError");
      }
      return orig(o);
    };
  });
}

/** Press and hold a "Hold to …" button until it confirms (1s). */
async function hold(page: Page, button: Locator) {
  await button.scrollIntoViewIfNeeded();
  await button.hover();
  await page.mouse.down();
  await page.waitForTimeout(1300);
  await page.mouse.up();
}

async function otpSignUp(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("__cleared")) return;
    sessionStorage.setItem("__cleared", "1");
    localStorage.clear();
    localStorage.setItem("demo_completed", "true");
  });
  await page.goto("/auth");
  await page.getByText("Get started", { exact: true }).click();
  await page.getByText("Email address", { exact: true }).first().click();
  await page.getByPlaceholder("your-email@example.com").fill(EMAIL);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Enter the code." })).toBeVisible({ timeout: 20_000 });
  await page.locator("input[data-input-otp]").fill("1234");
}

/**
 * First-passkey setup asks for a fresh code before the passkey is made:
 * "Create passkey" → code sent → type it → Continue.
 */
async function enterSetupCode(scope: Locator, code = "1234") {
  const form = scope.getByTestId("passkey-setup-code");
  await expect(form).toBeVisible({ timeout: 20_000 });
  await form.locator("input[data-input-otp]").fill(code);
  await form.getByRole("button", { name: "Continue" }).click();
}

const setupPosts = (state: MockState) =>
  state.requests.filter((r) => r.method === "POST" && r.path.endsWith("/v1/wallet/passkeys"));
const codeSends = (state: MockState) => state.requests.filter((r) => r.path.endsWith("/v1/one-time-codes"));

/** Load the app shell on `path` with a passkey wallet + one seeded credential. */
async function bootWallet(page: Page, state: MockState, path = "/app") {
  const auth = await attachVirtualAuthenticator(page);
  const cred = await seedCredential(auth, state);
  await installPasskeyBackend(page, state);
  await seedSession(page);
  await page.goto(path, { waitUntil: "domcontentloaded", timeout: 90_000 });
  return { auth, cred };
}

// ─── onboarding ──────────────────────────────────────────────────────

test.describe("onboarding", () => {
  test("new signup → mandatory passkey setup (ES256 only, resident key, UV)", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    await captureCreateOptions(page);
    const state = await installPasskeyBackend(
      page,
      newState({ walletStatus: statusFor("none"), setupMode: "native" })
    );
    await otpSignUp(page);

    const setup = page.getByTestId("passkey-setup");
    await expect(setup.getByText("Secure your wallet with a passkey")).toBeVisible({ timeout: 20_000 });
    await setup.getByRole("button", { name: "Create passkey" }).click();
    await enterSetupCode(setup);
    await expect(setup.getByText("Your wallet is protected")).toBeVisible({ timeout: 20_000 });
    // First passkey on a "none" wallet carries the step-up code + own email.
    expect(setupPosts(state)[0].body).toMatchObject({ otpCode: "1234", email: EMAIL });

    const opts = await page.evaluate(() => (window as any).__createOpts);
    expect(opts).toEqual({ algs: [-7], residentKey: "required", userVerification: "required", rpId: "localhost" });

    expect(state.attestations).toHaveLength(1);
    const att = state.attestations[0].attestation;
    expect(Object.keys(att).sort()).toEqual(["attestation_object_b64", "client_data_json_b64", "cred_id_b64"]);
    const cd = clientData(att.client_data_json_b64);
    expect(cd.type).toBe("webauthn.create");
    // Proof of possession: GET by the new credential over the same options
    // challenge, signature verified against the attestation's COSE key.
    expect(cd.challenge).toBe(clientData(state.attestations[0].possession.client_data_json_b64).challenge);
    expectPossession(state, 1);
    // No key provisioning at signup any more.
    const signup = state.requests.find((r) => r.path.endsWith("/v1/auth/sign-up"));
    expect(signup?.body.enrolledMethods).toBeUndefined();

    await setup.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("passkey-setup")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Pick your username" })).toBeVisible();
  });

  test("legacy login → 'same wallet, same address' migration screen → done", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({
        walletStatus: statusFor("legacy"),
        setupMode: "legacy",
        signUpStatus: 409,
      })
    );
    await otpSignUp(page);

    const setup = page.getByTestId("passkey-setup");
    await expect(setup.getByText("Same wallet, same address — now protected by your passkey.", { exact: false })).toBeVisible({
      timeout: 20_000,
    });
    await setup.getByRole("button", { name: "Create passkey" }).click();
    await enterSetupCode(setup);

    // Per-chain progress: Polygon already migrated, Base still upgrading.
    await expect(setup.getByText("Upgrading your wallet")).toBeVisible({ timeout: 20_000 });
    const progress = setup.getByRole("list", { name: "Migration progress" });
    await expect(progress.getByText("Polygon")).toBeVisible();
    await expect(progress.locator("li", { hasText: "Base" })).toContainText("Upgrading");
    await expect(progress.locator("li", { hasText: "Polygon" })).toContainText("Protected");

    // Poll of /v1/wallet/status flips Base to passkey ownership.
    await expect(setup.getByText("Your wallet is protected")).toBeVisible({ timeout: 20_000 });
    await expect(setup.getByText("Same wallet, same address — now protected by your passkey.")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("address"))).toBe(WALLET);
    expect(state.requests.some((r) => r.path.endsWith("/v1/wallet/status"))).toBe(true);
  });

  test("legacy wallet with unrecoverable key → explains the new wallet (shell gate)", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({ walletStatus: statusFor("legacy"), setupMode: "unrecoverable" })
    );
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await expect(gate).toBeVisible({ timeout: 20_000 });
    await gate.getByRole("button", { name: "Create passkey" }).click();
    await enterSetupCode(gate);
    await expect(gate.getByText("We created a new wallet for you")).toBeVisible({ timeout: 20_000 });
    await expect(gate.getByText("Previous (legacy, unrecoverable)")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("address"))).toBe(NEW_WALLET);
    await gate.getByRole("button", { name: "Continue" }).click();
    await expect(gate).toHaveCount(0);
    expect(state.attestations).toHaveLength(1);
    expectPossession(state, 1);
  });

  test("possession prompt refused for lack of a gesture → one 'Confirm your passkey' tap", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    await refuseNextGetOnce(page);
    const state = await installPasskeyBackend(page, newState({ walletStatus: statusFor("none") }));
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await expect(gate).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => ((window as any).__refuseNextGet = true));
    await gate.getByRole("button", { name: "Create passkey" }).click();
    await enterSetupCode(gate);
    await gate.getByRole("button", { name: "Confirm your passkey" }).click({ timeout: 20_000 });
    await expect(gate.getByText("Your wallet is protected")).toBeVisible({ timeout: 20_000 });
    // One registration, one options challenge, one successful possession proof.
    expect(state.requests.filter((r) => r.path.endsWith("/v1/wallet/passkeys/options"))).toHaveLength(1);
    expectPossession(state, 1);
  });

  test("400 INVALID_PASSKEY_SIGNATURE / PASSKEY_POSSESSION_REQUIRED → friendly retry with fresh options", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(page, newState({ walletStatus: statusFor("none") }));
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await expect(gate).toBeVisible({ timeout: 20_000 });
    for (const code of ["INVALID_PASSKEY_SIGNATURE", "PASSKEY_POSSESSION_REQUIRED"]) {
      state.failNext.set("/v1/wallet/passkeys", { status: 400, body: { error: code } });
      await gate.getByRole("button", { name: "Create passkey" }).click();
      await enterSetupCode(gate);
      await expect(gate.getByRole("alert")).toHaveText("We couldn't confirm your new passkey. Please try again.", {
        timeout: 20_000,
      });
    }
    await gate.getByRole("button", { name: "Create passkey" }).click();
    await enterSetupCode(gate);
    await expect(gate.getByText("Your wallet is protected")).toBeVisible({ timeout: 20_000 });
    // A fresh code for every attempt (the last one was spent).
    expect(codeSends(state)).toHaveLength(3);
    const options = state.requests.filter((r) => r.path.endsWith("/v1/wallet/passkeys/options"));
    expect(options).toHaveLength(3); // each attempt fetched fresh options
    // Every POST carried a possession proof by its own new credential.
    const posts = state.requests.filter((r) => r.method === "POST" && r.path.endsWith("/v1/wallet/passkeys"));
    expect(posts).toHaveLength(3);
    posts.forEach((p) => expect(p.body.possession.cred_id_b64).toBe(p.body.attestation.cred_id_b64));
    expectPossession(state, 1);
  });
});

// ─── first-passkey step-up (REQUIRE_OTP_FOR_PASSKEY_SETUP) ───────────

test.describe("first-passkey step-up code", () => {
  test("legacy migration: code sent to the account's own email, POST carries otpCode + email", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({ walletStatus: statusFor("legacy"), setupMode: "legacy", requireSetupOtp: true })
    );
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: "Create passkey" }).click({ timeout: 20_000 });
    const form = gate.getByTestId("passkey-setup-code");
    await expect(form.getByRole("heading", { name: "Confirm it's you" })).toBeVisible({ timeout: 20_000 });
    // The address is masked on screen; the full one only travels in the request.
    await expect(form).toContainText("We sent a code to t•••@example.com.");
    await expect(form).not.toContainText(EMAIL);
    // The resend link waits out the server's 60 s send cooldown.
    await expect(form.getByTestId("resend-countdown")).toHaveText(/Resend code in \d+s/);
    // The code is requested for the signed-in account's own email, before any passkey prompt.
    expect(codeSends(state).map((r) => r.body)).toEqual([{ email: EMAIL }]);
    expect(state.requests.some((r) => r.path.endsWith("/v1/wallet/passkeys/options"))).toBe(false);

    await enterSetupCode(gate);
    await expect(gate.getByText("Upgrading your wallet").or(gate.getByText("Your wallet is protected")).first()).toBeVisible({
      timeout: 20_000,
    });
    const posts = setupPosts(state);
    expect(posts).toHaveLength(1);
    expect(posts[0].body).toMatchObject({ otpCode: "1234", email: EMAIL });
    expect(posts[0].body.phoneNumber).toBeUndefined();
    expect(Object.keys(posts[0].body).sort()).toEqual(["attestation", "email", "label", "otpCode", "possession"]);
    expectPossession(state, 1);
  });

  test("phone-only account: 4-digit SMS code, POST carries otpCode + phoneNumber", async ({ page }) => {
    const PHONE = "+254700000001";
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({
        walletStatus: statusFor("none"),
        requireSetupOtp: true,
        setupOtp: "4321",
        user: { email: null, phoneNumber: PHONE, externalId: null },
      })
    );
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: "Create passkey" }).click({ timeout: 20_000 });
    await expect(gate.getByTestId("passkey-setup-code")).toContainText("+254 7•• ••• 001", { timeout: 20_000 });
    expect(codeSends(state).map((r) => r.body)).toEqual([{ phone: PHONE }]);
    await enterSetupCode(gate, "4321");
    await expect(gate.getByText("Your wallet is protected")).toBeVisible({ timeout: 20_000 });
    const body = setupPosts(state)[0].body;
    expect(body).toMatchObject({ otpCode: "4321", phoneNumber: PHONE });
    expect(body.email).toBeUndefined();
  });

  test("username-only account: no password prompt, no passkey made, explains how to add a contact", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({
        walletStatus: statusFor("legacy"),
        requireSetupOtp: true,
        user: { email: null, phoneNumber: null, externalId: "test-username-only" },
      })
    );
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: /passkey/i }).first().click({ timeout: 20_000 });
    await expect(gate.getByText(/needs an email address or phone number/)).toBeVisible({ timeout: 20_000 });
    await expect(gate.getByTestId("passkey-setup-code")).toHaveCount(0);
    expect(codeSends(state)).toHaveLength(0);
    expect(setupPosts(state)).toHaveLength(0);

    // Way out: the gate steps aside and opens Support to add a contact.
    await gate.getByRole("button", { name: "Contact support" }).click();
    await expect(gate).toHaveCount(0);
    await expect(page).toHaveURL(/\/app\/support$/);
  });

  test("wrong code → inline error → the SAME passkey is resent with the new code", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({ walletStatus: statusFor("none"), requireSetupOtp: true })
    );
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: "Create passkey" }).click({ timeout: 20_000 });
    await enterSetupCode(gate, "9999");
    const form = gate.getByTestId("passkey-setup-code");
    await expect(form.getByRole("alert")).toHaveText("That code is wrong or has expired. Check it or send a new one.", {
      timeout: 20_000,
    });

    // Resend stays on its countdown (the first code went out moments ago).
    await expect(form.getByTestId("resend-countdown")).toBeVisible();
    await expect(form.getByRole("button", { name: "Resend code" })).toHaveCount(0);
    await enterSetupCode(gate, "1234");
    await expect(gate.getByText("Your wallet is protected")).toBeVisible({ timeout: 20_000 });

    // One passkey ceremony: the refused POST was retried with the same credential.
    expect(state.requests.filter((r) => r.path.endsWith("/v1/wallet/passkeys/options"))).toHaveLength(1);
    const posts = setupPosts(state);
    expect(posts.map((p) => p.body.otpCode)).toEqual(["9999", "1234"]);
    expect(posts[1].body.attestation.cred_id_b64).toBe(posts[0].body.attestation.cred_id_b64);
    posts.forEach((p) => expect(p.body.email).toBe(EMAIL));
    expectPossession(state, 1);
  });

  test("429 lockout and 401 expired session are explained inline; Cancel goes back", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(page, newState({ walletStatus: statusFor("legacy"), setupMode: "legacy" }));
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: "Create passkey" }).click({ timeout: 20_000 });
    state.failNext.set("/v1/wallet/passkeys", {
      status: 429,
      body: { message: "Too many failed verification attempts.", requiresOTP: true },
    });
    await enterSetupCode(gate);
    const form = gate.getByTestId("passkey-setup-code");
    await expect(form.getByRole("alert")).toHaveText("Too many attempts. Wait a few minutes, then send a new code.", {
      timeout: 20_000,
    });

    state.failNext.set("/v1/wallet/passkeys", { status: 401, body: { message: "Unauthorized" } });
    await enterSetupCode(gate);
    await expect(form.getByRole("alert")).toHaveText("Your session has expired. Sign in again to continue.", {
      timeout: 20_000,
    });

    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(gate.getByRole("button", { name: "Create passkey" })).toBeVisible();
    await expect(gate.getByRole("alert")).toHaveText("Passkey setup was cancelled.");
    expect(state.attestations).toHaveLength(0); // nothing stored
  });

  test("server asks for a code the app didn't send (stale status) → code step → same passkey resent with email + otpCode", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(
      page,
      newState({
        // The status the app sees says passkey, so it doesn't ask up front;
        // the server still sees a legacy wallet and wants the code.
        walletStatus: statusFor("passkey", { needsPasskeySetup: true, passkeyCount: 0 }),
        serverMode: "legacy",
        setupMode: "legacy",
        requireSetupOtp: true,
      })
    );
    await seedSession(page);
    await page.goto("/app");

    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: "Create passkey" }).click({ timeout: 20_000 });

    // First POST: no code → 400 PASSKEY_SETUP_CONTACT_REQUIRED → code step.
    const form = gate.getByTestId("passkey-setup-code");
    await expect(form).toContainText("We sent a code to t•••@example.com.", { timeout: 20_000 });
    expect(setupPosts(state)).toHaveLength(1);
    expect(setupPosts(state)[0].body.otpCode).toBeUndefined();
    expect(codeSends(state).map((r) => r.body)).toEqual([{ email: EMAIL }]);
    await expect(form.getByRole("alert")).toHaveCount(0);

    await enterSetupCode(gate, "1234");
    await expect(gate.getByText("Upgrading your wallet").or(gate.getByText("Your wallet is protected")).first()).toBeVisible({
      timeout: 20_000,
    });

    // Retry = the original body plus email + otpCode; one passkey ceremony.
    const posts = setupPosts(state);
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toMatchObject({ otpCode: "1234", email: EMAIL });
    const rest = Object.fromEntries(Object.entries(posts[1].body).filter(([k]) => k !== "otpCode" && k !== "email"));
    expect(rest).toEqual(posts[0].body);
    expect(state.requests.filter((r) => r.path.endsWith("/v1/wallet/passkeys/options"))).toHaveLength(1);
    expectPossession(state, 1);
  });

  test("a code that can't be sent is shown inline and can be resent", async ({ page }) => {
    await attachVirtualAuthenticator(page);
    const state = await installPasskeyBackend(page, newState({ walletStatus: statusFor("none") }));
    await seedSession(page);
    await page.goto("/app");

    state.failNext.set("/v1/one-time-codes", {
      status: 429,
      body: { status: "error", message: "Too many codes sent to this address. Try again later." },
    });
    const gate = page.getByRole("dialog", { name: "Secure your wallet with a passkey" });
    await gate.getByRole("button", { name: "Create passkey" }).click({ timeout: 20_000 });
    const form = gate.getByTestId("passkey-setup-code");
    await expect(form.getByRole("alert")).toContainText("Too many", { timeout: 20_000 });
    await form.getByRole("button", { name: "Resend code" }).click();
    await expect(form.getByRole("alert")).toHaveCount(0);
    expect(codeSends(state)).toHaveLength(2);
  });
});

// ─── fund-moving flows: every one is passkey-approved ────────────────

test.describe("transactions", () => {
  test("send: /v1/transactions/preview → passkey → submit-prepared", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state);
    await page.waitForLoadState("networkidle");

    const res = await page.evaluate(async () => {
      const m = (await import("/src/hooks/wallet/use-send-transaction.tsx")) as any;
      return m.commitTransaction({ recipient: "0x000000000000000000000000000000000000dEaD", amount: "5", token: "USDC", chain: "BASE" });
    });
    expect(res.hash).toBe("0xtxhash");
    const preview = state.requests.find((r) => r.path.endsWith("/v1/transactions/preview"));
    expect(preview?.body).toMatchObject({ chain: "BASE", token: "USDC", amount: "5" });
    // No OTP / password travels with the transfer any more.
    expect(preview?.body.otpCode).toBeUndefined();
    expectBound(state.submits.find((s) => s.path.endsWith("submit-prepared")), cred.credentialId);
  });

  test("console send form: wallet address → review (fee + total) → passkey → receipt", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state, "/app/send?method=wallet");

    await page.getByLabel("Wallet address").fill("0x000000000000000000000000000000000000dead");
    await page.getByLabel("Amount", { exact: true }).fill("5");
    await page.getByRole("button", { name: "Review transfer" }).click();
    const summary = page.getByRole("region", { name: "Summary" }).or(page.locator("[aria-label=Summary]"));
    await expect(summary.first()).toContainText("0.01 USDC", { timeout: 20_000 });
    await expect(summary.first()).toContainText("5.01 USDC");
    await page.getByRole("button", { name: "Approve with passkey" }).click();
    const receipt = page.getByTestId("receipt");
    await expect(receipt).toContainText("Transfer sent", { timeout: 20_000 });
    await expect(receipt).toContainText("5.00 USDC");

    const preview = state.requests.find((r) => r.path.endsWith("/v1/transactions/preview"));
    expect(preview?.body).toMatchObject({ chain: "BASE", token: "USDC", amount: "5" });
    expectBound(state.submits.find((s) => s.path.endsWith("submit-prepared")), cred.credentialId);
  });

  test("console payout form: mobile money → review → passkey → receipt (offramp init → finalize)", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state, "/app/send?method=mobile");

    await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: "Safaricom" }).click();
    await page.getByPlaceholder("0712 345 678").fill("0700000000");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    // One funded wallet (USDC on Base) is picked automatically.
    await page.getByLabel("Recipient gets").fill("1290");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    // The only funded balance (USDC on Base) is picked automatically.
    await expect(page.getByTestId("source-base-usdc")).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await page.getByRole("button", { name: "Continue to review" }).click();
    const review = page.getByRole("region", { name: "Review and confirm" });
    await expect(review).toContainText("Total deducted", { timeout: 20_000 });
    // The backend's quote (init) is on screen BEFORE the passkey prompt:
    // its fee and percentage, and its total (+ the network fee estimate).
    await expect(review.getByTestId("quote-fee")).toHaveText("KSh 20", { timeout: 20_000 });
    await expect(review).toContainText("Fee (1.55%)");
    // The mock's network fee is 0, so the total is the backend's totalDeductedFiat.
    await expect(review.getByTestId("quote-total")).toHaveText("KSh 1,310");
    await expect(review).not.toContainText("0.3%");
    expect(state.requests.filter((r) => r.path.endsWith("/v1/offramps/init"))).toHaveLength(1);
    expect(state.submits.some((s) => s.path.endsWith("/v1/offramps/finalize"))).toBe(false);
    await review.getByRole("button", { name: "Approve KSh 1,310 with passkey" }).click();
    const receipt = page.getByTestId("receipt");
    await expect(receipt).toContainText("Payout submitted", { timeout: 20_000 });
    await expect(receipt).toContainText("KSh 1,290");
    await expect(receipt).toContainText("KSh 1,310");
    // One init for the whole review: the quote arriving doesn't re-quote.
    expect(state.requests.filter((r) => r.path.endsWith("/v1/offramps/init"))).toHaveLength(1);
    await expect(receipt).toContainText("TX123");

    const init = state.requests.find((r) => r.path.endsWith("/v1/offramps/init"));
    expect(init?.body).toMatchObject({ currency: "KES", token: "USDC" });
    expect(JSON.parse(init?.body.recipient)).toMatchObject({ accountIdentifier: "0700000000", institution: "Safaricom", type: "MOBILE" });
    expect(init?.body.beneficiaryId).toBeUndefined();
    expectBound(state.submits.find((s) => s.path.endsWith("/v1/offramps/finalize")), cred.credentialId);

    // Offer to save the recipient once the payout is in.
    await page.getByTestId("save-beneficiary").click();
    await page.getByLabel("Nickname").fill("Mum");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("beneficiary-saved")).toContainText("Saved as Mum");
    const saved = state.requests.find((r) => r.method === "POST" && r.path.endsWith("/v1/beneficiaries"));
    expect(saved?.body).toMatchObject({ label: "Mum", type: "mobile", currency: "KES", identifier: "0700000000", network: "Safaricom", country: "KE" });
  });

  test("payout to a saved beneficiary sends its beneficiaryId", async ({ page }) => {
    const state = newState();
    (state as any).beneficiaries = [{ id: "ben_mum", label: "Mum", type: "mobile", country: "KE", currency: "KES", network: "Safaricom", identifier: "0700000000", lastUsedAt: "2026-11-01T00:00:00Z", useCount: 4 }];
    await bootWallet(page, state, "/app/send?method=mobile");
    await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
    await page.getByTestId("saved-beneficiary").filter({ hasText: "Mum" }).click();
    await expect(page.getByPlaceholder("0712 345 678")).toHaveValue("0700000000");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Recipient gets").fill("1290");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Continue to review" }).click({ timeout: 20_000 });
    await page.getByRole("region", { name: "Review and confirm" }).getByRole("button", { name: /with passkey/ }).click({ timeout: 20_000 });
    await expect(page.getByTestId("receipt")).toContainText("Payout submitted", { timeout: 20_000 });
    const init = state.requests.find((r) => r.path.endsWith("/v1/offramps/init"));
    expect(init?.body.beneficiaryId).toBe("ben_mum");
    await expect(page.getByTestId("save-beneficiary")).toHaveCount(0);
  });

  test("console withdraw form: saved account → amount → review → passkey → receipt", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state, "/app/withdraw");

    // The saved account rides above the amount as a masked chip (mobile parity);
    // the full identifier is still asserted on the offramp init body below.
    await expect(page.getByTestId("withdraw-account-chip")).toContainText("•••• 0000", { timeout: 20_000 });
    await page.getByLabel("You receive").fill("1290");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByTestId("source-base-usdc")).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await page.getByRole("button", { name: "Continue to review" }).click();
    const review = page.getByRole("region", { name: "Review and confirm" });
    await expect(review).toContainText("Total deducted", { timeout: 20_000 });
    await review.getByRole("button", { name: /with passkey/ }).click();
    await expect(page.getByTestId("receipt")).toContainText("Withdrawal submitted", { timeout: 20_000 });

    const init = state.requests.find((r) => r.path.endsWith("/v1/offramps/init"));
    expect(JSON.parse(init?.body.recipient)).toMatchObject({ accountIdentifier: "0700000000", currency: "KES" });
    expectBound(state.submits.find((s) => s.path.endsWith("/v1/offramps/finalize")), cred.credentialId);
  });

  test("payout init refused below the minimum: backend message inline, no passkey, amount step blocks it", async ({ page }) => {
    const state = newState();
    state.failNext.set("/v1/offramps/init", {
      status: 400,
      body: { success: false, error: "The least you can send to this country is 1,500 KES", code: "AMOUNT_BELOW_MINIMUM", min: 1500, currency: "KES" },
    });
    await bootWallet(page, state, "/app/send?method=mobile");
    await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
    await page.getByRole("button", { name: "Safaricom" }).click();
    await page.getByPlaceholder("0712 345 678").fill("0700000000");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Recipient gets").fill("1290");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Continue to review" }).click({ timeout: 20_000 });
    const review = page.getByRole("region", { name: "Review and confirm" });
    await expect(review.getByTestId("quote-error")).toContainText("The least you can send to this country is 1,500 KES", { timeout: 20_000 });
    await expect(review.getByTestId("approve-payout")).toBeDisabled();
    await review.getByRole("button", { name: "Change amount" }).click();
    await expect(page.getByText("The least you can send to Kenya is KSh 1,500.")).toBeVisible();
    await expect(page.getByTestId("section-amount").getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
    expect(state.submits.some((s) => s.path.endsWith("/v1/offramps/finalize"))).toBe(false);
  });

  test("Ghana bank payout: live bank list (public, no api key), sent by bank code", async ({ page }) => {
    const state = newState({
      countries: [
        {
          country: "GH",
          currency: "GHS",
          name: "Ghana",
          phoneCode: "+233",
          rails: { mobile: ["MTN", "AirtelTigo", "Telecel"], bank: true },
          offrampActive: true,
          onrampActive: false,
          payoutProvider: "paycrest",
          offrampAssets: [
            { token: "USDC", chain: "BASE" },
            { token: "USDC", chain: "ARBITRUM" },
          ],
          limits: { min: 10, max: 6250 },
        },
      ],
      railBanks: { GHS: [{ name: "GCB Bank", code: "GCBLGHAC" }, { name: "Absa Bank Ghana", code: "BARCGHAC" }] },
    });
    await bootWallet(page, state, "/app/send?method=bank");
    await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
    await page.getByTestId("institution-picker").click({ timeout: 20_000 });
    await page.getByRole("combobox").fill("gcb");
    await page.getByRole("listbox").getByRole("option", { name: /GCB Bank/ }).click();
    await page.getByPlaceholder("1234567890").fill("1020304050");
    await page.getByPlaceholder("e.g., John Doe").fill("Ama Mensah");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    // Above the live max: blocked inline.
    await page.getByLabel("Recipient gets").fill("7000");
    await expect(page.getByText("The most you can send to Ghana right now is GH₵ 6,250.")).toBeVisible();
    await page.getByLabel("Recipient gets").fill("500");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByTestId("source-base-usdc")).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await expect(page.getByTestId("accepted-assets")).toHaveText("Ghana payouts accept USDC on Base or Arbitrum.");
    await page.getByRole("button", { name: "Continue to review" }).click();
    const review = page.getByRole("region", { name: "Review and confirm" });
    await expect(review.getByTestId("quote-fee")).toBeVisible({ timeout: 20_000 });
    await expect(review).toContainText("via GCB Bank");
    await review.getByTestId("approve-payout").click();
    await expect(page.getByTestId("receipt")).toContainText("Payout submitted", { timeout: 20_000 });

    const init = state.requests.find((r) => r.path.endsWith("/v1/offramps/init"));
    expect(init?.body).toMatchObject({ currency: "GHS", token: "USDC", chain: "base", localAmount: 500 });
    expect(JSON.parse(init?.body.recipient)).toMatchObject({
      type: "BANK",
      institution: "GCBLGHAC",
      bankCode: "GCBLGHAC",
      accountNumber: "1020304050",
      accountIdentifier: "1020304050",
      accountName: "Ama Mensah",
    });
    const banks = state.requests.find((r) => r.path.endsWith("/v1/rails/GHS/institutions"));
    expect(banks, "bank list fetched").toBeTruthy();
    expect(banks?.headers?.["x-api-key"]).toBeUndefined();
    expect(banks?.headers?.authorization).toBeUndefined();
  });

  test("Ghana payout when no balance is in an accepted asset: says which ones are accepted", async ({ page }) => {
    const state = newState({
      countries: [
        {
          country: "GH",
          currency: "GHS",
          name: "Ghana",
          phoneCode: "+233",
          rails: { mobile: ["MTN", "AirtelTigo", "Telecel"], bank: true },
          offrampActive: true,
          onrampActive: false,
          payoutProvider: "paycrest",
          offrampAssets: [{ token: "USDT", chain: "POLYGON" }],
        },
      ],
    });
    await bootWallet(page, state, "/app/send?method=mobile");
    await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
    await page.getByTestId("institution-picker").click({ timeout: 20_000 });
    await page.getByRole("listbox").getByRole("option", { name: /MTN/ }).click();
    await page.getByPlaceholder("024 123 4567").fill("024 123 4567");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Recipient gets").fill("100");
    // Only Base USDC is funded, and Ghana takes USDT on Polygon right now:
    // the amount step says so instead of a bare "more than your balance".
    await expect(page.getByText("Ghana payouts accept USDT on Polygon. You have none of those right now.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("section-amount").getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
    expect(state.requests.some((r) => r.path.endsWith("/v1/offramps/init"))).toBe(false);
  });

  test("Rwanda mobile money: 9-digit number check, MTN sent by name", async ({ page }) => {
    const state = newState({
      countries: [
        { country: "Rwanda", currency: "RWF", phoneCode: "250", rails: { mobile: ["MTN", "Airtel Money"], bank: false }, offrampActive: true, onrampActive: false, payoutProvider: "paycrest" },
      ],
    });
    await bootWallet(page, state, "/app/send?method=mobile");
    await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
    await page.getByTestId("institution-picker").click({ timeout: 20_000 });
    await page.getByRole("listbox").getByRole("option", { name: /MTN/ }).click();
    const phone = page.getByPlaceholder("0788 123 456");
    await phone.fill("0788 123");
    await expect(page.getByTestId("phone-error")).toHaveText("Enter a Rwanda mobile number, e.g. 0788 123 456");
    await expect(page.getByTestId("section-recipient").getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
    await phone.fill("0788 123 456");
    await expect(page.getByTestId("phone-error")).toHaveCount(0);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByLabel("Recipient gets")).toBeVisible();
    await expect(page.getByTestId("section-amount")).toContainText("FRw");
    await page.getByLabel("Recipient gets").fill("5000");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("button", { name: "Continue to review" }).click({ timeout: 20_000 });
    const review = page.getByRole("region", { name: "Review and confirm" });
    await expect(review.getByTestId("quote-fee")).toHaveText("FRw 78", { timeout: 20_000 });
    await review.getByTestId("approve-payout").click();
    await expect(page.getByTestId("receipt")).toContainText("Payout submitted", { timeout: 20_000 });
    const init = state.requests.find((r) => r.path.endsWith("/v1/offramps/init"));
    expect(init?.body).toMatchObject({ currency: "RWF", localAmount: 5000 });
    expect(JSON.parse(init?.body.recipient)).toMatchObject({ type: "MOBILE", institution: "MTN", accountIdentifier: "0788 123 456" });
  });

  // WalletConnect dapps (not the removed in-app swap UI) still send
  // arbitrary router calls; each is passkey-approved as a user op.
  test("arbitrary contract call (approve + router tx) is passkey-approved as a user op", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state);
    await page.waitForLoadState("networkidle");

    // Exactly what use-lifi-transaction hands to sendChainTx for a quote's
    // transactionRequest (approval tx first, then the swap).
    const res = await page.evaluate(async () => {
      const { sendChainTx } = (await import("/src/lib/nonCustodial.ts")) as any;
      const approve = await sendChainTx("BASE", {
        to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        value: "0",
        data: "0x095ea7b3" + "1".repeat(64) + "f".repeat(64),
        gasLimit: "100000",
        chainId: 8453,
      });
      const swap = await sendChainTx("BASE", {
        to: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE",
        value: "0",
        data: "0x4630a0d8deadbeef",
        gasLimit: "500000",
      });
      return { approve, swap };
    });
    expect(res.swap.hash).toBe("0xtxhash");
    const previews = state.requests.filter((r) => r.path.endsWith("/v1/wallet/user-operations/preview"));
    expect(previews).toHaveLength(2);
    expect(previews[1].body).toMatchObject({
      chain: "BASE",
      transactionData: { to: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE", data: "0x4630a0d8deadbeef", value: "0" },
    });
    // Gas is paid in the user's USDC on Base (they hold 100), not sponsored.
    previews.forEach((p) => expect(p.body.paymasterToken).toBe(BASE_USDC));
    const submits = state.submits.filter((s) => s.path.endsWith("submit-prepared"));
    expect(submits).toHaveLength(2);
    submits.forEach((s) => expectBound(s, cred.credentialId));
    expect(submits[0].expectedHash).not.toBe(submits[1].expectedHash);
  });

  test("bridge: /v1/bridge/transfers/preview → passkey → submit-prepared", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state);
    await page.waitForLoadState("networkidle");

    const res = await page.evaluate(async () => {
      const m = (await import("/src/hooks/data/use-bridge.tsx")) as any;
      return m.bridgeV3TwoPhase({ sourceChain: "BASE", destinationChain: "ARBITRUM", token: "USDC", amount: "10" });
    });
    expect(res).toMatchObject({ success: true, transactionHash: "0xtxhash", outputAmount: "9.9" });
    expect(state.requests.some((r) => r.path.endsWith("/bridge/execute"))).toBe(false);
    expectBound(state.submits.find((s) => s.path.endsWith("submit-prepared")), cred.credentialId);
  });

  test("offramp (pay / withdraw): init → passkey → finalize", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state);
    await page.waitForLoadState("networkidle");

    const res = await page.evaluate(async () => {
      const pay = (await import("/src/hooks/data/use-payment.tsx")) as any;
      const wd = (await import("/src/hooks/data/use-create-withdrawal-order.tsx")) as any;
      const recipient = JSON.stringify({ accountIdentifier: "0700000000", currency: "KES", type: "MOBILE" });
      const a = await pay.makePayment({ token: "USDC", amount: 10, currency: "KES", chain: "base", recipient });
      const b = await wd.createWithdrawalOrder({ token: "USDC", amount: 10, currency: "KES", chain: "base", recipient });
      return { a, b };
    });
    expect(res.a.order).toMatchObject({ id: "ord_1", transactionCode: "TX123" });
    expect(res.b.order).toMatchObject({ id: "ord_1" });
    const finals = state.submits.filter((s) => s.path.endsWith("/v1/offramps/finalize"));
    expect(finals).toHaveLength(2);
    finals.forEach((s) => expectBound(s, cred.credentialId));
    const fin = state.requests.find((r) => r.path.endsWith("/v1/offramps/finalize"));
    expect(fin?.body).toMatchObject({ orderId: "ord_1" });
  });

  test("409 PASSKEY_SETUP_REQUIRED opens the setup gate; 400 INVALID_PASSKEY_SIGNATURE is explained", async ({ page }) => {
    const state = newState();
    await bootWallet(page, state);
    await page.waitForLoadState("networkidle");

    state.failNext.set("/v1/transactions/preview", { status: 409, body: { error: "PASSKEY_SETUP_REQUIRED" } });
    const err1 = await page.evaluate(async () => {
      const m = (await import("/src/hooks/wallet/use-send-transaction.tsx")) as any;
      try {
        await m.commitTransaction({ recipient: "0xdead", amount: "1", token: "USDC", chain: "BASE" });
        return null;
      } catch (e: any) {
        return { message: e.message, code: e.code, status: e.status };
      }
    });
    expect(err1).toMatchObject({ code: "PASSKEY_SETUP_REQUIRED", status: 409 });
    await expect(page.getByRole("dialog", { name: "Secure your wallet with a passkey" })).toBeVisible();

    await page.reload();
    state.failNext.set("/v1/wallet/user-operations/submit-prepared", {
      status: 400,
      body: { error: "INVALID_PASSKEY_SIGNATURE" },
    });
    const err2 = await page.evaluate(async () => {
      const { sendChainTx } = (await import("/src/lib/nonCustodial.ts")) as any;
      try {
        await sendChainTx("BASE", { to: "0xdead", data: "0x" });
        return null;
      } catch (e: any) {
        return { message: e.message, code: e.code };
      }
    });
    expect(err2?.code).toBe("INVALID_PASSKEY_SIGNATURE");
    expect(err2?.message).toMatch(/passkey couldn't approve/);
  });
});

// ─── trusted devices ─────────────────────────────────────────────────

test.describe("devices", () => {
  test("approve a pending device from this one with the passkey", async ({ page }) => {
    const state = newState();
    state.devices.push({ id: "dev_pixel", label: "Chrome on Android", platform: "android", status: "pending", createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString() });
    await bootWallet(page, state, "/app/settings/devices");
    const row = page.getByTestId("device-row").filter({ hasText: "Chrome on Android" });
    await expect(row).toHaveAttribute("data-status", "pending", { timeout: 20_000 });
    await hold(page, row.getByTestId("approve-device"));
    await expect(row).toHaveAttribute("data-status", "trusted", { timeout: 20_000 });
    const challenge = state.requests.find((r) => r.path.endsWith("/v1/devices/dev_pixel/approve/challenge"));
    expect(challenge?.headers?.["x-rift-device"]).toMatch(/^dev_this\.\d{10}\.[A-Za-z0-9_-]+$/);
    const approve = state.requests.find((r) => r.path.endsWith("/v1/devices/dev_pixel/approve"));
    expect(approve?.body.challengeId).toBeTruthy();
    expect(approve?.body.authProof?.client_data_json_b64).toBeTruthy();
    expect(approve?.headers?.["x-rift-device"]).toMatch(/^dev_this\./);
  });
});

// ─── statements ──────────────────────────────────────────────────────

test.describe("statements", () => {
  test("download: challenge → passkey over hashToSign → file", async ({ page }) => {
    const state = newState();
    const { cred } = await bootWallet(page, state, "/app/settings");
    await page.getByRole("button", { name: /^Statements/ }).click({ timeout: 20_000 });
    const sheet = page.getByTestId("statement-sheet");
    await sheet.getByRole("radio", { name: "CSV" }).click();
    const download = page.waitForEvent("download");
    await sheet.getByTestId("statement-submit").click();
    expect((await download).suggestedFilename()).toMatch(/^rift-statement-.*\.csv$/);
    await expect(page.getByTestId("statement-done")).toContainText("Statement downloaded");
    const post = state.requests.find((r) => r.method === "POST" && r.path.endsWith("/v1/statements"));
    expect(post?.body).toMatchObject({ format: "csv", delivery: "download" });
    expect(post?.body.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expectBound(state.submits.find((s) => s.path.endsWith("/v1/statements")), cred.credentialId);
  });

  test("email delivery from Activity shows where it was sent", async ({ page }) => {
    const state = newState();
    await bootWallet(page, state, "/app/payments");
    await page.getByTestId("open-statement").click({ timeout: 20_000 });
    const sheet = page.getByTestId("statement-sheet");
    await sheet.getByRole("button", { name: "Last 90 days" }).click();
    await sheet.getByRole("radio", { name: "Email" }).click();
    await sheet.getByTestId("statement-submit").click();
    await expect(page.getByTestId("statement-done")).toContainText("t***@example.com", { timeout: 20_000 });
    const post = state.requests.find((r) => r.method === "POST" && r.path.endsWith("/v1/statements"));
    expect(post?.body).toMatchObject({ format: "pdf", delivery: "email" });
  });
});

// ─── WalletConnect ───────────────────────────────────────────────────

test.describe("WalletConnect", () => {
  test("personal_sign and eth_sendTransaction are approved with a passkey", async ({ page }) => {
    const state = newState({
      wcRequests: [
        {
          id: 1,
          topic: "t1",
          method: "personal_sign",
          params: ["0x48656c6c6f", WALLET],
          peerName: "Uniswap",
          chainId: 8453,
          smartWalletAddress: WALLET,
          createdAt: new Date().toISOString(),
        },
        {
          id: 2,
          topic: "t1",
          method: "eth_sendTransaction",
          params: [{ from: WALLET, to: "0x000000000000000000000000000000000000dEaD", value: "0x0", data: "0x" }],
          peerName: "Uniswap",
          chainId: 8453,
          smartWalletAddress: WALLET,
          createdAt: new Date().toISOString(),
        },
      ],
    });
    const { cred } = await bootWallet(page, state, "/app/walletconnect");

    for (const label of ["sign message", "send transaction"]) {
      const modal = page.locator("div.fixed", { hasText: "Transaction request" }).last();
      await expect(modal).toContainText(`Uniswap wants to ${label}`, { timeout: 20_000 });
      // On phones the actions stay on screen (not under the tab bar or cut off).
      await expect(modal.getByRole("button", { name: /Hold to approve/ })).toBeInViewport({ ratio: 1 });
      await expect(modal.getByRole("button", { name: "Reject" })).toBeInViewport({ ratio: 1 });
      if (label === "send transaction") await expect(page.getByTestId("wc-request-to")).toContainText("0x000000000000000000000000000000000000dEaD");
      await hold(page, modal.getByRole("button", { name: /Hold to approve/ }));
      await expect(page.getByText(`Uniswap wants to ${label}`)).toHaveCount(0, { timeout: 20_000 });
    }

    const approves = state.submits.filter((s) => /walletconnect\/requests\/\d+\/approve$/.test(s.path));
    expect(approves.map((a) => a.path.match(/requests\/(\d+)/)![1])).toEqual(["1", "2"]);
    approves.forEach((a) => expectBound(a, cred.credentialId));
    // ticketId from the preview is sent back with the proof.
    const bodies = state.requests.filter((r) => /\/approve$/.test(r.path)).map((r) => r.body);
    expect(bodies.every((b) => typeof b.ticketId === "string" && b.authProof?.kind === "passkey")).toBe(true);
    // eth_sendTransaction pays gas in USDC on Base; personal_sign needs no gas.
    const previewBodies = state.requests.filter((r) => /walletconnect\/requests\/\d+\/preview$/.test(r.path));
    expect(previewBodies.find((r) => r.path.includes("/requests/2/"))?.body).toMatchObject({ paymasterToken: BASE_USDC });
    expect(previewBodies.find((r) => r.path.includes("/requests/1/"))?.body?.paymasterToken).toBeUndefined();
  });

  test("swap (Advanced) and generic calls fall back to sponsored gas without stablecoins", async ({ page }) => {
    const state = newState();
    await bootWallet(page, state);
    await page.waitForLoadState("networkidle");
    // Arbitrum: the mock wallet holds no USDC/USDT there → no paymasterToken.
    await page.evaluate(async () => {
      const { sendChainTx } = (await import("/src/lib/nonCustodial.ts")) as any;
      await sendChainTx("ARBITRUM", { to: "0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE", data: "0x", value: "0" });
    });
    const preview = state.requests.filter((r) => r.path.endsWith("/v1/wallet/user-operations/preview")).at(-1);
    expect(preview?.body.chain).toBe("ARBITRUM");
    expect(preview?.body.paymasterToken).toBeUndefined();
  });
});

// ─── approvals (spec §2d) ────────────────────────────────────────────

function approval(id: string) {
  return {
    id,
    status: "pending",
    summary: { title: "Send 25 USDC", amount: "25", token: "USDC", recipient: "0x000000000000000000000000000000000000dEaD", createdVia: "api" },
    chainId: 8453,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  };
}

test.describe("approval requests", () => {
  test("/approve/:id → approve with passkey", async ({ page }) => {
    const state = newState({ approvals: [approval("apr_1")] });
    const { cred } = await bootWallet(page, state, "/approve/apr_1");

    await expect(page.getByRole("heading", { name: "Send 25 USDC" })).toBeVisible({ timeout: 20_000 });
    const summary = page.getByTestId("approval-summary");
    await expect(summary).toContainText("25 USDC");
    await expect(summary).toContainText("Base");
    await hold(page, page.getByTestId("approval-approve"));
    await expect(page.getByRole("heading", { name: "Approved" })).toBeVisible({ timeout: 20_000 });

    expect(state.requests.some((r) => r.path.endsWith("/v1/approvals/apr_1/preview"))).toBe(true);
    expectBound(state.submits.find((s) => s.path.endsWith("/v1/approvals/apr_1/approve")), cred.credentialId);
    expect(state.approvals[0].status).toBe("approved");
  });

  test("/approve/:id → reject; inbox lists pending requests", async ({ page }) => {
    const state = newState({ approvals: [approval("apr_2"), approval("apr_3")] });
    await bootWallet(page, state, "/app");

    // Inbox nudge in the shell → inbox → open one → reject.
    await page.getByTestId("handle-prompt-later").click();
    await page.getByTestId("pending-approvals-banner").click();
    await expect(page).toHaveURL(/\/app\/approvals$/);
    await page.getByRole("button", { name: /Send 25 USDC/ }).first().click();
    await page.getByRole("button", { name: "Reject" }).click();
    await expect(page.getByRole("heading", { name: "Rejected" })).toBeVisible({ timeout: 20_000 });
    expect(state.requests.some((r) => r.path.endsWith("/v1/approvals/apr_2/reject"))).toBe(true);
    expect(state.submits.filter((s) => s.path.includes("/v1/approvals/"))).toHaveLength(0);
  });

  test("/approve/:id while logged out goes through login first", async ({ page }) => {
    const state = newState({ approvals: [approval("apr_4")] });
    await installPasskeyBackend(page, state);
    await page.goto("/approve/apr_4");
    await expect(page).toHaveURL(/\/auth/);
    expect(await page.evaluate(() => localStorage.getItem("rift_post_login_redirect"))).toBe("/approve/apr_4");
  });
});

// ─── Settings → Security → Passkeys ──────────────────────────────────

test.describe("passkeys settings", () => {
  test("add a second passkey: new credential approved by the existing one on every deployed chain", async ({ page }) => {
    const state = newState({ deployedChains: [8453, 137], excludeExisting: false });
    const { cred } = await bootWallet(page, state, "/app/profile/security/passkeys");

    await expect(page.getByTestId("single-passkey-warning")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Add a passkey" }).click();
    await expect(page.getByText("Passkey added")).toBeVisible({ timeout: 20_000 });

    expect(state.attestations).toHaveLength(1);
    const newCredId = state.attestations[0].attestation.cred_id_b64;
    expect(newCredId).not.toBe(cred.credentialId);
    // Adding to a passkey wallet is co-signed by the existing passkey: no code.
    const post = setupPosts(state)[0].body;
    expect(post.otpCode).toBeUndefined();
    expect(post.email).toBeUndefined();
    expect(post.phoneNumber).toBeUndefined();
    expect(codeSends(state)).toHaveLength(0);
    expectPossession(state, 1);
    expect(state.confirmBodies).toHaveLength(1);
    expect(state.confirmBodies[0].credentialId).toBe(newCredId);
    const sigs = state.submits.filter((s) => s.path.endsWith("/v1/wallet/passkeys/confirm"));
    expect(sigs).toHaveLength(2); // one per deployed chain
    sigs.forEach((s) => expectBound(s, cred.credentialId)); // signed by the EXISTING passkey
    await expect(page.getByTestId("passkey-row")).toHaveCount(2);
    await expect(page.getByTestId("single-passkey-warning")).toHaveCount(0);
  });

  test("remove a passkey: approved by a remaining passkey", async ({ page }) => {
    const state = newState({ deployedChains: [8453] });
    const auth = await attachVirtualAuthenticator(page);
    const keep = await seedCredential(auth, state, "MacBook");
    const drop = await seedCredential(auth, state, "Old phone");
    await installPasskeyBackend(page, state);
    await seedSession(page);
    await page.goto("/app/profile/security/passkeys", { waitUntil: "domcontentloaded", timeout: 90_000 });

    await page.getByRole("button", { name: "Remove Old phone" }).click({ timeout: 20_000 });
    await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("Passkey removed")).toBeVisible({ timeout: 20_000 });

    expect(state.requests.some((r) => r.method === "DELETE" && r.path.endsWith(`/v1/wallet/passkeys/${drop.id}`))).toBe(true);
    const sigs = state.submits.filter((s) => s.path.endsWith(`/${drop.id}/confirm-removal`));
    expect(sigs).toHaveLength(1);
    expectBound(sigs[0], keep.credentialId);
    await expect(page.getByTestId("passkey-row")).toHaveCount(1);
  });

  test("the last passkey can't be removed (UI refusal + backend 409 LAST_PASSKEY)", async ({ page }) => {
    const state = newState();
    const auth = await attachVirtualAuthenticator(page);
    const only = await seedCredential(auth, state, "MacBook");
    await installPasskeyBackend(page, state);
    await seedSession(page);
    await page.goto("/app/profile/security/passkeys", { waitUntil: "domcontentloaded", timeout: 90_000 });

    await expect(page.getByTestId("single-passkey-warning")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Remove MacBook" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Can't remove your only passkey");
    await expect(dialog.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "OK" }).click();
    expect(state.requests.some((r) => r.method === "DELETE")).toBe(false);

    // Server is the authority: if it refuses, the user sees why.
    await seedCredential(auth, state, "Tablet");
    await page.reload();
    await expect(page.getByTestId("passkey-row")).toHaveCount(2, { timeout: 20_000 });
    state.failNext.set(`/v1/wallet/passkeys/${only.id}`, { status: 409, body: { error: "LAST_PASSKEY" } });
    await page.getByRole("button", { name: "Remove MacBook" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("You can't remove your only passkey. Add another passkey first.")).toBeVisible();
    expect(state.passkeys).toHaveLength(2);
  });
});
