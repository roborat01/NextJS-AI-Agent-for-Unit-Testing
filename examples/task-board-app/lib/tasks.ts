export const statuses = ["To do", "In progress", "Done"] as const;
export const priorities = ["Low", "Normal", "High"] as const;

export type Status = (typeof statuses)[number];
export type Priority = (typeof priorities)[number];
export type Task = { id: string; title: string; priority: Priority; status: Status };

const nextStatus: Record<Status, Status> = {
  "To do": "In progress",
  "In progress": "Done",
  Done: "To do",
};

export function validateTaskTitle(input: string, tasks: readonly Task[]) {
  const title = input.trim();
  if (title.length < 3) return { error: "Enter at least 3 characters." } as const;
  if (title.length > 60) return { error: "Use 60 characters or fewer." } as const;
  if (tasks.some((task) => task.title.toLowerCase() === title.toLowerCase())) {
    return { error: "A task with that title already exists." } as const;
  }
  return { title } as const;
}

export function advanceTask(tasks: readonly Task[], id: string): Task[] {
  return tasks.map((task) => task.id === id ? { ...task, status: nextStatus[task.status] } : task);
}

export function filterTasks(tasks: readonly Task[], query: string, priority: Priority | "All"): Task[] {
  const search = query.trim().toLowerCase();
  return tasks.filter((task) =>
    (priority === "All" || task.priority === priority) && task.title.toLowerCase().includes(search)
  ).sort((left, right) =>
    priorities.indexOf(right.priority) - priorities.indexOf(left.priority) || left.title.localeCompare(right.title)
  );
}
