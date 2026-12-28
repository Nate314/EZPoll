import { useSyncExternalStore } from 'react';

// What this tab remembers. sessionStorage, so two tabs are two visitors
const USER = 'user_guid';
const SESSION = 'session_guid';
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

// Whether a host counts as a participant of their own polls: yes, until they say otherwise
export const loadHostParticipates = (): boolean => sessionStorage.getItem(HOST_PARTICIPATES) !== '0';
export const saveHostParticipates = (participates: boolean): void =>
  sessionStorage.setItem(HOST_PARTICIPATES, participates ? '1' : '0');

// Opening the site at its root starts afresh, as a new user without a poll
export function forgetVisitor(): void {
  sessionStorage.removeItem(USER);
  saveSessionId(null);
}
