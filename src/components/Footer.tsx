import type { MouseEvent } from 'react';
import { useSessionId } from '../services/session.ts';

// navigator.clipboard needs https, and EZPoll may run on plain http in a local network
function copy(text: string): void {
  const textArea = document.createElement('textarea');
  textArea.value = text;
  document.body.appendChild(textArea);
  textArea.select();
  document.execCommand('copy');
  textArea.remove();
}

export function Footer() {
  const sessionId = useSessionId();
  if (!sessionId) return null;
  const inviteLink = `${window.location.origin}/${sessionId}`;

  function copyLink(event: MouseEvent<HTMLButtonElement>): void {
    copy(inviteLink);
    event.currentTarget.focus(); // selecting the text took the focus
  }

  return (
    <footer>
      <div className="left">
        <span>Invite Link: </span>
        <span className="tooltip">
          <button id="invite-link" type="button" aria-describedby="invite-tooltip" onClick={copyLink}>{inviteLink}</button>
          <span className="tooltiptext" id="invite-tooltip">Copy to clipboard</span>
        </span>
      </div>
    </footer>
  );
}
