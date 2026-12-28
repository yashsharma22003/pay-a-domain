import type { ReactNode } from "react";

/** The name, and what belongs to the page on the right. */
export function Header({ children }: { children: ReactNode }) {
  return (
    <header className="bar">
      <a className="wordmark" href="#">
        Pay a Domain
      </a>
      <nav>{children}</nav>
    </header>
  );
}
