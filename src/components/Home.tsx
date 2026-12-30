import { navigate } from '../router.ts';
import { saveSessionId } from '../services/session.ts';
import { MyPolls } from './MyPolls.tsx';

export function Home() {
  // Without leaving the poll that this tab is in, the question would be asked there, and its results would be gone
  function startPoll(): void {
    saveSessionId(null);
    navigate('/createquestion');
  }

  return (
    <div className="view home-view">
      <div className="card">
        <h1 className="card-title">EZPoll</h1>
        <p className="card-subtitle">Create a live poll and share it with your audience in seconds.</p>
        <button type="button" onClick={startPoll}>New Poll</button>
        <MyPolls />
      </div>
    </div>
  );
}
