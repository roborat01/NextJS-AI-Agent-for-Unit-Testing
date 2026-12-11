import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./style.css";

export const metadata: Metadata = {
  title: "Task Board",
  description: "A small board for tracking work.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <div className="shell topbar-inner">
            <Link className="brand" href="/">Task Board</Link>
            <nav aria-label="Main navigation">
              <Link href="/">Board</Link>
              <Link href="/guide">Board rules</Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
