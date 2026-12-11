import Link from "next/link";

export default function GuidePage() {
  return (
    <main className="shell content">
      <div className="intro"><h1>Board rules</h1></div>
      <dl className="rules">
        <div><dt>Task titles</dt><dd>Titles use 3 to 60 characters after trimming. Duplicates are rejected regardless of capitalization.</dd></div>
        <div><dt>Progress</dt><dd>New tasks start in To do. Start moves a task to In progress. Complete moves it to Done. Reopen moves it back to To do.</dd></div>
        <div><dt>Search and priority</dt><dd>Search matches any part of a title, ignoring case and surrounding spaces. The priority filter narrows those results. The board sorts each column by priority, then by title.</dd></div>
        <div><dt>Saved board</dt><dd>Tasks stay in this browser between visits. If the saved data is unreadable, the board loads its starter tasks.</dd></div>
      </dl>
      <Link href="/">Back to board</Link>
    </main>
  );
}
