import type { Metadata } from "next";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Gauge,
  Palette,
  Scale,
} from "lucide-react";
import "./licenses.css";

export const metadata: Metadata = {
  title: "Licenses & engine attribution",
  description:
    "Stockfish 18 distribution, GPLv3 attribution, source, and reproducibility details.",
};

export default function LicensesPage() {
  return (
    <div className="site-width licenses-page">
      <header>
        <span className="eyebrow">Open source foundations</span>
        <h1>Licenses & attribution</h1>
        <p>
          OpenReview Chess runs an unmodified Stockfish 18 WebAssembly build
          locally. The engine’s freedom to study, share, and improve is
          protected by GNU GPLv3.
        </p>
      </header>
      <section className="license-grid">
        <article className="paper-panel engine-license-card">
          <div className="license-icon">
            <Scale aria-hidden="true" />
          </div>
          <span>Distributed engine</span>
          <h2>Stockfish 18 Lite WASM</h2>
          <p>
            Single-threaded browser build from <code>stockfish@18.0.8</code>,
            with the lite <code>nn-9067e33176e8.nnue</code> network embedded in
            the 7.3 MB WASM file.
          </p>
          <div className="license-links">
            <a
              className="button-primary"
              href="/licenses/stockfish-GPL-3.0.txt"
            >
              <Download size={15} aria-hidden="true" /> GPLv3 text
            </a>
            <a
              className="button-ghost"
              href="https://github.com/nmrugg/stockfish.js/tree/93c994592dcf3b4b21052ab925e9b534df9c0918"
              target="_blank"
              rel="noreferrer"
            >
              Exact source <ExternalLink size={15} aria-hidden="true" />
            </a>
          </div>
        </article>
        <aside className="license-facts">
          <div>
            <CheckCircle2 aria-hidden="true" />
            <span>
              <strong>Unmodified distribution</strong>No engine patches are
              applied by this project.
            </span>
          </div>
          <div>
            <Gauge aria-hidden="true" />
            <span>
              <strong>Local execution</strong>Positions are analyzed in one
              dedicated browser worker.
            </span>
          </div>
          <div>
            <Download aria-hidden="true" />
            <span>
              <strong>Reproducible artifacts</strong>The copy script verifies
              exact package version and SHA-256 hashes.
            </span>
          </div>
        </aside>
      </section>
      <section className="source-details panel">
        <h2>Corresponding source and build</h2>
        <dl>
          <div>
            <dt>Distribution</dt>
            <dd>
              <code>stockfish@18.0.8</code>
            </dd>
          </div>
          <div>
            <dt>Source revision</dt>
            <dd>
              <code>93c994592dcf3b4b21052ab925e9b534df9c0918</code>
            </dd>
          </div>
          <div>
            <dt>Build flavor</dt>
            <dd>
              <code>--lite --single-threaded --no-split</code>
            </dd>
          </div>
          <div>
            <dt>Engine license</dt>
            <dd>GNU General Public License version 3</dd>
          </div>
          <div>
            <dt>Application changes</dt>
            <dd>None to Stockfish or Stockfish.js</dd>
          </div>
        </dl>
        <p>
          Full checksums, network details, build instructions, runtime
          architecture, and redistribution guidance are documented in{" "}
          <code>docs/STOCKFISH.md</code> in the project source.
        </p>
      </section>
      <section className="source-details panel board-art-license">
        <div className="license-icon">
          <Palette aria-hidden="true" />
        </div>
        <div>
          <h2>Chessnut board artwork</h2>
          <p>
            The chess pieces are the Chessnut set by Alexis Luengas, used under
            the Apache License 2.0. The original source revision is pinned with
            the distributed artwork.
          </p>
          <div className="license-links">
            <a className="button-secondary" href="/pieces/chessnut/LICENSE.txt">
              <Download size={15} aria-hidden="true" /> Apache 2.0 text
            </a>
            <a
              className="button-ghost"
              href="https://github.com/LexLuengas/chessnut-pieces/tree/2b8eaf14a31edad7e9deb53b1473e1d4857868a9"
              target="_blank"
              rel="noreferrer"
            >
              Artwork source <ExternalLink size={15} aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
