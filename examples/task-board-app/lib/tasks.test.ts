import { describe, expect, it } from "vitest";
import { advanceTask, validateTaskTitle, type Task } from "./tasks";

const tasks: Task[] = [{ id: "brief", title: "Write the brief", priority: "High", status: "To do" }];

describe("validateTaskTitle", () => {
  it("returns a trimmed title", () => {
    expect(validateTaskTitle("  Send the brief  ", tasks)).toEqual({ title: "Send the brief" });
  });

  it("rejects titles that are too short after trimming", () => {
    expect(validateTaskTitle("  Hi  ", tasks)).toEqual({ error: "Enter at least 3 characters." });
  });
});

it("starts the selected task without mutating the original", () => {
  expect(advanceTask(tasks, "brief")).toEqual([{ ...tasks[0], status: "In progress" }]);
  expect(tasks[0].status).toBe("To do");
});
