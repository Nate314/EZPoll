import { useEffect, useState } from 'react';
import { isGuid } from '../../shared/guid.ts';
import { navigate } from '../router.ts';
import { ConnectionLost } from '../services/connection.ts';
import { useConnection } from '../services/connectionContext.ts';
import { loadSessionId, saveSessionId } from '../services/session.ts';

const SHOWN_FOR_MS = 1000;

// Every address that is not a screen: an invite link (/<session ID>) leads to its poll, anything else to the poll this
// tab is in, or home
export function Loading({ path }: { path: string }) {
  const connection = useConnection();
  const [dots, setDots] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setDots(count => (count + 1) % 4), 250);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const invitedTo = path.slice(1).toLowerCase(); // as the server writes it
    let timer: ReturnType<typeof setTimeout> | undefined;
    const shownUntil = Date.now() + SHOWN_FOR_MS;
    const leave = () => {
      clearTimeout(timer);
      timer = setTimeout(() => navigate(loadSessionId() ? '/question' : '/home', { replace: true }), shownUntil - Date.now());
    };
    if (!isGuid(invitedTo)) {
      leave();
      return () => clearTimeout(timer);
    }

    let left = false;
    const stop = connection.onConnected(() => {
      connection.request('JOIN_SESSION', { sessionId: invitedTo }).then(() => invitedTo, error => {
        if (error instanceof ConnectionLost) throw error; // asked again when connected
        return null;
      }).then(sessionId => {
        if (left) return;
        saveSessionId(sessionId);
        leave();
      }).catch(() => undefined);
    });
    return () => {
      left = true;
      stop();
      clearTimeout(timer);
    };
  }, [path, connection]);

  return (
    <div className="view loading-view">
      <div className="card">
        <h1>loading{' .'.repeat(dots)}</h1>
      </div>
    </div>
  );
}
