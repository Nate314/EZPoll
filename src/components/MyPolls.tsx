import { useEffect, useState } from 'react';
import type { HostedPoll } from '../../shared/types.ts';
import { useConnection } from '../services/connectionContext.ts';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

// The polls of somebody who is signed in. Each link is the invite link, which leads its host back to hosting
export function MyPolls() {
  const connection = useConnection();
  const [polls, setPolls] = useState<HostedPoll[]>([]);

  useEffect(() => connection.onConnected(() => {
    if (connection.isSignedIn()) connection.request('MY_POLLS', null).then(setPolls, () => undefined);
    else setPolls([]); // signed out, maybe in another tab
  }), [connection]);

  if (polls.length === 0) return null;
  return (
    <section className="my-polls">
      <h2>My polls</h2>
      <ul>
        {polls.map(({ sessionId, question, createdAt }) => (
          <li key={sessionId}>
            <a href={`/${sessionId}`}>
              {question}
              {createdAt !== null && <time dateTime={new Date(createdAt).toISOString()}>{dateFormat.format(createdAt)}</time>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
