# TypeScript rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace EZPoll's Vue, Python and MySQL stack with one TypeScript package that behaves the same.

**Architecture:** One Node process serves the React build over Express and polls over `ws`, storing them in SQLite.
`shared/` defines the messages both sides use. The server pushes a full `SessionState`; screens only draw it.

**Tech Stack:** Node 22, Express 5, ws 8, node:sqlite, React 19, Vite, TypeScript 5.9, node --test, Playwright.

**Spec:** docs/superpowers/specs/2026-12-28-typescript-rewrite-design.md

## Global Constraints

- Node `>=22.18`; server and shared code must be erasable TypeScript with `.ts` import extensions.
- The host port variable is `SOCKET_PORT`, default 3000. The socket path is `/ws`; the health check is `/api/health`.
- Question and answer IDs and order are those of the old `db/scripts/dml.sql`, without its `EMPTY`/`None` placeholders.
- A user ID is only ever sent to its own user.

## Review Focus

- The connection drops mid-poll: the user is counted again with the same answer after reconnecting (Task 4).
- The old socket closes after its replacement joined: the user stays counted (Task 2).
- The host asks the same question twice: old answers and selections are gone (Tasks 2 and 5).
- A stored user or session the server does not know (every open tab after this release): replaced, not stuck (Tasks 4, 5).
- Someone joins after the reveal: sees the results and does not change them (Task 2).

## Tasks

### Task 1: Package, shared types and poll rules

**Files:** `package.json`, `tsconfig*.json`, `eslint.config.js`, `.nvmrc`, `shared/{guid,types,messages}.ts`,
`server/{database,polls}.ts`, `server/polls.test.ts`

**Produces:** `openDatabase(file): DatabaseSync`; `createPolls(db): Polls` with `createUser`, `userExists`, `questions`,
`createSession(hostId, questionId)`, `isHost(sessionId, userId)`, `state(sessionId)`, `participate`, `answer`, `optOut`,
`reveal`, `nextQuestion`; `PollError` for refusals; `Requests`, `ServerMessage`, `SessionState`, `isGuid`, `asRecord`.

- [ ] Tests: seeded order, counts, changing an answer, joining again keeps it, opt out, reveal is final, zero responses,
  next question clears and raises the round, non-host refused, foreign answer refused, stale reveal refused, unknown IDs,
  responses of open polls cleared on open and revealed ones kept
- [ ] Implement, run `npm test`, commit

### Task 2: Socket server

**Files:** `server/{config,rateLimit,sockets}.ts`, `server/sockets.test.ts`, `server/testing.ts`

**Produces:** `attachSockets(server, polls, config)`; `loadConfig(env): Config`

- [ ] Tests over real sockets: origins, identity binding, host-only actions, host ID never sent, malformed input, oversized
  message, flood, creation limit, disconnect removes the user, a second connection keeps them, revealed results stay
- [ ] Implement, run, commit

### Task 3: HTTP side

**Files:** `server/{app,server}.ts`, `server/app.test.ts`

**Produces:** `createServer(config): http.Server`

- [ ] Tests: headers on every kind of path, `config.json`, health, cache headers, fallback to index.html, missing files 404
- [ ] Implement, run, commit

### Task 4: Client connection

**Files:** `src/services/{connection,socketUrl,storage}.ts` and tests

**Produces:** `createConnection(options)` with `request(type, payload)`, `onConnected(listener)`, `onState(listener)`

- [ ] Tests against the real server: new user, stored user, unknown stored user, reconnect as the same user, requests made
  while disconnected, refusals; the four `socketUrl` cases
- [ ] Implement, run, commit

### Task 5: React client

**Files:** `index.html`, `vite.config.ts`, `src/**`, `public/favicon.ico`

- [ ] Port App, Home, CreateQuestion, Question, NotFound (loading) and Footer with the same markup, classes and styles
- [ ] `npm run lint && npm run build`, commit

### Task 6: Playwright suite

**Files:** `playwright.config.ts`, `e2e/**`

- [ ] Replace the API helper with sockets, start the server from Playwright, drop the rate budget, move the raw API and socket
  specs to Task 2's tests, add a reconnect test
- [ ] Run the whole suite, commit

### Task 7: Docker, deployment, docs and removal

**Files:** `Dockerfile`, `docker-compose.yml`, `run.conf`, `.env.example`, `firebase.json`, workflows, `README.md`; delete
`db/`, `server/*.py`, `ezpollclient/`, `ezpollsocketserver/`

- [ ] Build and run the container, check health and that polls survive a restart, run the suite against it, commit
- [ ] Review the whole branch, fix findings, open the PR
