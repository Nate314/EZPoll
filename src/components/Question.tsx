import { useEffect, useState, useSyncExternalStore } from 'react';
import type { OpenState, RevealedState } from '../../shared/types.ts';
import { navigate } from '../router.ts';
import { useConnection } from '../services/connectionContext.ts';
import { createPoll, type Poll, type PollView } from '../services/poll.ts';
import { loadAnswer, loadHostParticipates, saveAnswer, saveHostParticipates, saveSessionId, useSessionId } from '../services/session.ts';

const optionClass = (selected: boolean) => (selected ? 'btnselected' : undefined);

// The poll this tab is in; without one there is nothing to show here
export function Question() {
  const sessionId = useSessionId();
  useEffect(() => {
    if (!sessionId) navigate('/notfound', { replace: true });
  }, [sessionId]);
  return sessionId ? <CurrentPoll key={sessionId} sessionId={sessionId} /> : null;
}

function CurrentPoll({ sessionId }: { sessionId: string }) {
  const connection = useConnection();
  const [poll] = useState(() => createPoll(connection, sessionId, loadHostParticipates(), loadAnswer(sessionId)));
  const view = useSyncExternalStore(poll.subscribe, poll.view);
  const { state, gone, selectedId } = view;
  const round = state?.round;

  useEffect(() => poll.start(), [poll]);
  useEffect(() => {
    if (round !== undefined) saveAnswer(sessionId, round, selectedId);
  }, [sessionId, round, selectedId]);
  useEffect(() => {
    if (gone) saveSessionId(null);
  }, [gone]);

  return (
    <div className="view question-view">
      <div className="card">
        {state && <h1>{state.question.description} ?</h1>}
        {state && (state.revealed
          ? <Results state={state} view={view} />
          : <Answers state={state} view={view} poll={poll} />)}
      </div>
    </div>
  );
}

function Answers({ state, view, poll }: { state: OpenState; view: PollView; poll: Poll }) {
  const { isHost, participating, selectedId } = view;

  function changeParticipating(next: boolean): void {
    saveHostParticipates(next);
    poll.setParticipating(next);
  }

  return (
    <>
      <div className="option-list">
        {state.answers.map(answer => (
          <div key={answer.id}>
            <button type="button" className={optionClass(answer.id === selectedId)}
              disabled={isHost && !participating} onClick={() => poll.select(answer.id)}>
              {answer.description}
            </button>
          </div>
        ))}
      </div>
      <div className="status-block">
        <h2>{state.answeredCount} / {state.participantCount} participants have answered . . .</h2>
        {isHost && (
          <>
            <label className="host-participates">
              <input type="checkbox" checked={participating} onChange={event => changeParticipating(event.target.checked)} />
              Count me as a participant
            </label>
            <button type="button" onClick={poll.reveal}>Show Results</button>
          </>
        )}
      </div>
    </>
  );
}

function Results({ state, view }: { state: RevealedState; view: PollView }) {
  return (
    <div className="results-block">
      {state.results.map(({ id, description, count }) => {
        const percent = state.responses > 0 ? (100 * count) / state.responses : 0;
        return (
          <div className="result-row" key={id}>
            <button type="button" className={optionClass(id === view.selectedId)}>{description}</button>
            <div className="result-meta">
              <progress value={percent} max={100} />
              <div className="result-percent">{Math.round(percent)}% ({count}/{state.responses})</div>
            </div>
          </div>
        );
      })}
      {view.isHost && <button type="button" onClick={() => navigate('/createquestion')}>NextQuestion</button>}
    </div>
  );
}
