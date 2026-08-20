import type { Metadata } from "next";
import { HeroBoard } from "@/components/landing/hero-board";
import { LandingWorkbench } from "@/components/landing/landing-workbench";
import "@/components/landing/landing.css";

export const metadata: Metadata = {
  title: "Unlimited local chess analysis",
};

export default function HomePage() {
  return (
    <div className="home-page">
      <section className="home-hero">
        <div className="site-width hero-grid">
          <div className="hero-copy">
            <span className="eyebrow">
              Private by design · powered by Stockfish 18
            </span>
            <h1 className="display-title">
              See the move.
              <br />
              Understand the <em>why.</em>
            </h1>
            <p className="hero-lede">
              Unlimited local chess analysis, directly in your browser. Import a
              public game, review every turning point, and explore better lines
              without touching the original.
            </p>
            <div className="trust-row" aria-label="Product benefits">
              <span>
                <i aria-hidden="true">01</i> No account
              </span>
              <span>
                <i aria-hidden="true">02</i> Local engine
              </span>
              <span>
                <i aria-hidden="true">03</i> Saved on device
              </span>
            </div>
          </div>
          <HeroBoard />
        </div>
      </section>

      <section
        className="import-section"
        aria-labelledby="start-review-heading"
      >
        <div className="site-width import-grid">
          <div className="import-intro">
            <span className="eyebrow">Start a review</span>
            <h2 id="start-review-heading">
              Bring the game. We’ll bring the questions.
            </h2>
            <p>
              Search a public Chess.com profile, paste a PGN, upload a file, or
              begin from any legal position. Engine work stays on this device.
            </p>
          </div>
          <LandingWorkbench />
        </div>
      </section>

      <section className="how-section">
        <div className="site-width how-grid">
          <article>
            <span>01</span>
            <h3>Import</h3>
            <p>
              Recent public games or your own PGN. No paid review data is
              requested.
            </p>
          </article>
          <article>
            <span>02</span>
            <h3>Review</h3>
            <p>
              Real evaluations, candidate lines, move quality, and transparent
              commentary.
            </p>
          </article>
          <article>
            <span>03</span>
            <h3>Explore</h3>
            <p>
              Change any legal move and grow a separate variation, then return
              in one click.
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
