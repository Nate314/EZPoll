# EZPoll

Website to make live polls easy. A host picks a question type and shares a link; everyone answers live, and the host shows
the results.

Nobody has to sign in. Whoever does, with the button in the corner, is the same visitor on every device: they can go on hosting
from another one, count once with the answer they gave last, and find the polls they host on the home page. A poll that they started before signing in becomes
theirs. The theme is in the same menu; without signing in, the page follows the device.

EZPoll is one TypeScript package: a React client, an Express and WebSocket server that keeps polls in SQLite, and the types
both of them share.

## Running with Docker

Only Docker is needed. From the repo root:

```shell
docker compose up --build
```

Then open http://localhost:3000. Stop with `docker compose down` (add `-v` to also delete the polls, which are in the
`poll-data` volume).

To run it next to other projects that want the same port, use the launcher, which picks a free one and prints the address:

```
./run.sh          # macOS, Linux, Git Bash
.\run.ps1         # Windows PowerShell
```

It writes the port to `SOCKET_PORT` in `.env`, keeps the rest of that file, and passes any arguments on to `docker compose`
(`./run.sh down`, `./run.sh logs -f`). The launcher is the [compose-launcher](https://github.com/Nate314/compose-launcher)
git submodule, fetched on the first run; its settings are in `run.conf`.

### Signing in on a local copy

The real sign-in accepts only the published addresses. A copy on your own computer can have a pretend one, which takes any
username and password:

```
./run.sh --local-sign-in     # macOS, Linux, Git Bash
.\run.ps1 -LocalSignIn       # Windows PowerShell
```

To change between a copy with it and one without, stop the old one first (`./run.sh down`), so that the page is built again.

Anybody can sign in as anybody there, so keep such a copy away from the internet. It answers only at `localhost` and private
addresses, it is in no build that was not asked for it, and a server with `PUBLISHED=1` does not start with it. CI checks that
the published page and image do not have it.

### Upgrading from the MySQL version

Before version 3, EZPoll was five containers (Vue client, Socket.io server, Python API, MySQL and phpMyAdmin). The old
containers still hold the port, so remove them once, after pulling this version and before starting it:

```
./run.sh down --remove-orphans
```

On the home server, `backends.ps1 up` pulls and starts in one go, so run `./backends.ps1 down` in home-backends first, while the
old version is still checked out, and then `./backends.ps1 up`. The health path of EZPoll in its `backends.json` becomes
`/api/health`; until it is changed, `status` shows 404 for a working server.

Polls and users are not carried over. The old database stays in the Docker volume `ezpoll_mysql-data` until you delete it
with `docker volume rm ezpoll_mysql-data`. The old variables in `.env` (MySQL, internal secret, other ports) do nothing now.

## Development

Needs Node 22.18 or later, which runs the server's TypeScript directly.

```shell
npm ci
npm run dev   # the client with hot reload and the server on port 3000, restarted on changes, with the pretend sign-in
```

| Command | What it does |
| --- | --- |
| `npm start` | Builds the client and serves it with the server on port 3000 |
| `npm run start:local` | The same with the pretend sign-in. It builds into `dist-local` |
| `npm run lint`, `npm run typecheck` | ESLint and TypeScript |
| `npm test` | Unit tests, including the server and the client's connection over real sockets |
| `npm run test:e2e` | Builds the client with the pretend sign-in and runs the Playwright tests in Chromium (first `npx playwright install chromium`) |

### Layout

| Folder | Contents |
| --- | --- |
| `shared/` | `types.ts` (what a poll looks like) and `messages.ts` (every request, its answer, and the updates) |
| `server/` | `polls.ts` (the rules of a poll), `sockets.ts` (who may ask what), `app.ts` (Express), `database.ts` |
| `src/` | The React client; `services/connection.ts` keeps the connection, `services/poll.ts` is one visitor's side of a poll |
| `e2e/` | Playwright tests |
| `vendor/` | The library for signing in, packed, because its repository (nathangawith-users) is private. `npm run add-to-app` there updates it |

### How it talks

The client opens one WebSocket at `/ws` and sends requests, each with an `id` that its answer repeats. The first is `IDENTIFY`,
and the connection is that user until it closes. It carries the access token of somebody who is signed in, which the server checks. After `JOIN_SESSION` the server pushes a `SESSION_STATE` whenever the poll
changes, which holds everything a screen shows. A new request goes in `Requests` in `shared/messages.ts`; the type checker
then asks for its handler in `server/sockets.ts`.

When a connection drops, the server stops counting that visitor. The client reconnects by itself and is counted again with
the same answer.

## Settings

Environment variables of the server, or a `.env` file next to `docker-compose.yml`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `SOCKET_PORT` | 3000 | Host port with Docker. The home server setup (home-backends) reads this name |
| `SOCKET_ADDRESS` | every one | Address of the host on which Docker opens that port. With `127.0.0.1`, only programs on the host reach the server, such as a proxy |
| `ALLOWED_ORIGINS` | none | Comma separated origins of other sites whose pages may connect, such as the client on Firebase |
| `CREATE_LIMIT_PER_MINUTE` | 20 | New users, and new polls, one address may create in a minute |
| `TRUST_PROXY` | none | `1` when exactly one proxy is in front, such as Caddy or Tailscale. Otherwise all visitors share the proxy's address, and that limit. Whoever gets to the server around the proxy can make up an address and has no limit, so prevent that with `SOCKET_ADDRESS` |
| `LOCAL_SIGN_IN` | none | `1` for the pretend sign-in, on your own computer only. The page needs it when it is built, too |
| `PUBLISHED` | none | `1` on a server that others use. It then does not start with `LOCAL_SIGN_IN` |
| `PORT`, `DATABASE_PATH` | 3000, `data/ezpoll.sqlite` | Without Docker: where the server listens and keeps its polls |

## Hosting

The client is deployed to Firebase Hosting on every push to master, and the server runs somewhere else (see
[home-backends](https://github.com/Nate314/home-backends)). Its owner can move it at any time: the
[list of servers](https://users.nathangawith.com/api/backends) says where it is now. The page starts with the address that the
list gave last time and asks again meanwhile. When the server has moved, the page loads once more, at the address it was
opened at, so an invite link still works.

The workflow writes `config.json`, which says to ask that list and has the address for a first visit while the list has not answered. If
the server stays at a new place, change that address too, or first visits load the page twice. A page that comes from the
server itself has no list, so it stays with that server. To give up the list for good, first deploy the client without
`find_backend`. Browsers forget what it said after a month.

The client and the server must be the same version, so update the server when a merge changes `shared/`. `/api/health` answers
when the server is up.

## Security notes

- Session IDs and the user IDs of visitors are secrets: whoever has a session ID can join that poll (it is the invite link), and
  whoever has a visitor's ID can act as that visitor. The server sends a user ID to its own user only.
- The ID of somebody who signed in is not enough to act as them. That takes an access token from Auth0, and the server keeps
  nothing about them but their ID there. While Auth0 cannot be reached, everybody is a visitor. The page then
  tries again every 30 seconds.
- A connection acts as one user. Showing results and moving on are checked against the poll's host on the server.
- The WebSocket is refused with a 403 for pages of other sites, except those in `ALLOWED_ORIGINS`.
- On Firebase, the content security policy lets the page connect to any `https` and `wss` address, because the server can move.
  Scripts and styles still come only from the page's own site. Pictures may come from any `https` address, because those of
  people who sign in do.
- Every ID from a client must be a well-formed GUID, all SQL uses bound parameters, and errors carry no internals.
- Messages are limited to 10 KB, and to 60 in 10 seconds per connection. These limits and the ones on creating users and polls
  are in memory.
- The container runs as the unprivileged `node` user with a read-only file system and no capabilities.

## Playwright tests

`npm run test:e2e` starts its own server on port 3100 (`E2E_PORT`) with polls in memory. Tags: `@smoke`, `@security`, `@a11y`
and `@responsive`, for example `npx playwright test --grep @smoke`.

To test a server that is already running, set `BASE_URL`. The suite creates far more users than the limit allows, so start that
server with a high one, and with the pretend sign-in:

```shell
LOCAL_SIGN_IN=1 CREATE_LIMIT_PER_MINUTE=100000 docker compose up --build -d
BASE_URL=http://localhost:3000 npx playwright test
```
