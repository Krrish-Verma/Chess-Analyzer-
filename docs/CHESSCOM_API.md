# Chess.com API proxy

OpenReview Chess reads public player and game data through server-side Next.js
route handlers. The browser does not call Chess.com directly. The proxy does not
scrape web pages and does not request or expose Chess.com review, classification,
commentary, or accuracy data.

The implementation lives in
[`src/lib/chesscom`](../src/lib/chesscom), with route handlers under
[`src/app/api/chesscom`](../src/app/api/chesscom). Browser code should use the
validated helpers in
[`browser-client.ts`](../src/lib/chesscom/browser-client.ts).

## Endpoints

### `GET /api/chesscom/player/{username}`

Loads public profile metadata from
`https://api.chess.com/pub/player/{username}`.

The response data contains the normalized username and a `player` object with:

- `username`
- `displayName`
- `profileUrl`
- `avatarUrl`
- `countryUrl`
- `followers`
- `joinedAt` and `lastOnlineAt` as Unix timestamps
- `status`, `streamer`, `verified`, and `league`

Unavailable optional upstream fields are returned as `null` or a conservative
boolean default.

### `GET /api/chesscom/player/{username}/games`

Loads the public archive list, then loads recent archive months sequentially. It
returns:

- `username`: normalized lowercase username
- `archives`: every validated archive reference, newest first
- `fetchedArchives`: archive references loaded during this request
- `games`: normalized, deduplicated games, newest first
- `nextArchive`: the next month to request, or `null`
- `hasOlder`: whether `nextArchive` is available

This endpoint implements the initial game-browser policy:

1. Fetch and validate the archive list.
2. Fetch the newest month.
3. Count games marked `supported: true`.
4. If fewer than 25 are available, fetch the preceding month.
5. Stop after at most two months.

Month requests are awaited one at a time; they are never issued in parallel by
this service. The browser helper `loadNextChessComArchive` uses `nextArchive` to
load exactly one additional older month without mutating the previous result.

### `GET /api/chesscom/player/{username}/games/{year}/{month}`

Loads one public monthly archive from
`https://api.chess.com/pub/player/{username}/games/{year}/{month}`. The response
data contains `username`, an `archive` object (`year` and numeric `month`), and
normalized `games` sorted newest first.

Each game includes its public PGN and basic metadata, plus:

```json
{
  "supported": false,
  "unsupportedReason": "unsupported_variant"
}
```

`unsupportedReason` is one of:

- `unsupported_variant`
- `active_daily`
- `malformed_pgn`
- `custom_starting_position`

Supported games use `supported: true` and `unsupportedReason: null`. Unknown
upstream properties—including any accuracy-related properties—are discarded by
the Zod schemas.

## Response envelopes

Every JSON success uses the same envelope:

```json
{
  "ok": true,
  "data": {
    "username": "example_user"
  }
}
```

Every handled error uses:

```json
{
  "ok": false,
  "error": {
    "code": "CHESSCOM_RATE_LIMITED",
    "message": "Chess.com is temporarily limiting requests. Try again shortly.",
    "retryAfterSeconds": 60
  }
}
```

`retryAfterSeconds` is present only when applicable. Internal exceptions,
upstream response bodies, and stack traces are not returned.

| HTTP status | Error code                  | Meaning                                                               |
| ----------- | --------------------------- | --------------------------------------------------------------------- |
| `400`       | `INVALID_USERNAME`          | Username failed local validation.                                     |
| `400`       | `INVALID_ARCHIVE`           | Year or month failed local validation.                                |
| `404`       | `PLAYER_NOT_FOUND`          | Player/profile or archive-list lookup was not found.                  |
| `404`       | `ARCHIVE_NOT_FOUND`         | Exact monthly archive was not found.                                  |
| `429`       | `RATE_LIMITED`              | OpenReview Chess per-IP limit was exceeded.                           |
| `429`       | `CHESSCOM_RATE_LIMITED`     | Chess.com returned `429`; `Retry-After` is normalized when available. |
| `504`       | `CHESSCOM_TIMEOUT`          | Chess.com exceeded the proxy timeout.                                 |
| `502`       | `CHESSCOM_INVALID_RESPONSE` | JSON, schema, archive URL, or response-size validation failed.        |
| `502`       | `CHESSCOM_UNAVAILABLE`      | Network failure or another non-success upstream response occurred.    |

## Parameter and upstream validation

Usernames are trimmed, converted to lowercase, and used in that normalized form
for upstream paths and cache keys. They must:

- contain only ASCII letters, digits, hyphens, and underscores;
- contain at least one character; and
- contain no more than 50 characters.

Archive years must use exactly four digits and be between 2007 and the current
UTC year. Months must use two digits (`01` through `12`). Future UTC months are
rejected before an upstream request.

All upstream JSON is parsed through bounded Zod schemas before it enters the
cache. Archive URLs must use HTTPS, the exact `api.chess.com` hostname, the
expected normalized username, and a valid `YYYY/MM` suffix. Monthly PGNs are
parsed with `chess.js` to determine initial support; this proxy does not invent
or repair malformed moves.

## Identification and upstream safety limits

The proxy sends `Accept: application/json` and an identifying `User-Agent`.
With default settings its shape is:

```text
OpenReview Chess/1.0 (OpenReview Chess; contact: maintainer@example.com)
```

If `CHESSCOM_USER_AGENT` is set, it replaces the prefix; the application name
and contact are still appended. Header values are stripped of control characters
and bounded before use. Production deployments should always configure a real,
monitored contact address.

Every Chess.com fetch has an 8-second abort timeout. Response bodies are read as
streams and stopped once their decoded byte budget is exceeded. Limits are:

| Upstream response | Maximum body size |
| ----------------- | ----------------: |
| Player profile    |           512 KiB |
| Archive list      |           512 KiB |
| Monthly games     |             8 MiB |

The monthly schema additionally limits a single PGN to 2,000,000 characters and
a response to 20,000 games. These are defensive ceilings, not normal expected
sizes.

## Caching and revalidation

Only successfully validated upstream data is cached. Cache keys use normalized
paths. The process-local cache is bounded to approximately 32 MiB and evicts the
oldest inserted entries when needed.

| Resource                   | Fresh lifetime | Additional stale window |
| -------------------------- | -------------: | ----------------------: |
| Player profile             |      5 minutes |                  1 hour |
| Archive list               |     10 minutes |                 6 hours |
| Current UTC month          |      5 minutes |                  1 hour |
| Completed historical month |        30 days |                 90 days |

After an entry becomes stale, the proxy sends `If-None-Match` and/or
`If-Modified-Since` when Chess.com supplied the corresponding validator. A `304`
refreshes the entry without reparsing a response body. During the stale window,
the last validated value may be served after a timeout, network/upstream failure,
or invalid replacement response. A cached value is not substituted for a new
`404` or `429`.

Proxy responses include:

- `Cache-Control` with browser and shared-cache directives;
- `X-OpenReview-Cache: hit|miss|revalidated|stale`; and
- a weak ETag calculated from the normalized response envelope.

Clients may send `If-None-Match` and receive `304 Not Modified`. The downstream
weak ETag is deliberately separate from Chess.com's validator because the proxy
transforms the representation.

The combined recent-games endpoint uses the shortest fresh lifetime among the
archive list and fetched months. A stale fallback is returned with shared-cache
freshness disabled and `stale-if-error=3600`.

## Rate limiting

All three proxy routes share a fixed-window limit of 60 requests per detected IP
per 60 seconds. Responses processed by the limiter include:

- `X-RateLimit-Limit`
- `X-RateLimit-Remaining`
- `X-RateLimit-Reset`
- `Retry-After` when a request is denied

The client identifier is taken from the first `X-Forwarded-For` value, then
`X-Real-IP`, and finally the literal `unknown`. Deploy behind infrastructure that
overwrites untrusted forwarding headers.

When both Upstash variables are configured, the limit uses an atomic Redis Lua
operation. If Upstash is absent or unavailable, the proxy falls back to a
process-local map. That fallback is useful for local development but does not
coordinate limits between production instances.

## Environment variables

See [`.env.example`](../.env.example).

| Variable                   | Required                  | Purpose                                                            |
| -------------------------- | ------------------------- | ------------------------------------------------------------------ |
| `CHESSCOM_CONTACT_EMAIL`   | Recommended in production | Reachable contact included in Chess.com requests.                  |
| `NEXT_PUBLIC_APP_NAME`     | No                        | Application name; defaults to `OpenReview Chess`.                  |
| `CHESSCOM_USER_AGENT`      | No                        | Custom User-Agent prefix. App name and contact are still appended. |
| `UPSTASH_REDIS_REST_URL`   | No                        | Enables distributed rate limiting when paired with the token.      |
| `UPSTASH_REDIS_REST_TOKEN` | No                        | Authentication token for the configured Upstash database.          |

Restart the server after changing these values.

## Operational limitations

- Chess.com availability and published-data limits remain outside this
  application's control.
- Player profile responses do not include a separate ratings/stats request.
  Recent game ratings come from public game records.
- The response cache is process-local. Restarts clear it, and separate server
  instances do not share it. Deployment/CDN `Cache-Control` support can reduce
  duplicate requests, but Upstash is currently used only for rate limiting.
- The in-memory rate limiter is also process-local and should not be the sole
  production limit for a multi-instance deployment.
- Forwarded-IP accuracy depends on a trusted reverse proxy.
- The initial recent-games request never reads more than two months. Older
  history must be requested one month at a time.
- Unsupported games remain visible with an explicit reason; the proxy does not
  silently convert variants or custom initial positions into standard chess.
- Automated tests mock Chess.com responses and do not depend on the live public
  API.
