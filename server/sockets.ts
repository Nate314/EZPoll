import type { IncomingMessage, Server } from 'node:http';
import type { UsersAuth } from '@nathangawith/users/server';
import { WebSocketServer, type WebSocket } from 'ws';
import { isGuid } from '../shared/guid.ts';
import { asRecord, SOCKET_PATH, UNKNOWN_USER, type Reply, type RequestType, type ServerMessage } from '../shared/messages.ts';
import type { Config } from './config.ts';
import { PollError, type Polls } from './polls.ts';
import { createRateLimit } from './rateLimit.ts';

const MAX_MESSAGE_BYTES = 10 * 1024; // an access token is the largest thing in a real message, with 1 or 2 KB
const REQUESTS = { max: 60, windowMs: 10_000 }; // per connection

type Connection = {
  ws: WebSocket;
  address: string;
  allowRequest: () => boolean;
  answeredPing: boolean;
  userId: string | null; // set once, by IDENTIFY
  signedIn?: boolean; // as IDENTIFY answers it
  sessionId: string | null; // the session it hears about
};

type Fields = Record<string, unknown>;
// Who is signed in, by their ID at Auth0. Without an answer from there, nobody knows
type SignIn = string | null | 'unknown';
// `signIn` is for IDENTIFY only
type Handlers = { [T in RequestType]: (connection: Connection, payload: unknown, signIn: SignIn) => Reply<T> };

// Browsers always name the page's origin; scripts usually send none. The WebSocket handshake is not covered by CORS,
// so without this any site could connect from a visitor's browser.
function originAllowed(request: IncomingMessage, allowedOrigins: string[]): boolean {
  const { origin, host } = request.headers;
  if (origin === undefined || allowedOrigins.includes(origin)) return true;
  return URL.canParse(origin) && new URL(origin).host === host;
}

// Where the visitor is. Behind a proxy every connection comes from the proxy, which adds the visitor's address at the end of
// this header. What stands before it can come from the visitor.
function addressOf({ headers, socket }: IncomingMessage, trustProxy: boolean): string {
  if (!trustProxy) return socket.remoteAddress ?? '';
  return String(headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim();
}

function guidField(payload: unknown, field: string): string {
  const value = (asRecord(payload) as Fields | null)?.[field];
  if (!isGuid(value)) throw new PollError('Invalid request');
  return value.toLowerCase(); // as the database has them; a link may arrive in capitals
}

export function attachSockets(server: Server, polls: Polls, config: Config, auth: UsersAuth): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: SOCKET_PATH,
    maxPayload: MAX_MESSAGE_BYTES,
    verifyClient: ({ req }, done) => done(originAllowed(req, config.allowedOrigins), 403, 'Forbidden'),
  });
  const connections = new Set<Connection>();
  const allowNewUser = createRateLimit(config.createLimitPerMinute, 60_000);
  const allowNewSession = createRateLimit(config.createLimitPerMinute, 60_000);

  const send = ({ ws }: Connection, message: ServerMessage) => ws.send(JSON.stringify(message));

  function userOf({ userId }: Connection): string {
    if (userId === null) throw new PollError('Identify first');
    return userId;
  }

  function sessionOf(connection: Connection): { userId: string; sessionId: string } {
    const userId = userOf(connection);
    if (connection.sessionId === null) throw new PollError('Join a session first');
    return { userId, sessionId: connection.sessionId };
  }

  function broadcast(sessionId: string): void {
    const listeners = [...connections].filter(connection => connection.sessionId === sessionId);
    if (listeners.length === 0) return;
    const payload = polls.state(sessionId);
    // Nobody can join without being somebody
    for (const connection of listeners) send(connection, { type: 'SESSION_STATE', payload, mine: polls.mine(sessionId, connection.userId!) });
  }

  const isElsewhere = (connection: Connection, sessionId: string): boolean => [...connections].some(
    other => other !== connection && other.userId === connection.userId && other.sessionId === sessionId
  );

  // The user stays counted while another of their connections is in the session: a page that reconnects often does so
  // before the server notices that its old connection is gone
  function leaveSession(connection: Connection): void {
    const { userId, sessionId } = connection;
    connection.sessionId = null;
    if (userId === null || sessionId === null) return;
    if (!isElsewhere(connection, sessionId)) polls.optOut(sessionId, userId);
    broadcast(sessionId);
  }

  function enterSession(connection: Connection, sessionId: string): void {
    if (connection.sessionId === sessionId) return;
    leaveSession(connection);
    connection.sessionId = sessionId;
  }

  // Signing in is optional, so somebody whose sign-in cannot be checked now, such as while Auth0 is down, is a visitor
  async function signedInAs(payload: unknown): Promise<SignIn> {
    const token = asRecord(payload)?.token;
    if (typeof token !== 'string') return null;
    try {
      return (await auth.verify(token))?.id ?? null;
    } catch (error) {
      console.error('Could not check a sign-in:', error instanceof Error ? error.message : error);
      return 'unknown';
    }
  }

  const handlers: Handlers = {
    PING: () => null,

    IDENTIFY(connection, payload, signIn) {
      const wantsNew = asRecord(payload)?.userId === null;
      const known = wantsNew ? null : guidField(payload, 'userId');
      if (connection.userId !== null) {
        if (known !== connection.userId) throw new PollError('Already identified');
      } else if (signIn !== null && signIn !== 'unknown') {
        connection.userId = polls.signIn(signIn, known);
        connection.signedIn = true;
      } else if (known !== null) {
        if (!polls.isVisitor(known)) throw new PollError(UNKNOWN_USER);
        connection.userId = known;
      } else {
        if (!allowNewUser(connection.address)) throw new PollError('Too many requests');
        connection.userId = polls.createUser();
      }
      if (signIn === 'unknown' && !connection.signedIn) connection.signedIn = false;
      return { userId: connection.userId, signedIn: connection.signedIn };
    },

    MY_POLLS: connection => polls.hostedBy(userOf(connection)),

    GET_QUESTIONS(connection) {
      userOf(connection);
      return polls.questions();
    },

    CREATE_SESSION(connection, payload) {
      const userId = userOf(connection);
      const questionId = guidField(payload, 'questionId');
      if (!allowNewSession(connection.address)) throw new PollError('Too many requests');
      const sessionId = polls.createSession(userId, questionId);
      enterSession(connection, sessionId);
      return { sessionId };
    },

    JOIN_SESSION(connection, payload) {
      const userId = userOf(connection);
      const sessionId = guidField(payload, 'sessionId');
      const reply = {
        isHost: polls.isHost(sessionId, userId), state: polls.state(sessionId),
        mine: polls.mine(sessionId, userId), elsewhere: isElsewhere(connection, sessionId),
      };
      enterSession(connection, sessionId);
      return reply;
    },

    PARTICIPATE(connection) {
      const { userId, sessionId } = sessionOf(connection);
      polls.participate(sessionId, userId);
      broadcast(sessionId);
      return null;
    },

    ANSWER(connection, payload) {
      const { userId, sessionId } = sessionOf(connection);
      polls.answer(sessionId, userId, guidField(payload, 'answerId'));
      broadcast(sessionId);
      return null;
    },

    OPT_OUT(connection) {
      const { userId, sessionId } = sessionOf(connection);
      polls.optOut(sessionId, userId);
      broadcast(sessionId);
      return null;
    },

    REVEAL(connection, payload) {
      const { userId, sessionId } = sessionOf(connection);
      polls.reveal(sessionId, userId, guidField(payload, 'questionId'));
      broadcast(sessionId);
      return null;
    },

    NEXT_QUESTION(connection, payload) {
      const { userId, sessionId } = sessionOf(connection);
      polls.nextQuestion(sessionId, userId, guidField(payload, 'questionId'));
      broadcast(sessionId);
      return null;
    },
  };

  async function answer(connection: Connection, text: string): Promise<ServerMessage> {
    let message: Fields | null = null;
    try {
      message = asRecord(JSON.parse(text));
    } catch { /* not JSON: answered below */ }
    const id = typeof message?.id === 'number' ? message.id : null;
    const refuse = (error: string): ServerMessage => ({ type: 'ERROR', id, error });
    if (!connection.allowRequest()) return refuse('Too many requests');
    if (!message || id === null) return refuse('Invalid request');
    const { type, payload } = message;
    if (typeof type !== 'string' || !Object.hasOwn(handlers, type)) return refuse('Unknown request');
    // Only this request waits for anything, so all others are answered in their order
    const signIn = type === 'IDENTIFY' ? await signedInAs(payload) : null;
    try {
      return { type: 'REPLY', id, payload: handlers[type as RequestType](connection, payload, signIn) };
    } catch (error) {
      if (error instanceof PollError) return refuse(error.message);
      console.error(`Error handling ${type}:`, error);
      return refuse('Internal error');
    }
  }

  wss.on('connection', (ws, request) => {
    const connection: Connection = {
      ws, address: addressOf(request, config.trustProxy), allowRequest: createRateLimit(REQUESTS.max, REQUESTS.windowMs),
      answeredPing: true, userId: null, sessionId: null,
    };
    connections.add(connection);
    ws.on('pong', () => { connection.answeredPing = true; });
    ws.on('message', data => void answer(connection, String(data)).then(message => send(connection, message)));
    // Without a listener an oversized or malformed frame would crash the process; ws closes the connection itself
    ws.on('error', error => console.error('WebSocket error:', error.message));
    ws.on('close', () => {
      connections.delete(connection);
      try {
        leaveSession(connection);
      } catch (error) {
        console.error('Error handling a closed connection:', error);
      }
    });
  });

  // A device that lost its signal never closes its connection, so one that misses a ping is closed here
  const heartbeat = setInterval(() => {
    for (const connection of connections) {
      if (!connection.answeredPing) {
        connection.ws.terminate();
        continue;
      }
      connection.answeredPing = false;
      connection.ws.ping();
    }
  }, config.heartbeatMs);
  wss.on('close', () => clearInterval(heartbeat));

  return wss;
}
