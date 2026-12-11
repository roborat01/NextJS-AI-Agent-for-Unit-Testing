import { expect, test } from "@playwright/test";

test("adds a high-priority task and restores it after reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Task title" }).fill("Prepare the demo");
  await page.getByRole("combobox", { name: "Priority", exact: true }).selectOption("High");
  await page.getByRole("button", { name: "Add task" }).click();

  const backlog = page.getByRole("region", { name: "To do" });
  const task = backlog.getByRole("listitem").filter({ hasText: "Prepare the demo" });
  await expect(task.getByText("High priority")).toBeVisible();
  await page.reload();
  await expect(task.getByRole("heading", { name: "Prepare the demo" })).toBeVisible();
  await expect(task.getByText("High priority")).toBeVisible();
});

test("combines priority and case-insensitive title search", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("combobox", { name: "Filter by priority" }).selectOption("High");
  await page.getByRole("searchbox", { name: "Search tasks" }).fill("  KICKOFF  ");

  await expect(page.getByRole("heading", { name: "Schedule the kickoff" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Write the project brief" })).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveText("1 of 4 tasks shown");
});
