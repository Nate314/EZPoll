import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { QUESTIONS } from './questions.ts';

// A response is a participant of the current round; its answer_id is null until they answer
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY, description TEXT NOT NULL, sort_order INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS answers (
    id TEXT PRIMARY KEY, question_id TEXT NOT NULL REFERENCES questions(id),
    description TEXT NOT NULL, sort_order INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY) STRICT;
  -- Who signed in, by their ID at Auth0. The others in users are visitors, who are known by their ID there alone
  CREATE TABLE IF NOT EXISTS accounts (auth0_id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id)) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES users(id), question_id TEXT NOT NULL REFERENCES questions(id),
    round INTEGER NOT NULL DEFAULT 1, revealed INTEGER NOT NULL DEFAULT 0, created_at INTEGER
  ) STRICT;
  CREATE TABLE IF NOT EXISTS responses (
    session_id TEXT NOT NULL REFERENCES sessions(id), user_id TEXT NOT NULL REFERENCES users(id),
    answer_id TEXT REFERENCES answers(id), PRIMARY KEY (session_id, user_id)
  ) STRICT;
`;

// `file` is ':memory:' or a path; a path's folder is created when missing
export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file); // enforces foreign keys by default
  db.exec('PRAGMA journal_mode = WAL');
  db.exec(SCHEMA);
  // Databases from before there were accounts. Nobody knows when their sessions started
  const columns = db.prepare('PRAGMA table_info(sessions)').all();
  if (!columns.some(({ name }) => name === 'created_at')) db.exec('ALTER TABLE sessions ADD COLUMN created_at INTEGER');

  const addQuestion = db.prepare('INSERT OR IGNORE INTO questions (id, description, sort_order) VALUES (?, ?, ?)');
  const addAnswer = db.prepare('INSERT OR IGNORE INTO answers (id, question_id, description, sort_order) VALUES (?, ?, ?, ?)');
  QUESTIONS.forEach((question, i) => {
    addQuestion.run(question.id, question.description, i);
    question.answers.forEach(([id, description], j) => addAnswer.run(id, question.id, description, j));
  });

  // An open poll counts who is connected, and nobody is yet. Clients that come back send their answer again.
  db.exec('DELETE FROM responses WHERE session_id IN (SELECT id FROM sessions WHERE revealed = 0)');
  return db;
}
