import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { UNKNOWN_SESSION } from '../shared/messages.ts';
import type { Answer, AnswerResult, HostedPoll, Mine, Question, SessionState } from '../shared/types.ts';

// A request that is refused; the message is meant for the person who asked
export class PollError extends Error {
  override name = 'PollError';
}

type SessionRow = { id: string; host_id: string; question_id: string; round: number; revealed: number };

export type Polls = ReturnType<typeof createPolls>;

// The rules of a poll. Every method that is about a session throws a PollError when it does not exist.
export function createPolls(db: DatabaseSync) {
  const selectQuestion = db.prepare('SELECT id, description FROM questions WHERE id = ?');
  const selectQuestions = db.prepare('SELECT id, description FROM questions ORDER BY sort_order');
  const selectAnswers = db.prepare('SELECT id, description FROM answers WHERE question_id = ? ORDER BY sort_order');
  const selectAnswer = db.prepare('SELECT 1 FROM answers WHERE id = ? AND question_id = ?');
  const selectVisitor = db.prepare('SELECT 1 FROM users WHERE id = ? AND id NOT IN (SELECT user_id FROM accounts)');
  const selectAccount = db.prepare('SELECT user_id FROM accounts WHERE auth0_id = ?');
  const insertAccount = db.prepare('INSERT INTO accounts (auth0_id, user_id) VALUES (?, ?)');
  const moveSessions = db.prepare('UPDATE sessions SET host_id = ? WHERE host_id = ?');
  // By rowid, because sessions from before there were accounts have no date
  const selectHosted = db.prepare(
    'SELECT s.id AS sessionId, q.description AS question, s.created_at AS createdAt FROM sessions s ' +
    'JOIN questions q ON q.id = s.question_id WHERE s.host_id = ? ORDER BY s.rowid DESC'
  );
  const insertUser = db.prepare('INSERT INTO users (id) VALUES (?)');
  const selectSession = db.prepare('SELECT id, host_id, question_id, round, revealed FROM sessions WHERE id = ?');
  const insertSession = db.prepare('INSERT INTO sessions (id, host_id, question_id, created_at) VALUES (?, ?, ?, ?)');
  const revealSession = db.prepare('UPDATE sessions SET revealed = 1 WHERE id = ?');
  const askQuestion = db.prepare('UPDATE sessions SET question_id = ?, round = round + 1, revealed = 0 WHERE id = ?');
  const insertParticipant = db.prepare('INSERT OR IGNORE INTO responses (session_id, user_id) VALUES (?, ?)');
  const upsertAnswer = db.prepare(
    'INSERT INTO responses (session_id, user_id, answer_id) VALUES (?, ?, ?) ' +
    'ON CONFLICT (session_id, user_id) DO UPDATE SET answer_id = excluded.answer_id'
  );
  const selectResponse = db.prepare('SELECT answer_id FROM responses WHERE session_id = ? AND user_id = ?');
  const deleteResponse = db.prepare('DELETE FROM responses WHERE session_id = ? AND user_id = ?');
  const deleteResponses = db.prepare('DELETE FROM responses WHERE session_id = ?');
  const countResponses = db.prepare(
    'SELECT COUNT(*) AS participantCount, COUNT(answer_id) AS answeredCount FROM responses WHERE session_id = ?'
  );
  // Driven from answers, so the ones nobody chose are listed too
  const selectResults = db.prepare(
    'SELECT a.id, a.description, COUNT(r.user_id) AS count FROM answers a ' +
    'LEFT JOIN responses r ON r.answer_id = a.id AND r.session_id = ? ' +
    'WHERE a.question_id = ? GROUP BY a.id ORDER BY a.sort_order'
  );

  function sessionOf(sessionId: string): SessionRow {
    const row = selectSession.get(sessionId);
    if (!row) throw new PollError(UNKNOWN_SESSION);
    return row as SessionRow;
  }

  function questionOf(questionId: string): Question {
    const row = selectQuestion.get(questionId);
    if (!row) throw new PollError('Question not found');
    return { ...row } as Question;
  }

  function hostedSession(sessionId: string, userId: string): SessionRow {
    const session = sessionOf(sessionId);
    if (session.host_id !== userId) throw new PollError('Only the host can do that');
    return session;
  }

  function createUser(): string {
    const id = randomUUID();
    insertUser.run(id);
    return id;
  }

  const isVisitor = (userId: string): boolean => selectVisitor.get(userId) !== undefined;

  return {
    createUser,

    // Whether an ID alone is enough to be this user. For an account it is not
    isVisitor,

    // The user of somebody who is signed in. What they did in this tab before, as a visitor, becomes theirs
    signIn(auth0Id: string, visitorId: string | null): string {
      const visitor = visitorId !== null && isVisitor(visitorId) ? visitorId : null;
      const account = selectAccount.get(auth0Id) as { user_id: string } | undefined;
      if (account) {
        if (visitor !== null) moveSessions.run(account.user_id, visitor);
        return account.user_id;
      }
      const userId = visitor ?? createUser();
      insertAccount.run(auth0Id, userId);
      return userId;
    },

    questions: (): Question[] => selectQuestions.all() as Question[],

    createSession(hostId: string, questionId: string): string {
      questionOf(questionId);
      const id = randomUUID();
      insertSession.run(id, hostId, questionId, Date.now());
      return id;
    },

    // Every session of this host, the newest first
    hostedBy: (userId: string): HostedPoll[] => selectHosted.all(userId) as HostedPoll[],

    mine(sessionId: string, userId: string): Mine {
      const response = selectResponse.get(sessionId, userId) as { answer_id: string | null } | undefined;
      return { counted: response !== undefined, answerId: response?.answer_id ?? null };
    },

    isHost: (sessionId: string, userId: string): boolean => sessionOf(sessionId).host_id === userId,

    state(sessionId: string): SessionState {
      const { round, revealed, question_id } = sessionOf(sessionId);
      const asked = { sessionId, round, question: questionOf(question_id) };
      if (revealed) {
        const results = selectResults.all(sessionId, question_id) as AnswerResult[];
        return { ...asked, revealed: true, results, responses: results.reduce((sum, { count }) => sum + count, 0) };
      }
      const counts = countResponses.get(sessionId) as { participantCount: number; answeredCount: number };
      return { ...asked, revealed: false, answers: selectAnswers.all(question_id) as Answer[], ...counts };
    },

    // Counts the user without an answer; one they already gave stays. Results that are shown no longer change
    participate(sessionId: string, userId: string): void {
      if (!sessionOf(sessionId).revealed) insertParticipant.run(sessionId, userId);
    },

    answer(sessionId: string, userId: string, answerId: string): void {
      const session = sessionOf(sessionId);
      if (session.revealed) throw new PollError('The results are already shown');
      if (!selectAnswer.get(answerId, session.question_id)) {
        throw new PollError('That is not an answer to the current question');
      }
      upsertAnswer.run(sessionId, userId, answerId);
    },

    // The user left or no longer wants to be counted
    optOut(sessionId: string, userId: string): void {
      if (!sessionOf(sessionId).revealed) deleteResponse.run(sessionId, userId);
    },

    reveal(sessionId: string, userId: string, questionId: string): void {
      if (hostedSession(sessionId, userId).question_id !== questionId) {
        throw new PollError('That is not the current question');
      }
      revealSession.run(sessionId);
    },

    nextQuestion(sessionId: string, userId: string, questionId: string): void {
      hostedSession(sessionId, userId);
      questionOf(questionId);
      deleteResponses.run(sessionId);
      askQuestion.run(questionId, sessionId);
    },
  };
}
