import Link from "next/link";
import { Bookmark, FlaskConical } from "lucide-react";
import { BrandMark } from "./brand-mark";

export function AppHeader() {
  return (
    <header className="site-header">
      <div className="site-width header-inner">
        <Link href="/" aria-label="OpenReview Chess home">
          <BrandMark />
        </Link>
        <nav className="header-nav" aria-label="Primary navigation">
          <Link href="/analysis">
            <FlaskConical size={16} aria-hidden="true" />
            <span>Analysis board</span>
          </Link>
          <Link href="/saved">
            <Bookmark size={16} aria-hidden="true" />
            <span>Saved reviews</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
