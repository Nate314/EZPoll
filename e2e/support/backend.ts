import { TestClient } from '../../server/testClient.ts';
import type { Question } from '../../shared/types.ts';
import { config } from './config.ts';

// Sets up users and sessions over a socket of its own, without a browser

async function as<T>(userId: string | null, use: (client: TestClient, userId: string) => Promise<T>): Promise<T> {
  const client = await TestClient.connect(config.baseUrl);
  try {
    return await use(client, (await client.ok('IDENTIFY', { userId })).userId);
  } finally {
    client.close();
  }
}

export const newUser = (): Promise<string> => as(null, async (_client, userId) => userId);

export const questionTypes = (): Promise<Question[]> => as(null, client => client.ok('GET_QUESTIONS', null));

export const createSession = (hostId: string, questionId: string): Promise<string> =>
  as(hostId, async client => (await client.ok('CREATE_SESSION', { questionId })).sessionId);

export async function userExists(userId: string): Promise<boolean> {
  const client = await TestClient.connect(config.baseUrl);
  const error = await client.error('IDENTIFY', { userId });
  client.close();
  return error === undefined;
}
