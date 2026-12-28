# TypeScript rewrite: design

## Intent

One language and one small deployable, laid out like multiplayer-tabletop-games (MTG). EZPoll should look and behave as
it did; this is not a redesign.

## Goals

- One root npm package: `server/` (Express, `ws`, `node:sqlite`), `shared/` (types and messages), `src/` (React), `e2e/`.
- Both sides import the message and data types from `shared/`.
- One container and one port, still named `SOCKET_PORT` because home-backends reads that variable.
- The Vue, Python, MySQL and phpMyAdmin parts are removed in the same PR.

## Non-goals

- No data migration. Polls and users in MySQL are dropped, so open polls end at the switch.
- No new screens or features.
- No compatibility between the old client and the new server, or the reverse.

## Constraints

- Node 22.18 or later runs the server's TypeScript directly; there is no server build step.
- The client is also hosted on Firebase, with the server at another origin behind a path prefix (`/ezpoll`) that Tailscale
  Funnel strips. `config.json` (`{"api_url": "..."}`) tells the client where the server is; empty means the page's origin.
- Kept: the four question types with their IDs, the URLs, the styling, the `user_guid`, `session_guid` and
  `host_participates` sessionStorage keys, and the `theme` localStorage key.

## Approaches

1. Socket.io with typed event maps: old and new halves work together while only one is deployed; one more dependency.
2. Plain `ws` with typed JSON messages, as in MTG. Reconnecting and replies are written by hand, and the live site is down
   between the merge (Firebase deploys at once) and the next `backends.ps1 up`.

Chosen by the owner: 2, because it is cleaner.

## Protocol

- The socket is at `/ws`. A request is `{ id, type, payload }`. The answer is `{ type: 'REPLY', id, payload }` or
  `{ type: 'ERROR', id, error }`. The server pushes `{ type: 'SESSION_STATE', payload }` to everyone in a session.
- A connection first sends `IDENTIFY` with its user ID, or null for a new user. It is that user until it closes, so no later
  request names a user. `JOIN_SESSION` or `CREATE_SESSION` sets its session.
- `SessionState` is everything a screen draws: the question with its answers, the round, and either the counts or the results.
- `JOIN_SESSION` answers `isHost`, never the host's ID. A user ID is a secret that lets its holder act as that user, and the
  old server sent the host's ID to every participant.

## Behavior written by hand because Socket.io is gone

- The server pings every 15 s and drops a socket that missed one. The client sends `PING` every 20 s and gives up a
  connection that leaves any request unanswered for 10 s.
- The client reconnects with a growing delay (0.5 s to 5 s), identifies as the same user, rejoins its session and, if the
  round is the same, sends its answer again.
- A closing connection removes its user from an open poll unless the user has another connection in it.
- Starting the server clears the responses of open polls, since nobody is connected; clients that return send theirs again.

## Safety limits kept

Origin check on the upgrade (same origin or `ALLOWED_ORIGINS`, 403 otherwise; no Origin means not a browser), 10 KB messages,
60 requests per 10 s per connection, 20 new users and 20 new sessions a minute per address (`CREATE_LIMIT_PER_MINUTE`),
host-only actions checked on the server, bound SQL parameters, the same security headers, a non-root read-only container.

## Tests

- `node --test`: the poll rules, the socket server over real sockets (this takes over the Python API's validation,
  authorization and socket tests), the HTTP side, and the client's connection including reconnects.
- Playwright: the browser tests, set up over sockets, against a server that Playwright starts itself.

## Left to the builder

File split inside each folder, error wording, and the small router (MTG has no router dependency either).
