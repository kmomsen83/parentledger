import { test, expect } from "@playwright/test";

test.describe("ParentLedger Ad Studio critical path", () => {
  test("signs in, creates project, edits, voice, mock render flow", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByText("Access is invitation-only")).toBeVisible();
    await expect(page.getByText("Create Account")).toHaveCount(0);

    await page.getByLabel("Email").fill("admin@parentledger.local");
    await page.getByLabel("Password").fill("AdStudioDev123!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("ParentLedger Ad Studio")).toBeVisible();

    await page.goto("/create");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("button", { name: "Generate 5 concepts" }).click();
    await expect(page.getByText("Choose a concept")).toBeVisible({ timeout: 30000 });

    await page.getByRole("button", { name: "Select" }).first().click();
    await expect(page.getByText("Script editor")).toBeVisible();
    await page.getByRole("button", { name: "Generate voiceover" }).click();
    await expect(page.getByText(/VO|Voiceover|voiceover/i)).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("Preview")).toBeVisible();

    await page.getByRole("button", { name: "Render MP4" }).click();
    await expect(page.getByText(/QUEUED|PREPARING|RENDERING|COMPLETED|Render status/i).first()).toBeVisible({
      timeout: 15000,
    });

    await page.getByRole("button", { name: "Copy caption" }).click();
    await page.getByRole("button", { name: "Copy hashtags" }).click();
  });
});
