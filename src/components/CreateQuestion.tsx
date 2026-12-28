import { useEffect, useState } from 'react';
import type { Question } from '../../shared/types.ts';
import { navigate } from '../router.ts';
import { useConnection } from '../services/connectionContext.ts';
import { askQuestion } from '../services/poll.ts';
import { loadSessionId, saveSessionId } from '../services/session.ts';

export function CreateQuestion() {
  const connection = useConnection();
  const [questions, setQuestions] = useState<Question[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => connection.onConnected(() => {
    connection.request('GET_QUESTIONS', null).then(setQuestions, () => undefined); // lost: asked again when connected
  }), [connection]);

  async function ask(questionId: string): Promise<void> {
    setAsking(true);
    setError('');
    try {
      saveSessionId(await askQuestion(connection, loadSessionId(), questionId));
      navigate('/question');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Something went wrong');
      setAsking(false);
    }
  }

  return (
    <div className="view create-question-view">
      <div className="card">
        <h1 className="card-title">Choose a Question Type</h1>
        {error && <p className="card-error" role="alert">{error}. Please try again.</p>}
        <div className="option-list">
          {questions.map(question => (
            <div key={question.id}>
              <button type="button" disabled={asking} onClick={() => void ask(question.id)}>{question.description}</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
