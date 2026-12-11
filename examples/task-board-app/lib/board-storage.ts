import { priorities, statuses, type Task } from "./tasks";

export const boardStorageKey = "task-board-v1";

export function readStoredTasks(value: string | null): Task[] | undefined {
  if (value === null) return;
  try {
    const tasks: unknown = JSON.parse(value);
    if (Array.isArray(tasks) && tasks.every(isTask) && new Set(tasks.map((task) => task.id)).size === tasks.length) {
      return tasks;
    }
  } catch {
    // A damaged snapshot falls back to the starter board.
  }
}

function isTask(value: unknown): value is Task {
  if (!value || typeof value !== "object") return false;
  const task = value as Partial<Task>;
  return typeof task.id === "string" && typeof task.title === "string" &&
    priorities.some((priority) => priority === task.priority) &&
    statuses.some((status) => status === task.status);
}
