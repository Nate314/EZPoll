import { UNKNOWN_SESSION } from '../../shared/messages.ts';
import type { Mine, SessionState } from '../../shared/types.ts';
import { ConnectionLost, RequestRefused, type Connection } from './connection.ts';

const isUnknownSession = (error: unknown) => error instanceof RequestRefused && error.message === UNKNOWN_SESSION;

export type PollView = {
  state: SessionState | null; // null until the server answered
  isHost: boolean;
  selectedId: string | null; // the answer this visitor chose in the current round
  participating: boolean; // hosts only: whether they count as a participant
  gone: boolean; // the server does not know this session
};

// The answer that this tab gave last, for after the page is loaded again, such as by signing in
export type RememberedAnswer = { round: number; answerId: string };

export type Poll = ReturnType<typeof createPoll>;

// One visitor's side of a poll. Whenever the connection is made, or made again, it joins the session and counts the
// visitor with the answer they chose; the server stopped counting them when the old connection closed.
//
// Somebody can be in it on several devices, or in several tabs. The server then still has what they chose last, on whichever
// one, so that counts more than what this one remembers. Only a click that the server has not confirmed counts more still.
export function createPoll(
  connection: Connection, sessionId: string, hostParticipates: boolean, remembered: RememberedAnswer | null = null
) {
  const listeners = new Set<() => void>();
  let view: PollView = { state: null, isHost: false, selectedId: null, participating: hostParticipates, gone: false };
  let joined = false; // updates only mean something once JOIN_SESSION told whether this is the host
  let unconfirmed = false; // whether the visitor chose something that the server has not confirmed
  let underway = 0; // requests about that
  let mine: Mine | undefined; // what the server has of this visitor
  let revealRound: number | null = null; // the round whose results the host asked for, until the server answers

  function update(changes: Partial<PollView>): void {
    view = { ...view, ...changes };
    for (const listener of [...listeners]) listener();
  }

  // Without a connection there is nothing to do: joining again ends up here
  function takePart(): void {
    if (!connection.isConnected() || !joined || !view.state || view.state.revealed) return;
    const optedOut = view.isHost && !view.participating;
    if (optedOut && !unconfirmed) return; // the server counts nobody by itself
    const request = optedOut ? connection.request('OPT_OUT', null)
      : view.selectedId !== null ? connection.request('ANSWER', { answerId: view.selectedId })
      : connection.request('PARTICIPATE', null);
    underway += 1;
    request.then(() => true, error => !(error instanceof ConnectionLost)).then(answered => {
      underway -= 1;
      if (!answered || underway > 0) return;
      // Refused means that the host just moved on or showed the results, and that update is on its way
      unconfirmed = false;
      follow();
    });
  }

  // Shows what the server has of this visitor, which another device of theirs may have changed. The update with their own
  // last choice comes before its answer
  function follow(): void {
    if (view.state?.revealed) unconfirmed = false; // too late
    if (!mine || !view.state || unconfirmed || underway > 0) return;
    const participating = view.isHost && !view.state.revealed ? mine.counted : view.participating;
    if (mine.answerId !== view.selectedId || participating !== view.participating) update({ selectedId: mine.answerId, participating });
  }

  // Kept until the server answers, and only sent after taking part: a reveal is final, so after a dropped connection it
  // must not overtake the host's own answer
  function sendReveal(): void {
    if (revealRound === null || !connection.isConnected() || !joined || !view.state) return;
    if (view.state.revealed || view.state.round !== revealRound) {
      revealRound = null;
      return;
    }
    connection.request('REVEAL', { questionId: view.state.question.id }).then(() => { revealRound = null; }, error => {
      if (!(error instanceof ConnectionLost)) revealRound = null;
    });
  }

  // An answer belongs to one round, also when the next one asks the same question
  function withState(state: SessionState): Partial<PollView> {
    if (state.round === (view.state?.round ?? remembered?.round)) return view.state ? { state } : { state, selectedId: remembered!.answerId };
    unconfirmed = false;
    return { state, selectedId: null };
  }

  function join(): void {
    joined = false;
    connection.request('JOIN_SESSION', { sessionId }).then(reply => {
      joined = true;
      mine = reply.mine;
      update({ isHost: reply.isHost, ...withState(reply.state) });
      if (reply.elsewhere || reply.state.revealed) follow();
      takePart();
      sendReveal();
    }, error => {
      if (isUnknownSession(error)) update({ gone: true });
    });
  }

  function receive(state: SessionState, nowMine?: Mine): void {
    if (!joined || state.sessionId !== sessionId) return;
    const newRound = state.round !== view.state?.round;
    mine = nowMine;
    update(withState(state));
    // Nobody is counted in a new round yet, which says nothing about who wants to be
    if (newRound) takePart();
    else follow();
  }

  return {
    view: () => view,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Returns how to stop
    start(): () => void {
      const stopState = connection.onState(receive);
      const stopConnected = connection.onConnected(join);
      return () => {
        stopState();
        stopConnected();
      };
    },

    select(answerId: string): void {
      if (view.isHost && !view.participating) return;
      unconfirmed = true;
      update({ selectedId: answerId });
      takePart();
    },

    setParticipating(participating: boolean): void {
      unconfirmed = true;
      update({ participating, selectedId: null });
      takePart();
    },

    reveal(): void {
      revealRound = view.state?.round ?? null;
      sendReveal();
    },
  };
}

// Asks a question in the visitor's session, or in a new one when they have none or the server no longer knows it.
// A guest cannot ask in someone else's session, so they stay where it is. Returns the session to show.
export async function askQuestion(connection: Connection, sessionId: string | null, questionId: string): Promise<string> {
  if (sessionId !== null) {
    try {
      const { isHost } = await connection.request('JOIN_SESSION', { sessionId });
      if (isHost) await connection.request('NEXT_QUESTION', { questionId });
      return sessionId;
    } catch (error) {
      if (!isUnknownSession(error)) throw error;
    }
  }
  return (await connection.request('CREATE_SESSION', { questionId })).sessionId;
}
