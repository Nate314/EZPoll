import { navigate } from '../router.ts';
import { MyPolls } from './MyPolls.tsx';

export function Home() {
  return (
    <div className="view home-view">
      <div className="card">
        <h1 className="card-title">EZPoll</h1>
        <p className="card-subtitle">Create a live poll and share it with your audience in seconds.</p>
        <button type="button" onClick={() => navigate('/createquestion')}>New Poll</button>
        <MyPolls />
      </div>
    </div>
  );
}
