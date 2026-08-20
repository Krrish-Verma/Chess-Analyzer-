# Architecture

This document describes the implementation in this repository. It is a map of
the current system, not a roadmap.

## Runtime topology

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js client UI]
    Domain[chess.js + review domain]
    State[Zustand preferences]
    Scheduler[Engine job scheduler]
    Worker[Dedicated Web Worker]
    Stockfish[Stockfish 18 Lite WASM]
    Dexie[Dexie repository]
    IDB[(IndexedDB)]

    UI --> Domain
    UI <--> State
    Domain --> Scheduler
    Scheduler --> Worker
    Worker --> Stockfish
    UI <--> Dexie
    Scheduler <--> Dexie
    Dexie <--> IDB
  end

  subgraph Next.js server
    Pages[App Router pages and assets]
    Proxy[Chess.com route handlers]
    Cache[Process-local response cache]
    Limit[Memory or Upstash rate limit]
    Proxy <--> Cache
    Proxy <--> Limit
  end

  UI -->|same-origin public-data request| Proxy
  Proxy -->|validated /pub paths| ChessCom[Chess.com Public API]
  Pages --> UI
  Pages -->|same-origin engine assets| Worker
```

The Next.js server renders route shells, serves static assets, and proxies the
Chess.com Public API. It does not run Stockfish, classify moves, or persist
reviews. Those operations run in the browser.

## Code and route map

| Area                            | Responsibility                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/app`                       | Next.js App Router pages, shared layout, metadata, and route handlers                      |
| `src/components`                | Client import, player browser, board, review workspace, and saved-review UI                |
| `src/lib/chesscom`              | Same-origin browser client, upstream validation, normalization, caching, and error mapping |
| `src/chess`                     | PGN normalization, position trees, variation operations, opening data, and PGN export      |
| `src/engine`                    | Worker lifecycle, UCI parsing, score normalization, scheduling, and analysis caching       |
| `src/analysis` and `src/config` | Expected-points model, move classifiers, accuracy, commentary, and analysis presets        |
| `src/db`                        | Dexie schema, validation, migration, recovery, and repository operations                   |
| `src/stores`                    | Ephemeral Zustand preference state hydrated from Dexie                                     |

The user-facing routes are:

- `/`: import a Chess.com username, pasted/uploaded PGN, or FEN.
- `/player/[username]`: browse normalized public games and choose a supported
  game.
- `/review/[gameId]`: load a game from IndexedDB or a short-lived session
  handoff, then run the review workspace.
- `/analysis`: open a standalone starting position, PGN, or FEN in the same
  review workspace.
- `/saved`: list, resume, export, or delete locally saved games.
- `/licenses`: display Stockfish distribution, source, and license information.

Three dynamic GET route handlers form the public-data proxy:

- `/api/chesscom/player/[username]`
- `/api/chesscom/player/[username]/games`
- `/api/chesscom/player/[username]/games/[year]/[month]`

## Import and normalization flows

### Chess.com public games

1. The player browser requests profile and recent-game envelopes from the
   same-origin route handlers.
2. Each handler validates route parameters with Zod and applies a 60-request
   per-minute, per-IP rate limit.
3. The service constructs only fixed `https://api.chess.com/pub/...` paths. The
   upstream client applies an eight-second timeout, response-size limits,
   conditional revalidation, and Zod validation before returning normalized
   data.
4. Recent-game discovery walks archive months sequentially, newest first. It
   stops after at least 25 supported games or two months. “Load older games”
   fetches one additional month and merges games by ID.
5. Unsupported variants, active daily games, custom starting positions, and
   malformed PGNs remain visible but cannot be selected for review.
6. On selection, the browser normalizes the PGN, writes the imported game to
   IndexedDB when available, places the same input in `sessionStorage` as a
   navigation fallback, and opens `/review/[gameId]`.

The server response cache is a process-local, size-bounded map. It stores at
most 32 MiB and uses separate freshness/stale windows for profiles, archive
lists, current months, and historical months. Eligible upstream failures may
use a stale cached response; 404 and 429 responses do not.

### PGN files and pasted PGN

PGN validation and parsing happen in the client. The landing and free-analysis
interfaces cap uploads at 2 MiB. Multi-game inputs produce a picker and import
one selected game at a time. The selected main line is replayed with
`chess.js`, yielding legal UCI/SAN moves and a FEN before and after every ply.
The exact source PGN remains on the imported game, while a canonical form is
used for deterministic identity.

The canonical identity contains sorted headers, the legal UCI main line, and
the result. Whitespace, comments, NAGs, and SAN spelling therefore do not alter
the game ID. Clock tags in move comments are parsed when available. Existing
PGN evaluations are not trusted as engine results.

### FEN and standalone analysis

The browser validates a complete FEN with `chess.js`, wraps it in a standard
SetUp/FEN PGN, and opens the shared review workspace. The landing route passes
only a generated position ID in the URL; the FEN itself crosses the route via
`sessionStorage`. A standalone legal FEN is supported even though custom-start
Chess.com archive games are deliberately rejected by the public-game importer.

## Chess and review domain

`chess.js` is the legal-move and FEN source of truth. The application model
supports standard chess, including a valid custom starting FEN for standalone
analysis. Every imported move carries its ply, SAN, UCI, before/after FEN,
color, move number, and optional clock/comment data.

An imported game is transformed into a `PositionTree`:

- The root and imported main line form an immutable original spine.
- User moves and copied engine moves create branch nodes.
- A node records parent/children relationships, a preferred child, origin,
  legal move, FEN, and optional analysis/comment.
- “Make main” selects a preferred branch; it does not replace the imported
  spine.
- Branch deletion removes only a user/engine subtree. The root and original
  nodes cannot be deleted.
- Duplicate moves from the same position reselect the existing child instead
  of creating duplicate nodes.

Tree mutations are pure operations in `src/chess/position-tree.ts`. The
repository schema additionally checks parent/child consistency, original-line
integrity, reachability, and cycles before accepting persisted trees.

## Local engine pipeline

The application serves the pinned Stockfish 18 Lite single-thread build from
`/stockfish`. A classic dedicated Web Worker loads the adjacent WASM binary and
performs the UCI handshake. The integration sends one FEN at a time, parses
progressive `info` records, normalizes scores to a White-positive convention,
and replays principal variations through `chess.js` to produce legal SAN.

The review workspace owns one lazy scheduler and one worker. Its priority bands
are, from highest to lowest:

1. active-position interactive analysis;
2. classification verification;
3. critical-position deep analysis;
4. whole-game quick analysis.

An interactive request preempts a background search. The interrupted
background job is requeued, while explicit cancellation stops it. Progressive
results update the board and evaluation UI, but only suitable completed results
are reused from the cache.

### Whole-game review

The workspace starts review automatically after a game is ready:

1. It queues every original position at depth 13 and MultiPV 1.
2. It builds move reviews once both the before- and after-move analyses exist.
3. Fast mode ends after that pass.
4. Standard and Deep modes identify up to 12 critical moves, then analyze their
   before/after positions at depth 17 or 21 with MultiPV 3.
5. Reviews are rebuilt with the stronger results and the run is marked
   complete.

Focused analysis of the active board position uses the selected mode depth
(13, 17, or 21) and the display preference of one or three candidate lines.
Changing positions cancels the obsolete interactive request.

The position cache key includes canonical FEN, engine name/version/network,
depth or move-time target, MultiPV, thread count, and hash size. It retains the
halfmove clock because the fifty-move rule affects evaluation and normalizes
only the evaluation-irrelevant fullmove number. The IndexedDB adapter also
requires the current engine version before returning a record. When IndexedDB
is unavailable, the scheduler uses an in-memory cache for the current page.

More engine distribution and lifecycle detail is in
[`STOCKFISH.md`](./STOCKFISH.md).

## Classification, commentary, and accuracy

The review pipeline combines normalized Stockfish scores with a documented
expected-points curve, legal-move facts, MultiPV rank/coverage, tactical
detectors, and a compact position-indexed opening subset. It processes the
original game sequentially so a line cannot re-enter the opening book after
leaving it.

Move labels are deterministic and evidence-gated. Specialized `book`,
`forced`, `brilliant`, `great`, and `miss` detectors run before the standard
expected-points-loss buckets. Commentary is assembled from verified facts and
templates; there is no language-model call. Accuracy is a weighted aggregate
of expected-points loss, with forced/unknown moves excluded and book/decided
positions down-weighted.

The exact formulas and precedences are documented in
[`EXPECTED_POINTS.md`](./EXPECTED_POINTS.md) and
[`CLASSIFICATION.md`](./CLASSIFICATION.md).

## Variations and retry

Any legal move played away from the original line creates or selects a user
branch without overwriting the game. Engine principal variations can be added
as engine-origin branches and optionally played through. The graph keeps the
original evaluation as the base line and overlays the selected branch from its
divergence point.

Retry is a view over the same tree rather than a separate game state:

1. For an inaccuracy, mistake, blunder, or miss, the workspace navigates to the
   position before that original move.
2. Best-move arrows are hidden until the user asks to reveal them.
3. The user's legal move becomes a normal branch and receives interactive
   analysis.
4. Once both adjacent positions are analyzed, the regular classifier supplies
   a retry verdict.
5. The user can return to the immutable original line, keep/select the branch,
   copy its PGN, or delete its subtree.

## Client state and persistence

The Dexie database is named `openreview-chess` and currently has schema version 1.

| Store              | Contents and write behavior                                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `games`            | Normalized imported games. Import attempts a best-effort write; “Save review” also writes the game.                                                |
| `positionAnalyses` | Completed engine records addressed by the engine cache key. Written automatically by the scheduler cache.                                          |
| `gameReviews`      | Review phase, engine version, progress, analyses, and move reviews. Written when the user chooses “Save review.”                                   |
| `variationTrees`   | Original spine, active node, and user/engine branches. Branch changes are persisted eagerly; “Save review” writes again.                           |
| `preferences`      | The validated `review-settings` object. Setting changes are persisted automatically.                                                               |
| `archiveCache`     | A validated repository-level archive cache shape. The current Chess.com browser flow does not use this table; proxy caching is server-side memory. |

Every repository write is Zod-validated and JSON-normalized. Reads migrate
known legacy shapes, rewrite canonical records, and remove records that remain
invalid. “Clear local data” clears every table. Deleting one saved game removes
its game, review, and variation tree in one transaction; position analyses are
shared by cache key and remain until all local data is cleared.

Zustand holds the live review preferences only. On the first workspace mount,
the store hydrates from Dexie or falls back to defaults. It does not use
Zustand persistence middleware and is not a second source of durable state.

## Security and privacy boundaries

| Data                                       | Boundary                                                                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Pasted/uploaded PGN and standalone FEN     | Parsed in the browser. The raw chess data is not posted to an application API. A game/position ID appears in navigation.                  |
| Positions and engine output                | Sent only to the same-origin Stockfish worker and stored locally when IndexedDB is available.                                             |
| Saved games, reviews, trees, and settings  | Stored in origin-scoped, unencrypted browser IndexedDB.                                                                                   |
| Chess.com username and public archive data | Sent through the application server to the Chess.com Public API and may be present in normal request/CDN logs and public response caches. |
| Client address used for rate limiting      | Read from forwarded/real-IP headers. If Upstash is configured, the address is included in the remote rate-limit key.                      |
| Chess.com avatar                           | Loaded by the browser from the allow-listed `images.chesscomfiles.com` host.                                                              |

The current codebase has no account system, cloud review store, analysis API,
analytics client, or telemetry endpoint. A hosting platform, reverse proxy,
Chess.com, avatar host, and optional Upstash service still have their ordinary
network visibility.

Defense-in-depth controls include strict route schemas, fixed upstream origin
and path construction, response-size limits, timeouts, normalized error
envelopes without stack traces, rate-limit headers, content sniffing and frame
protections, a restrictive permissions policy, same-origin opener policy, and
same-origin resource policy for engine assets. These application controls do
not replace TLS, trusted-proxy configuration, platform logging policy, or a
deployment-level content security policy.
