import Link from "next/link";

export function AppFooter() {
  return (
    <footer className="site-footer">
      <div className="site-width footer-inner">
        <p>
          OpenReview Chess is an independent analysis tool and is not affiliated
          with or endorsed by Chess.com. Move classifications and accuracy
          scores are independently calculated estimates.
        </p>
        <div className="footer-links">
          <Link href="/licenses">Licenses</Link>
          <a
            href="https://github.com/official-stockfish/Stockfish"
            rel="noreferrer"
            target="_blank"
          >
            Stockfish source
          </a>
        </div>
      </div>
    </footer>
  );
}
