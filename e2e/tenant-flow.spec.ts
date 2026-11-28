import { expect, test } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Full tenant journey: account → organization → client → invoice → send →
 * share link → public page → PDF → revoke.
 *
 * The account is created through the Auth admin API with a run-unique email:
 * local Supabase has email confirmations enabled in CI, and the UI signup
 * would dead-end on an inbox nobody reads. Everything after sign-in goes
 * through the real UI and the real server actions, so the create-org path
 * (INSERT without RETURNING, Phase 5 lesson) is covered end to end.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SECRET_KEY; without them the
 * spec skips instead of pretending to pass.
 */

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const email = `e2e.${runId}@test.example`;
const password = `E2e-${runId}-password`;
const orgName = `E2E Studio ${runId}`;
const clientName = `E2E Client ${runId}`;
const invoiceLine = `Brand identity ${runId}`;

function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const admin = serviceClient();
let userId: string | null = null;
let orgId: string | null = null;

test.describe("tenant journey", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(120_000);

  test.skip(!admin, "needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY");

  test.beforeAll(async () => {
    if (!admin) return;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error) throw new Error(`createUser failed: ${error.message}`);
    userId = data.user.id;
  });

  test.afterAll(async () => {
    if (!admin) return;
    // Best-effort cleanup so a hosted run leaves no demo rows behind. A
    // failure here must not turn a green journey red.
    try {
      if (!orgId) {
        const { data } = await admin
          .from("organizations")
          .select("id")
          .eq("name", orgName)
          .maybeSingle();
        orgId = data?.id ?? null;
      }
      if (orgId) await admin.from("organizations").delete().eq("id", orgId);
      if (userId) await admin.auth.admin.deleteUser(userId);
    } catch (error) {
      console.warn("e2e cleanup skipped:", error instanceof Error ? error.message : error);
    }
  });

  test("create org, client, invoice, share it and download the PDF", async ({
    page,
    browser,
  }) => {
    // Sign in as the confirmed admin-created account.
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();

    // No organization yet → onboarding. Creating one must land on its
    // dashboard (this is the path that used to fail with 42501).
    await expect(page).toHaveURL(/\/app$/);
    await expect(
      page.getByRole("heading", { name: "Create your organization" }),
    ).toBeVisible();
    await page.getByLabel("Organization name").fill(orgName);
    await page.getByRole("button", { name: "Create organization" }).click();
    await expect(page).toHaveURL(/\/app\/e2e-studio-/);
    await expect(page.getByRole("heading", { name: orgName })).toBeVisible();
    await expect(page.getByText("Signed in as owner")).toBeVisible();

    const orgPath = new URL(page.url()).pathname;

    // Client.
    await page.goto(`${orgPath}/clients/new`);
    await page.getByLabel("Name").fill(clientName);
    await page.getByLabel("Email").fill(`billing.${runId}@test.example`);
    await page.getByLabel("Address").fill("12 Rue des Tests\nCasablanca");
    await page.getByRole("button", { name: "Create client" }).click();
    await expect(page).toHaveURL(new RegExp(`${orgPath}/clients$`));
    await expect(page.getByText(clientName)).toBeVisible();

    // Draft invoice: 2 × 125.50 = 251.00, 20% tax = 50.20, total 301.20.
    await page.goto(`${orgPath}/invoices/new`);
    await page.getByLabel("Client").selectOption({ label: clientName });
    await page.getByLabel("Tax rate %").fill("20");
    await page.getByPlaceholder("Description").fill(invoiceLine);
    await page.getByPlaceholder("Qty").fill("2");
    await page.getByPlaceholder("Unit price").fill("125.50");
    await page.getByRole("button", { name: "Create draft" }).click();

    await expect(page).toHaveURL(new RegExp(`${orgPath}/invoices/[0-9a-f-]{36}$`));
    await expect(page.getByRole("heading", { name: "Draft invoice" })).toBeVisible();

    // Send: the DB allocates the first gap-free number of the year.
    await page.getByRole("button", { name: "Send invoice" }).click();
    const numberHeading = page.getByRole("heading", { name: /^INV-\d{4}-\d{4,}$/ });
    await expect(numberHeading).toBeVisible();
    const invoiceNumber = (await numberHeading.textContent()) ?? "";
    await expect(page.getByText("sent", { exact: true })).toBeVisible();

    // Share link: raw token is shown exactly once.
    await page.getByRole("button", { name: "Create share link" }).click();
    const shareInput = page.getByLabel("Share link");
    await expect(shareInput).toBeVisible();
    const shareUrl = await shareInput.inputValue();
    expect(shareUrl).toMatch(/\/share\/[A-Za-z0-9_-]{43}$/);

    // Public page in a clean, cookie-less context: no account required.
    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    await publicPage.goto(shareUrl);
    await expect(publicPage.getByRole("heading", { name: invoiceNumber })).toBeVisible();
    await expect(publicPage.getByText(orgName).first()).toBeVisible();
    await expect(publicPage.getByText(clientName).first()).toBeVisible();
    await expect(publicPage.getByText("301.20 MAD")).toBeVisible();
    await expect(publicPage.getByText("Brand identity", { exact: false })).toBeVisible();

    // PDF through the session-gated route: magic bytes prove a real PDF.
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download PDF" }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    if (!stream) throw new Error("PDF download produced no stream");
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const pdf = Buffer.concat(chunks);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(download.suggestedFilename()).toBe(`Facturio-${invoiceNumber}.pdf`);

    // Revocation is immediate for the public reader.
    await page.getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByText(/Live link/)).toHaveCount(0);
    const revoked = await publicPage.goto(shareUrl);
    expect(revoked?.status()).toBe(404);

    await publicContext.close();

    // The admin surface is closed to a plain tenant owner.
    const adminResponse = await page.goto("/admin");
    expect(adminResponse?.status()).toBe(404);
  });
});
