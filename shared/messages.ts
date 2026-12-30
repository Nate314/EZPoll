import type { HostedPoll, Mine, Question, SessionState } from './types.ts';

// The path the server listens on for WebSocket connections
export const SOCKET_PATH = '/ws';

// The refusals a client acts on; every other error is only shown
export const UNKNOWN_USER = 'User not found';
export const UNKNOWN_SESSION = 'Session not found';

// Each request with what it sends and what it is answered with.
//
// A connection starts with IDENTIFY and is that user until it closes, so no other request names a user. A user ID is a
// secret (whoever has it can act as that user, unless they signed in): it is only ever sent to its own user, never in a
// SessionState.
export type Requests = {
  // null asks for a new user. With the access token of somebody who is signed in, the connection is their account, and what
  // `userId` hosted becomes theirs. `signedIn` is missing when nobody is, and false when that could not be checked now. An older
  // server knows neither, and nobody is signed in there.
  IDENTIFY: { payload: { userId: string | null; token?: string | null }; reply: { userId: string; signedIn?: boolean } };
  // The polls that this user hosts, the newest first
  MY_POLLS: { payload: null; reply: HostedPoll[] };
  GET_QUESTIONS: { payload: null; reply: Question[] };
  CREATE_SESSION: { payload: { questionId: string }; reply: { sessionId: string } };
  // Starts the SESSION_STATE updates. It does not make the user a participant: PARTICIPATE and ANSWER do. `elsewhere` says
  // whether another connection of theirs is in the session. An older server leaves that and `mine` out
  JOIN_SESSION: {
    payload: { sessionId: string };
    reply: { isHost: boolean; state: SessionState; mine?: Mine; elsewhere?: boolean };
  };

  // About the session this connection joined
  PARTICIPATE: { payload: null; reply: null };
  ANSWER: { payload: { answerId: string }; reply: null };
  OPT_OUT: { payload: null; reply: null };
  // Host only. REVEAL names the question the host sees, so a late click cannot reveal the next one
  REVEAL: { payload: { questionId: string }; reply: null };
  NEXT_QUESTION: { payload: { questionId: string }; reply: null };

  // Lets a page tell a dead connection from a quiet one (it cannot see protocol pings)
  PING: { payload: null; reply: null };
};

export type RequestType = keyof Requests;
export type Payload<T extends RequestType> = Requests[T]['payload'];
export type Reply<T extends RequestType> = Requests[T]['reply'];

export type ServerMessage =
  | { type: 'REPLY'; id: number; payload: Reply<RequestType> }
  // id is null when the message was too broken to have one
  | { type: 'ERROR'; id: number | null; error: string }
  // The same for everyone but `mine`, which is about the user that it is sent to. An older server leaves that out
  | { type: 'SESSION_STATE'; payload: SessionState; mine?: Mine };

// Reads untrusted data as an object whose fields are all still unchecked, or null if it is not an object
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
