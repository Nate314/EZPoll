import { UNKNOWN_USER, type Payload, type Reply, type RequestType, type ServerMessage } from '../../shared/messages.ts';
import type { Mine, SessionState } from '../../shared/types.ts';

const LONGEST_RETRY_MS = 5_000;

// The server said no; the message says why
export class RequestRefused extends Error {}

// The connection went away before the answer came, so whether the request was carried out is unknown
export class ConnectionLost extends Error {
  constructor() {
    super('The connection was lost');
  }
}

export type ConnectionOptions = {
  url: string;
  loadUserId: () => string | null;
  saveUserId: (userId: string) => void;
  getToken?: () => Promise<string | null>; // the sign-in of whoever is signed in
  tokenTimeoutMs?: number; // signing in is optional, so without an answer for this long they are a visitor
  recheckMs?: number; // and after this long, whoever could not be checked is asked for again
  retryMs?: number; // the wait before the first new try; it doubles up to LONGEST_RETRY_MS
  answerTimeoutMs?: number; // a server silent for this long is given up
  checkMs?: number; // how often a connection is checked, since a dead one may never be reported
};

type Waiting = { resolve: (payload: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

export type Connection = ReturnType<typeof createConnection>;

// Keeps one connection to the server open, always as the same user. It counts as connected once the server knows who
// this is; until then requests wait.
export function createConnection(options: ConnectionOptions) {
  const {
    url, loadUserId, saveUserId, getToken = async () => null,
    tokenTimeoutMs = 10_000, recheckMs = 30_000, retryMs = 500, answerTimeoutMs = 10_000, checkMs = 20_000,
  } = options;
  const connectedListeners = new Set<() => void>();
  const stateListeners = new Set<(state: SessionState, mine?: Mine) => void>();
  const sent = new Map<number, Waiting>();
  let queued: (() => void)[] = [];
  let ws: WebSocket | null = null;
  let connected = false;
  let signedIn = false;
  let closed = false;
  let nextId = 1;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let recheckTimer: ReturnType<typeof setTimeout> | undefined;

  function send<T extends RequestType>(type: T, payload: Payload<T>): Promise<Reply<T>> {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(drop, answerTimeoutMs);
      sent.set(id, { resolve: resolve as Waiting['resolve'], reject, timer });
      ws?.send(JSON.stringify({ id, type, payload }));
    });
  }

  function receive(message: ServerMessage): void {
    if (message.type === 'SESSION_STATE') {
      for (const listener of [...stateListeners]) listener(message.payload, message.mine);
      return;
    }
    const waiting = message.id === null ? undefined : sent.get(message.id);
    if (!waiting || message.id === null) return;
    clearTimeout(waiting.timer);
    sent.delete(message.id);
    if (message.type === 'REPLY') waiting.resolve(message.payload);
    else waiting.reject(new RequestRefused(message.error));
  }

  // undefined when that cannot be said now, as while Auth0 cannot be reached
  async function currentToken(): Promise<string | null | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>(resolve => { timer = setTimeout(resolve, tokenTimeoutMs, undefined); });
    try {
      return await Promise.race([getToken(), timeout]);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  async function identify(socket: WebSocket): Promise<void> {
    const token = await currentToken();
    if (ws !== socket) return;
    const reply = await send('IDENTIFY', { userId: loadUserId(), token }).catch(error => {
      // The stored user is from another server or a wiped database, or is not an ID at all
      if (error instanceof RequestRefused && (error.message === UNKNOWN_USER || error.message === 'Invalid request')) {
        return send('IDENTIFY', { userId: null, token });
      }
      throw error;
    });
    saveUserId(reply.userId);
    signedIn = reply.signedIn === true;
    connected = true;
    failures = 0;
    // A connection stays who it is, so finding out later takes a new one. Without that, a host could not go on hosting
    if (token === undefined || reply.signedIn === false) recheckTimer = setTimeout(recheck, recheckMs);
    // Listeners first: they rejoin the session that the waiting requests are about
    for (const listener of [...connectedListeners]) listener();
    const waiting = queued;
    queued = [];
    for (const start of waiting) start();
  }

  function recheck(): void {
    if (sent.size === 0) drop();
    else recheckTimer = setTimeout(recheck, recheckMs);
  }

  function open(): void {
    const socket = new WebSocket(url);
    ws = socket;
    openTimer = setTimeout(drop, answerTimeoutMs); // the browser itself may wait for minutes
    socket.onopen = () => {
      if (ws !== socket) return;
      clearTimeout(openTimer);
      // Refused, for example because of too many new users: try again later. A lost connection was dropped already
      identify(socket).catch(() => { if (ws === socket) drop(); });
    };
    // Our own server only sends ServerMessage shapes
    socket.onmessage = event => { if (ws === socket) receive(JSON.parse(event.data) as ServerMessage); };
    socket.onclose = () => { if (ws === socket) drop(); };
  }

  // Gives up the current connection, whatever state it is in, and tries again after a while
  function drop(): void {
    const old = ws;
    ws = null;
    connected = false;
    for (const { reject, timer } of sent.values()) {
      clearTimeout(timer);
      reject(new ConnectionLost());
    }
    sent.clear();
    old?.close();
    clearTimeout(openTimer);
    clearTimeout(retryTimer);
    clearTimeout(recheckTimer);
    if (closed) return;
    retryTimer = setTimeout(open, Math.min(retryMs * 2 ** failures, LONGEST_RETRY_MS));
    failures += 1;
  }

  const checkTimer = setInterval(() => {
    if (connected) send('PING', null).catch(() => undefined); // no answer in time drops the connection
  }, checkMs);

  open();

  return {
    isConnected: () => connected,

    // Whether the server knows this user by their sign-in, so that they are the same one everywhere
    isSignedIn: () => connected && signedIn,

    // Waits for the connection when there is none. Rejects with RequestRefused or ConnectionLost
    request<T extends RequestType>(type: T, payload: Payload<T>): Promise<Reply<T>> {
      if (connected) return send(type, payload);
      return new Promise((resolve, reject) => {
        queued.push(() => send(type, payload).then(resolve, reject));
      });
    },

    // Calls the listener each time a connection is made, and at once when there is one. Returns how to stop it
    onConnected(listener: () => void): () => void {
      connectedListeners.add(listener);
      if (connected) listener();
      return () => connectedListeners.delete(listener);
    },

    // Calls the listener with every update of the joined session, and with what the server has of this user in it. Returns how
    // to stop it
    onState(listener: (state: SessionState, mine?: Mine) => void): () => void {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },

    drop,

    close(): void {
      closed = true;
      clearInterval(checkTimer);
      drop();
    },
  };
}
