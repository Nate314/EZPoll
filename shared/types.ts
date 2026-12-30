export type Question = { id: string; description: string };
export type Answer = { id: string; description: string };
export type AnswerResult = Answer & { count: number };

// One of the polls that somebody hosts, with its latest question. Nobody knows the date (in milliseconds) of the oldest ones
export type HostedPoll = { sessionId: string; question: string; createdAt: number | null };

// What the server has of one user in the current round, on whichever device they did it
export type Mine = { counted: boolean; answerId: string | null };

// Everything a screen shows about a poll, the same for everyone in it. `round` goes up with every question the host
// asks, so asking the same question again can be told apart from an update to the current one.
type AskedQuestion = { sessionId: string; round: number; question: Question };
export type OpenState = AskedQuestion & { revealed: false; answers: Answer[]; answeredCount: number; participantCount: number };
export type RevealedState = AskedQuestion & { revealed: true; results: AnswerResult[]; responses: number };
export type SessionState = OpenState | RevealedState;
