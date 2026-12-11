"use client";

import { useEffect, useState, type FormEvent } from "react";
import { boardStorageKey, readStoredTasks } from "../lib/board-storage";
import { advanceTask, filterTasks, priorities, statuses, validateTaskTitle, type Priority, type Task } from "../lib/tasks";

const starterTasks: Task[] = [
  { id: "brief", title: "Write the project brief", priority: "High", status: "To do" },
  { id: "notes", title: "Collect meeting notes", priority: "Low", status: "To do" },
  { id: "review", title: "Review the onboarding checklist", priority: "Normal", status: "In progress" },
  { id: "schedule", title: "Schedule the kickoff", priority: "High", status: "Done" },
];

const taskAction = { "To do": "Start", "In progress": "Complete", Done: "Reopen" };

export function TaskBoard() {
  const [tasks, setTasks] = useState(starterTasks);
  const [ready, setReady] = useState(false);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<Priority>("Normal");
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState<Priority | "All">("All");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const saved = readStoredTasks(window.localStorage.getItem(boardStorageKey));
      if (saved) setTasks(saved);
    } catch {
      // The board can still be used when storage is unavailable.
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(boardStorageKey, JSON.stringify(tasks));
    } catch {
      // Keep the current board usable if the browser blocks persistence.
    }
  }, [ready, tasks]);

  function addTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateTaskTitle(title, tasks);
    if (result.error !== undefined) {
      setError(result.error);
      return;
    }
    const task: Task = { id: crypto.randomUUID(), title: result.title, priority, status: "To do" };
    setTasks((current) => [...current, task]);
    setTitle("");
    setPriority("Normal");
    setError("");
  }

  const visible = filterTasks(tasks, query, priorityFilter);
  return (
    <>
      <form className="new-task" aria-label="Add a task" onSubmit={addTask}>
        <div>
          <label htmlFor="task-title">Task title</label>
          <input id="task-title" value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }}
            placeholder="e.g. Review the launch checklist" aria-invalid={Boolean(error)} aria-describedby={error ? "title-error" : undefined} />
          {error && <p className="error" id="title-error" role="alert">{error}</p>}
        </div>
        <div>
          <label htmlFor="task-priority">Priority</label>
          <select id="task-priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>
            {priorities.map((option) => <option key={option}>{option}</option>)}
          </select>
        </div>
        <button type="submit" disabled={!ready}>Add task</button>
      </form>
      <div className="filters">
        <div>
          <label htmlFor="task-search">Search tasks</label>
          <input type="search" id="task-search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div>
          <label htmlFor="priority-filter">Filter by priority</label>
          <select id="priority-filter" value={priorityFilter}
            onChange={(event) => setPriorityFilter(event.target.value as Priority | "All")}>
            <option value="All">All priorities</option>
            {priorities.map((option) => <option key={option}>{option}</option>)}
          </select>
        </div>
        <p role="status">{visible.length} of {tasks.length} tasks shown</p>
      </div>
      <div className="board">
        {statuses.map((status, index) => {
          const column = visible.filter((task) => task.status === status);
          const heading = `column-${index}`;
          return (
            <section className="column" key={status} aria-labelledby={heading}>
              <div className="column-heading"><h2 id={heading}>{status}</h2><span>{column.length}</span></div>
              {column.length === 0 ? <p className="empty">No matching tasks.</p> : (
                <ul>
                  {column.map((task) => (
                    <li key={task.id} className="task">
                      <span className="priority" data-priority={task.priority}>{task.priority} priority</span>
                      <h3>{task.title}</h3>
                      <button type="button" className="task-action" disabled={!ready}
                        aria-label={`${taskAction[status]} ${task.title}`}
                        onClick={() => setTasks((current) => advanceTask(current, task.id))}>
                        {taskAction[status]}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
