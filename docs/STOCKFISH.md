# Stockfish distribution and integration

OpenReview Chess performs real analysis locally in a dedicated browser Web
Worker. It does not send positions to an analysis service and does not generate
placeholder evaluations.

## Distributed build

The application distributes these unmodified files from the npm package
`stockfish@18.0.8`:

| Public file                               |     Bytes | SHA-256                                                            |
| ----------------------------------------- | --------: | ------------------------------------------------------------------ |
| `stockfish/stockfish-18-lite-single.js`   |    21,429 | `5243fd9b276cab7dfe3ad1d43ab9ead73568fac76468c614242977a210c4a391` |
| `stockfish/stockfish-18-lite-single.wasm` | 7,295,411 | `a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1` |

This is **Stockfish 18 Lite WASM, single-threaded**. It was selected because it
is about 7.3 MB and works in current browsers without `SharedArrayBuffer`,
cross-origin isolation, or COOP/COEP headers. The full single-threaded build is
about 113 MB. The multithreaded builds require cross-origin isolation. The
tradeoffs are that the Lite build is weaker than full Stockfish 18 and its UCI
`Threads` option has a fixed minimum and maximum of 1. The UI and engine API
must not imply that additional threads are available with this binary.

Next.js serves the files at:

- `/stockfish/stockfish-18-lite-single.js`
- `/stockfish/stockfish-18-lite-single.wasm`

The client constructs a **classic** Worker from the JavaScript URL. The
upstream loader derives the adjacent WASM URL from its own worker URL, so the
two filenames and directory must remain paired. A deployment under a Next.js
`basePath` can pass that base path to `StockfishWorkerAdapter`; cross-origin
worker hosting additionally requires the host's CORS/CSP policy to permit it.

## Exact source and reproducibility

- npm tarball: <https://registry.npmjs.org/stockfish/-/stockfish-18.0.8.tgz>
- npm integrity: `sha512-z+f2UMPXLylDBGjv9e9zU8QulY7hUl8MYHesLRrdddewlOXjJrUSmtNmbtID1/F72EPhq0CCkCNxgWS5MQVWtQ==`
- npm `gitHead`: `93c994592dcf3b4b21052ab925e9b534df9c0918`
- exact corresponding source tree: <https://github.com/nmrugg/stockfish.js/tree/93c994592dcf3b4b21052ab925e9b534df9c0918>
- upstream Stockfish.js 18 release: <https://github.com/nmrugg/stockfish.js/releases/tag/v18.0.0>
- official Stockfish project: <https://github.com/official-stockfish/Stockfish>

To reproduce the selected flavor, check out the exact source tree, install and
activate Emscripten 3.1.7 (the version required by that tree), make the NNUE
network available through the upstream build's `make net LITE_NET=yes` step,
and run:

```sh
node build.js --lite --single-threaded --no-split --force
```

The upstream build script, Makefile, Emscripten glue, engine source, and network
verification logic are all in the linked source tree. OpenReview Chess applies
no patch to Stockfish. `scripts/copy-stockfish.mjs` copies the audited npm
artifacts and GPL text into `public/` and refuses to copy if the package version
or a SHA-256 digest differs.

## Embedded NNUE network

The Lite WASM embeds one network; no separate `.nnue` request is made at run
time:

- UCI name: `nn-9067e33176e8.nnue`
- source: <https://tests.stockfishchess.org/api/nn/nn-9067e33176e8.nnue>
- network listing/credits: <https://tests.stockfishchess.org/nns?network_name=nn-9067e33176e>
- credited in the distributed loader to Linmiao Xu (`linrock`)

The exact source tree declares this network in `src/lite_nets.h` and embeds it
during the build.

## License compliance

Stockfish and Stockfish.js are licensed under GNU GPL version 3. The complete
license text shipped by `stockfish@18.0.8` is served at
`/licenses/stockfish-GPL-3.0.txt`. `public/stockfish/SOURCE.txt` travels beside
the binary and records the exact source pointer, checksums, network, and license
location.

Anyone redistributing these artifacts must preserve the GPL notices and make
the complete corresponding source available under GPLv3. If the engine is
modified, publish those modifications and the scripts/instructions needed to
rebuild the distributed object code. Re-run the copy script only after auditing
the new package and updating the pinned version, source revision, documentation,
and hashes.

## Runtime behavior and limitations

The client performs the UCI handshake (`uci`, options, `ucinewgame`, `isready`),
then searches one FEN at a time with `go depth` or `go movetime`. Scores are
normalized from the root side-to-move convention into a White-positive UI
score. Principal variations are replayed with `chess.js` to produce legal SAN.

Only one worker/search runs in the MVP. Interactive jobs preempt background
game-review jobs, and cancelled background work resumes later. Results are
cached by canonical FEN, engine identity, network, and engine settings. The
halfmove clock remains in the cache key because it affects fifty-move-rule
evaluation; only the evaluation-irrelevant fullmove number is normalized.

The browser must support WebAssembly and dedicated Web Workers. Low-memory
devices can still fail while allocating WASM or the requested hash; the client
surfaces a recoverable error and callers should offer a smaller hash/Fast mode.
Because this is the Lite network, results and depths can differ from desktop or
full-network Stockfish 18 analysis.
