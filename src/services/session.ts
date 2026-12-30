import { useSyncExternalStore } from 'react';
import type { RememberedAnswer } from './poll.ts';

// What this tab remembers. sessionStorage, so two tabs are two visitors
const USER = 'user_guid';
const SESSION = 'session_guid';
const ANSWER = 'answer';
const HOST_PARTICIPATES = 'host_participates';

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const loadUserId = (): string | null => sessionStorage.getItem(USER);
export const saveUserId = (userId: string): void => sessionStorage.setItem(USER, userId);

export const loadSessionId = (): string | null => sessionStorage.getItem(SESSION);

export function saveSessionId(sessionId: string | null): void {
  if (sessionId === null) sessionStorage.removeItem(SESSION);
  else sessionStorage.setItem(SESSION, sessionId);
  for (const listener of listeners) listener();
}

export const useSessionId = (): string | null => useSyncExternalStore(subscribe, loadSessionId);

// The answer given last. The server forgets it when the page is left, also for a moment, such as to sign in
export function loadAnswer(sessionId: string): RememberedAnswer | null {
  const saved = JSON.parse(sessionStorage.getItem(ANSWER) ?? 'null') as (RememberedAnswer & { sessionId: string }) | null;
  return saved?.sessionId === sessionId ? saved : null;
}
export function saveAnswer(sessionId: string, round: number, answerId: string | null): void {
  if (answerId === null) sessionStorage.removeItem(ANSWER);
  else sessionStorage.setItem(ANSWER, JSON.stringify({ sessionId, round, answerId }));
}

// Whether a host counts as a participant of their own polls: yes, until they say otherwise
export const loadHostParticipates = (): boolean => sessionStorage.getItem(HOST_PARTICIPATES) !== '0';
export const saveHostParticipates = (participates: boolean): void =>
  sessionStorage.setItem(HOST_PARTICIPATES, participates ? '1' : '0');

// Opening the site at its root starts afresh, as a new user without a poll
export function forgetVisitor(): void {
  sessionStorage.removeItem(USER);
  sessionStorage.removeItem(ANSWER);
  saveSessionId(null);
}
