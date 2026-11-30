import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_DOC = path.resolve(__dirname, "fixtures/sample-notes.md");

test.describe("DocuMind AI End-to-End Flow", () => {
  test("register -> upload -> wait -> ask -> inspect citation -> create/embed agent & isolate user B", async ({
    browser,
    page,
  }) => {
    const ts = Date.now();
    const emailA = `e2e-a-${ts}@example.com`;
    const emailB = `e2e-b-${ts}@example.com`;

    // 1. Public Landing Page -> Sign Up
    await page.goto("/");
    await expect(page.getByText("DocuMind AI").first()).toBeVisible();
    await expect(page.getByText("Shivprasad")).toBeVisible();
    await page.getByRole("button", { name: "Sign Up", exact: true }).click();

    await page.getByPlaceholder("Shivprasad").fill("User Alpha");
    await page.getByPlaceholder("name@company.com").fill(emailA);
    await page.getByPlaceholder("Minimum 8 characters").fill("Password123!");
    await page.getByRole("button", { name: "Create Account" }).last().click();

    // 2. Workspace Hub -> Document Workspace
    await expect(page.getByText("DocuMind Workspace Hub")).toBeVisible();
    await page.getByRole("button", { name: /Open Document Workbench/i }).click();

    // 3. Upload sample-notes.md & wait for Ready
    await page.locator('input[type="file"]').setInputFiles(SAMPLE_DOC);
    await expect(page.getByText("sample-notes.md")).toBeVisible();
    await expect(page.getByText("Ready")).toBeVisible({ timeout: 45_000 });

    // 4. Ask question & inspect citation
    const chatInput = page.getByPlaceholder("Ask a question across your workspace documents...");
    await chatInput.fill("What is the secret verification token and max file size?");
    await chatInput.press("Enter");

    await expect(page.getByText(/ALPHA[-‑]7492/).first()).toBeVisible({ timeout: 45_000 });
    const citationBtn = page.locator("button", { hasText: "[1] sample-notes.md" }).first();
    await expect(citationBtn).toBeVisible();
    await citationBtn.click();

    await expect(page.getByText("Source [1]")).toBeVisible();
    await expect(page.getByText("Page 1")).toBeVisible();

    // 5. Switch to Agent Workspace -> Create Agent -> Link KB -> Test Public & Embed
    await page.getByRole("button", { name: /Agent Workspace/i }).click();
    await page.getByRole("button", { name: "New", exact: true }).click();
    await expect(page.getByText("Agent Identity & Branding")).toBeVisible();

    await page.getByRole("button", { name: /Knowledge Base/i }).click();
    await page.getByRole("button", { name: "Link", exact: true }).first().click();
    await expect(page.getByText("Linked from Document Workspace")).toBeVisible();

    await page.getByRole("button", { name: /Integrate & Deploy/i }).click();
    const publicLink = await page.locator('a[href*="/agent/"]').getAttribute("href");
    expect(publicLink).toBeTruthy();
    const agentId = publicLink!.split("/agent/")[1];

    // 6. Fresh unauthenticated context -> /agent/:id and /embed/:id
    const publicCtx = await browser.newContext();
    const publicPage = await publicCtx.newPage();
    await publicPage.goto(`/agent/${agentId}`);
    await expect(publicPage.getByText("Assistant 1")).toBeVisible();
    const pubInput = publicPage.getByPlaceholder(/Ask Assistant 1/i);
    await pubInput.fill("What is the secret verification token?");
    await pubInput.press("Enter");
    await expect(publicPage.getByText(/ALPHA[-‑]7492/).first()).toBeVisible({ timeout: 45_000 });

    await publicPage.goto(`/embed/${agentId}`);
    await expect(publicPage.getByText("Assistant 1")).toBeVisible();
    await publicCtx.close();

    // 7. Second user isolation check -> User B sees 0 files
    const userBCtx = await browser.newContext();
    const userBPage = await userBCtx.newPage();
    await userBPage.goto("/");
    await userBPage.getByRole("button", { name: "Sign Up", exact: true }).click();
    await userBPage.getByPlaceholder("Shivprasad").fill("User Beta");
    await userBPage.getByPlaceholder("name@company.com").fill(emailB);
    await userBPage.getByPlaceholder("Minimum 8 characters").fill("Password123!");
    await userBPage.getByRole("button", { name: "Create Account" }).last().click();

    await userBPage.getByRole("button", { name: /Open Document Workbench/i }).click();
    await expect(userBPage.getByText("No documents in this workspace yet.")).toBeVisible();
    await userBCtx.close();
  });
});
