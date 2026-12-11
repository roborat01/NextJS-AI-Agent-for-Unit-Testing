import { TaskBoard } from "./task-board";

export default function BoardPage() {
  return (
    <main className="shell content">
      <div className="intro">
        <h1>Work board</h1>
        <p>Add tasks, set priorities, and move work through each stage.</p>
      </div>
      <TaskBoard />
    </main>
  );
}
