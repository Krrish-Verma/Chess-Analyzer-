# Limitations

This document records current user-facing and production-operational limits.
It intentionally distinguishes implemented behavior from possible future
work.

## Chess data and import scope

- The review model supports standard chess only. Chess960 and other variants
  are rejected.
- A legal custom FEN is supported in standalone analysis. Chess.com games with
  custom starting positions are shown as unsupported because their archive
  import path is intentionally limited to normal-start games.
- Active daily games are not reviewable. Completed daily games may be imported
  if their PGN otherwise passes validation.
- PGN paste/upload is limited to 2 MiB in the UI. Multi-game files require the
  user to choose one game; the app does not batch-review a file.
- The analyzed game model is one legal main line. The exact source PGN is kept,
  but existing engine annotations are ignored and embedded analysis is not
  treated as trusted evidence.
- Standalone analysis accepts a complete FEN; there is no board-position editor
  for constructing an incomplete position.

## Chess.com integration

- The integration reads public profile and game-archive endpoints only. It has
  no Chess.com login, private-game access, account linking, or write access.
- Initial discovery loads no more than two newest archive months and stops once
  it has at least 25 supported games. Each “Load older games” action adds one
  month. It is not a complete account-history download.
- Displayed “recent ratings” are inferred from the newest fetched games by time
  class. The app does not call Chess.com's player-stats endpoint and does not
  promise a current official rating.
- Results depend on Chess.com availability, response shape, archive freshness,
  and rate limits. Stale-on-error caching can favor availability over the
  newest public data.
- The proxy enforces its own default limit of 60 requests per minute per
  inferred client IP. Users behind a shared address may share a bucket.
- Usernames and public game requests cross the deployment server and Chess.com;
  they are not part of the local-only analysis boundary. Chess.com avatars are
  requested directly from its image host by the browser.

See [`CHESSCOM_API.md`](./CHESSCOM_API.md) for endpoint, cache, and error
details.

## Engine and performance

- The bundled engine is Stockfish 18 **Lite**, not the full-network desktop
  build. Its results can differ from full Stockfish 18 and other Stockfish
  builds at the same nominal depth.
- The selected WASM binary is single-threaded and the app runs one worker and
  one search at a time. A Threads setting greater than one is not available.
- Interactive analysis has priority. Moving around the board can repeatedly
  preempt and delay the whole-game review, although interrupted background jobs
  are requeued.
- Fast, Standard, and Deep use fixed depth targets, not time budgets. Runtime
  varies substantially with position, hardware, hash setting, browser
  throttling, battery policy, and thermal limits. “Deep” can take minutes on a
  long game or slow device.
- WebAssembly and dedicated Web Workers are required. A compatible browser can
  still fail to allocate the WASM module or requested hash on a low-memory
  device.
- Navigating away, reloading, closing the tab, or suspending the browser stops
  in-flight searches. Completed cached positions can be reused, but an active
  search is not checkpointed.
- Analysis is started from each position's FEN rather than the complete move
  history. Castling, en-passant, side-to-move, and fifty-move state are present,
  but repetition history before that FEN is unavailable to Stockfish. This can
  affect positions where a draw by repetition depends on earlier play.
- There is no online tablebase or cloud-engine fallback. Offline use after a
  prior visit is not guaranteed because the app has no service worker, even
  though the engine assets are cacheable.

Exact engine artifacts, hashes, and licensing are documented in
[`STOCKFISH.md`](./STOCKFISH.md).

## Review, classification, and accuracy

- Move classifications are OpenReview's transparent heuristics, not
  Chess.com's labels. Depth, MultiPV coverage, the expected-points curve, and
  evidence gates can all change a label.
- The quick pass uses depth 13 and one principal variation for every original
  position. Standard/Deep spend additional work only around up to 12 detected
  critical moves. Positions outside that set do not receive a whole-game deep
  pass.
- `brilliant`, `great`, `forced`, and `miss` are conservative evidence-based
  categories. If the required legal-move, rank, or tactical evidence is absent,
  the classifier deliberately falls back to another label or `unknown`.
- The opening book is a compact subset of common standard openings, not the
  complete upstream database. It stops at ply 20 and does not re-enter after a
  move leaves the known line. “Outside local book” does not mean a move is not
  established theory.
- Commentary is deterministic template output derived from recorded facts. It
  is not a conversational coach and does not invent a strategic explanation
  when the evidence is unavailable.
- OpenReview Accuracy is a weighted expected-points-loss aggregate. It is not a
  Chess.com Accuracy score, anti-cheat signal, rating calculation, or claim
  about a player's general strength.
- The optional performance estimate is only `known rating + (accuracy - 75) ×
12`, with a displayed confidence based on reviewed-move count. It is not a
  performance rating and should not be used as one.
- Mate scores are displayed distinctly, but graph placement clamps mate and
  extreme evaluations to a finite visual range. The graph height is not mate
  distance.
- Retry verdicts use the same finite-depth classifier. They are available only
  after both positions around the attempted move have suitable analysis and
  can change with stronger settings.
- A saved completed review is a snapshot carrying its engine version. The
  position-analysis cache rejects a mismatched engine version, but the current
  load path does not automatically force a full re-review solely because a
  saved review was produced by an older engine version.

See [`CLASSIFICATION.md`](./CLASSIFICATION.md) and
[`EXPECTED_POINTS.md`](./EXPECTED_POINTS.md) before changing thresholds or
interpreting scores outside the UI.

## Local persistence and recovery

- IndexedDB is origin-scoped local storage, not an account or cloud backup.
  Data does not synchronize across browsers, profiles, devices, hostnames, or
  deployment-preview origins.
- Browser/site-data clearing, private browsing, storage eviction, quota
  pressure, or an unavailable IndexedDB implementation can remove or prevent
  saves. The app can continue a newly imported game via `sessionStorage`, but
  durable save/resume is unavailable in that case.
- IndexedDB records are not encrypted by the app. Anyone with access to the
  browser profile or origin storage can inspect them.
- “Save review” persists the review snapshot, but it is not the first local
  write. Imported games are saved best-effort, position results are cached
  automatically, preference changes are saved automatically, and variation
  tree edits are persisted eagerly.
- Deleting one item on `/saved` removes the game, its review, and its variation
  tree. Shared position-analysis cache entries remain. “Clear local data” is
  the operation that clears all Dexie tables, including those cached positions.
- The annotated-PGN export is not a full database backup. It exports the game,
  review annotations, and selected variations, but not every cached position,
  application preference, or internal branch state.
- Corrupt or incompatible records are migrated when possible and otherwise
  removed during validated reads/recovery. There is no remote recovery source.

## Deployment and operations

- Configure `CHESSCOM_CONTACT_EMAIL` with a reachable address and, if desired,
  `CHESSCOM_USER_AGENT`. The fallback contact string is not appropriate for a
  production Chess.com API client.
- Configure `NEXT_PUBLIC_SITE_URL` to the canonical HTTPS origin. Otherwise
  metadata URLs default to `http://localhost:3000`.
- The Chess.com response cache is process-local and limited to 32 MiB. Cold
  starts and restarts discard it; multiple instances do not share it.
- Without both Upstash REST variables, rate limiting is process-local. That is
  unsuitable as the only abuse control in a multi-instance deployment. If
  Upstash times out or fails, the code falls back to the local limiter, so
  enforcement can become temporarily inconsistent.
- Client-IP selection trusts the first `x-forwarded-for` value, then
  `x-real-ip`. The deployment must overwrite/sanitize these headers at a trusted
  proxy; otherwise rate-limit identity can be spoofed or collapsed to
  `unknown`.
- The application emits public cache directives for successful public
  Chess.com proxy responses. Operators must ensure their CDN behavior and log
  retention match the privacy policy they present to users.
- Serve the worker JavaScript and WASM from the paired `/stockfish` paths with
  correct MIME types. A custom `basePath`, CDN, CSP, or cross-origin asset host
  requires corresponding worker/WASM configuration and policy changes.
- `/stockfish` receives a one-year immutable cache header. An engine upgrade
  must use audited artifacts and an intentional cache-busting/versioning plan;
  do not silently replace a cached binary.
- `scripts/copy-stockfish.mjs` pins the npm package version and SHA-256 hashes
  and copies the GPL text. Upgrading or redistributing Stockfish requires
  updating the exact source offer, checksums, notices, and rebuild information.
- `next.config.ts` emits a Content Security Policy plus frame, sniffing,
  referrer, permissions, opener, and engine-resource protections. Production
  responses also include HSTS. Deployments must preserve these headers and
  intentionally update the policy when moving workers or assets to another
  origin.
- `Cross-Origin-Opener-Policy: same-origin` can change opener relationships for
  integrations that expect cross-origin popup communication. The selected
  single-thread engine does not require cross-origin isolation or COEP.
- There is no account authorization layer around `/saved`; it is local browser
  data. Shared browser profiles should be treated as shared access.

## Not promised by this release

The current implementation does not provide cloud synchronization, collaborative
analysis, accounts, private Chess.com data, batch review, server-side engine
jobs, multithreaded Stockfish, tablebases, a full opening explorer, engine-search
checkpoints, or exact completion-time guarantees.
