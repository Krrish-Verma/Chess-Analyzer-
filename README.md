<div align="center">

<img src="public/openreview-social.png" alt="OpenReview Chess — turn every move into something you can learn from" width="100%" />

# OpenReview Chess

### See the move. Understand the why.

Import a public Chess.com game, paste or upload a PGN, or begin from any legal
FEN. Stockfish 18 analyzes it in your browser, builds a progressive review, and
lets you explore better lines without changing the original game.

[Quick start](#quick-start) · [Explore features](#what-you-get) ·
[How it works](#how-it-works) · [Read the docs](#documentation)

[![Next.js](https://img.shields.io/badge/Next.js-16.2.12-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2.4-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![Stockfish](https://img.shields.io/badge/Stockfish-18_Lite-5B8C5A?style=for-the-badge)](docs/STOCKFISH.md)
![Local first](https://img.shields.io/badge/Engine-Local_WASM-249EA0?style=for-the-badge)
[![MIT](https://img.shields.io/badge/App_license-MIT-E9B44C?style=for-the-badge)](LICENSE)

**No account · Local engine · Saved on your device**

</div>

> [!IMPORTANT]
> OpenReview Chess is independent and is not affiliated with Chess.com. It
> calculates its own evaluations, classifications, explanations, accuracy
> scores, and performance estimates. It never retrieves Chess.com's paid review
> data.

## Why OpenReview?

| Private by design                                          | Explainable reviews                                             | Safe exploration                                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| PGN/FEN parsing and engine analysis happen on your device. | Classifications and accuracy use documented, inspectable rules. | The imported main line stays immutable while retries and engine lines grow as separate branches. |

OpenReview is built around one idea: a review is more useful when you can inspect
the evidence, change a move, and keep asking questions. The app combines a real
chess engine with deterministic chess facts—there is no LLM in the analysis
pipeline.

## What you get

| Area             | Included                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Bring a game** | Public completed Chess.com games, pasted PGN, PGN file upload, multi-game selection, or any legal FEN                          |
| **Analyze**      | Stockfish 18 Lite WASM in a dedicated Web Worker, progressive results, prioritized interactive analysis, and position caching  |
| **Review**       | Evaluation bar and graph, candidate lines, key moments, fact-based commentary, independent accuracy, and estimated performance |
| **Classify**     | Book, Forced, Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Miss, and Blunder                                  |
| **Explore**      | Legal click, drag, and keyboard moves; immutable variation trees; retry mode; engine-line playback; board flip and coordinates |
| **Tune**         | Fast, Standard, and Deep analysis; one or three candidate lines; perspective, autoplay, and hash-memory controls               |
| **Keep**         | Device-local IndexedDB saves, resumable reviews, persisted preferences and branches, and annotated PGN export                  |

<details>
<summary><strong>Pick your starting square</strong></summary>

### Search a Chess.com player

Enter a public username, filter recent completed games, and choose one to
review. The proxy validates and caches public Chess.com API responses; no
Chess.com API key is required.

### Paste or upload PGN

Bring a single game or a multi-game file. OpenReview normalizes legal moves,
preserves headers and comments, and asks you to select a game when the input
contains several.

### Start from FEN

Open any legal standard-chess position and use the same board, engine, and
variation tools without needing a complete game history.

</details>

## How it works

```mermaid
flowchart LR
    A["Public Chess.com game"] --> B["Validated same-origin proxy"]
    B --> C
    D["PGN or legal FEN"] --> C

    subgraph Browser["Your browser"]
        C["Parse and normalize legal moves"]
        E["Immutable position tree"]
        F["Priority scheduler"]
        G["Stockfish 18 Lite WASM<br/>Dedicated Web Worker"]
        H["Progressive review"]
        I["Classifications, accuracy<br/>and commentary"]
        J["Retry and variations"]
        K[(IndexedDB)]

        C --> E --> F --> G --> H
        H --> I --> K
        H --> J --> E
        J --> K
    end
```

The Next.js server owns page rendering and a hardened Chess.com proxy. The
engine, move classification, accuracy model, commentary, variations, and saved
reviews stay in the browser. A priority scheduler serializes work through one
Stockfish worker so the move you are inspecting can preempt background review
work.

## Quick start

You need Node.js 20.9 or newer and npm.

<details open>
<summary><strong>Windows PowerShell</strong></summary>

```powershell
git clone https://github.com/Krrish-Verma/Chess-Analyzer-.git
Set-Location Chess-Analyzer-
npm install
Copy-Item .env.example .env.local
npm run dev
```

</details>

<details>
<summary><strong>macOS / Linux</strong></summary>

```bash
git clone https://github.com/Krrish-Verma/Chess-Analyzer-.git
cd Chess-Analyzer-
npm install
cp .env.example .env.local
npm run dev
```

</details>

Open [http://localhost:3000](http://localhost:3000). `npm install` also runs the
pinned Stockfish copy-and-integrity check. If dependencies were installed with
lifecycle scripts disabled, run `npm run postinstall` once.

<details>
<summary><strong>Environment variables</strong></summary>

| Variable                   | Required                  | Purpose                                                                          |
| -------------------------- | ------------------------- | -------------------------------------------------------------------------------- |
| `CHESSCOM_CONTACT_EMAIL`   | Recommended               | Reachable contact included in the identifying Chess.com User-Agent               |
| `NEXT_PUBLIC_APP_NAME`     | No                        | Application name used in upstream identification; defaults to `OpenReview Chess` |
| `NEXT_PUBLIC_SITE_URL`     | Production                | Absolute public origin used for canonical metadata and social images             |
| `CHESSCOM_USER_AGENT`      | No                        | Optional prefix; the app name and contact are still appended                     |
| `UPSTASH_REDIS_REST_URL`   | Production recommendation | Enables shared fixed-window rate limiting                                        |
| `UPSTASH_REDIS_REST_TOKEN` | With URL                  | Credential for the optional shared limiter                                       |

Redis is optional for local development. Without both Upstash values, the proxy
uses a bounded, process-local cache and rate limiter. That fallback is not
coordinated across production instances.

</details>

## Verification

Run the complete non-E2E quality gate:

```bash
npm run verify
```

That command runs TypeScript checks, ESLint, the Vitest suite, and a production
Next.js build. Browser flows are separate:

```bash
npx playwright install chromium   # first E2E run only
npm run test:e2e
```

Unit tests use controlled responses and never call the live Chess.com API. The
test suite covers engine parsing and scheduling, score normalization, analysis
and classification, PGN/domain behavior, persistence, API boundaries, and the
review UI.

<details>
<summary><strong>Available npm commands</strong></summary>

| Command                | Purpose                                 |
| ---------------------- | --------------------------------------- |
| `npm run dev`          | Start the local development server      |
| `npm run build`        | Create a production build               |
| `npm start`            | Serve the production build              |
| `npm run typecheck`    | Check TypeScript without emitting files |
| `npm run lint`         | Run ESLint across the project           |
| `npm test`             | Run unit/component tests once           |
| `npm run test:watch`   | Run Vitest in watch mode                |
| `npm run test:e2e`     | Run Playwright browser journeys         |
| `npm run format`       | Format supported files with Prettier    |
| `npm run format:check` | Check formatting without changing files |

</details>

## Privacy and data boundaries

- Engine calculations run in a dedicated browser worker—there is no cloud
  engine.
- Games, reviews, branches, engine results, and preferences are stored in
  IndexedDB in the current browser profile.
- Pasted PGN and FEN content is not sent to the application server.
- Chess.com import sends the requested public username/archive path through the
  same-origin proxy to Chess.com's public API.
- Clearing browser site data removes locally saved work.

## Documentation

| Guide                                                   | What it explains                                                |
| ------------------------------------------------------- | --------------------------------------------------------------- |
| [Architecture](docs/ARCHITECTURE.md)                    | Runtime boundaries, routes, engine lifecycle, and data flow     |
| [Classification rules](docs/CLASSIFICATION.md)          | Label precedence, evidence gates, and exact thresholds          |
| [Expected points and accuracy](docs/EXPECTED_POINTS.md) | Evaluation transform, accuracy, and performance estimates       |
| [Chess.com proxy](docs/CHESSCOM_API.md)                 | Validation, caching, rate limits, and response contracts        |
| [Stockfish integration](docs/STOCKFISH.md)              | Engine artifacts, integrity hashes, source, and GPL obligations |
| [Known limitations](docs/LIMITATIONS.md)                | Current product, browser, and deployment boundaries             |

<details>
<summary><strong>Repository map</strong></summary>

```text
src/
├── analysis/       Move classification, accuracy, and commentary
├── app/            Next.js routes, pages, metadata, and API proxy
├── chess/          PGN/FEN, immutable game tree, and chess facts
├── components/     Board, import, review, graph, and saved-game UI
├── db/             Versioned Dexie/IndexedDB persistence
├── engine/         Stockfish worker client, scheduler, cache, and UCI parsing
├── lib/            Review pipeline, HTTP helpers, and Chess.com service
├── stores/         Live preferences
└── types/          Shared domain types

docs/               Technical and model documentation
public/stockfish/   Pinned worker, WASM engine, and source pointer
tests/              Vitest unit/component tests and Playwright journeys
```

</details>

## Honest limitations

<details>
<summary><strong>What should I know before relying on a review?</strong></summary>

- Move scores use a documented expected-points transform, not Chess.com's
  proprietary model.
- Brilliant, Great, Miss, Forced, Accuracy, and Estimated Game Performance are
  OpenReview estimates. Special labels remain unassigned when the evidence is
  insufficient.
- Deeper analysis can change an evaluation or classification. Fast mode is
  intentionally provisional.
- This release uses the single-threaded Stockfish 18 Lite build. It can be
  slower than desktop Stockfish, especially on mobile hardware.
- Only standard chess is supported; Chess960 and custom Chess.com starting
  positions are outside the current scope.
- PGN input is limited to 2 MiB, and multi-game input requires choosing one game
  for review.
- Persistence is device- and browser-profile-local. There are no accounts or
  cloud sync, and no service-worker offline guarantee.

Read the complete [limitations guide](docs/LIMITATIONS.md) before using results
for anything consequential.

</details>

## Deploy

<details>
<summary><strong>Vercel</strong></summary>

1. Import this repository into Vercel.
2. Keep the install command as `npm install` and the build command as
   `npm run build`.
3. Set `NEXT_PUBLIC_SITE_URL` to the final HTTPS origin and configure
   `CHESSCOM_CONTACT_EMAIL`.
4. For multiple serverless instances, configure both Upstash Redis variables so
   rate limits are shared.
5. After deployment, confirm `/licenses`, the Stockfish JavaScript worker, and
   its WASM file return HTTP 200 before running the acceptance flow.

</details>

<details>
<summary><strong>Self-hosted Node</strong></summary>

```bash
npm ci
npm run build
NODE_ENV=production \
  NEXT_PUBLIC_SITE_URL=https://chess.example.com \
  CHESSCOM_CONTACT_EMAIL=ops@example.com \
  npm run start -- -p 3000
```

Terminate TLS at the hosting platform or reverse proxy. Preserve the response
headers configured in `next.config.ts`, serve the Stockfish files from the same
origin, and use shared Upstash rate limiting when several Node processes serve
traffic.

</details>

## Stockfish and licensing

The application source is available under the [MIT License](LICENSE). Bundled
third-party assets retain their own licenses:

- `stockfish@18.0.8` is distributed under GPLv3. Its worker, WASM, license, exact
  upstream source pointer, and integrity-verification flow are included in this
  repository. See [Stockfish integration and redistribution](docs/STOCKFISH.md).
- The Chessnut piece artwork by Alexis Luengas is distributed under Apache
  License 2.0 with its pinned source revision, copyright notice, and license in
  `public/pieces/chessnut/`.

Deployments that redistribute the Stockfish worker/WASM must keep
`public/licenses/stockfish-GPL-3.0.txt` and `public/stockfish/SOURCE.txt`
available.

---

<div align="center">

Made for the moment after the game when **“What happened?”** becomes
**“What can I learn?”**

</div>
