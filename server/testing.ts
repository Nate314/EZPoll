import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { SOCKET_PATH, type Payload, type Reply, type RequestType, type ServerMessage } from '../shared/messages.ts';
import type { SessionState } from '../shared/types.ts';
import { createServer } from './app.ts';
import { loadConfig, type Config } from './config.ts';

export const YES_NO = 'f4206876-64bc-41b4-a54a-114239c88b91';
export const YES = '3713bc74-b590-4550-8950-531fb807b0d7';
export const NO = 'd74a5325-361f-4edb-bacd-a298bb405ea8';
export const FIBONACCI = 'b6f8c53a-3643-43b9-9c11-a9143cdfd4ef';
export const EIGHT = 'd42ed2f8-fc22-429a-addc-aafc9efa07e3';
export const UNKNOWN = '123e4567-e89b-42d3-a456-426614174000';

export type TestServer = { url: string; port: number; stop(): Promise<void> };

// The real server on a free port (or `port`), with its polls in memory
export async function startServer(overrides: Partial<Config> = {}): Promise<TestServer> {
  const config = { ...loadConfig({}), port: 0, databasePath: ':memory:', createLimitPerMinute: 1000, ...overrides };
  const app = createServer(config);
  await new Promise<void>(resolve => app.server.listen(config.port, '127.0.0.1', resolve));
  const { port } = app.server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, port, stop: app.close };
}

type Answered = Extract<ServerMessage, { type: 'REPLY' | 'ERROR' }>;

// A raw connection, the way any script could talk to the server
export class TestClient {
  readonly ws: WebSocket;
  readonly states: SessionState[] = [];
  readonly received: string[] = [];
  private nextId = 1;
  private readonly waiting = new Map<number | null, (message: Answered) => void>();

  constructor(serverUrl: string, origin?: string) {
    this.ws = new WebSocket(serverUrl.replace(/^http/, 'ws') + SOCKET_PATH, { origin });
    this.ws.on('error', () => undefined); // reported by opened() and closed()
    this.ws.on('message', data => {
      this.received.push(String(data));
      const message = JSON.parse(String(data)) as ServerMessage;
      if (message.type === 'SESSION_STATE') this.states.push(message.payload);
      else this.waiting.get(message.id)?.(message);
    });
  }

  static async connect(serverUrl: string, userId?: string | null, origin?: string): Promise<TestClient> {
    const client = new TestClient(serverUrl, origin);
    await client.opened();
    if (userId !== undefined) await client.ok('IDENTIFY', { userId });
    return client;
  }

  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }

  closed(): Promise<number> {
    return new Promise(resolve => this.ws.once('close', resolve));
  }

  // Sends anything at all and resolves with the answer to `id`
  raw(text: string, id: number | null): Promise<Answered> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no answer to ${text.slice(0, 100)}`)), 5000);
      this.waiting.set(id, message => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(message);
      });
      this.ws.send(text);
    });
  }

  send(type: string, payload: unknown): Promise<Answered> {
    const id = this.nextId++;
    return this.raw(JSON.stringify({ id, type, payload }), id);
  }

  async ok<T extends RequestType>(type: T, payload: Payload<T>): Promise<Reply<T>> {
    const message = await this.send(type, payload);
    if (message.type === 'ERROR') throw new Error(`${type}: ${message.error}`);
    return message.payload as Reply<T>;
  }

  // The error a request is refused with, or undefined when it went through
  async error(type: string, payload: unknown): Promise<string | undefined> {
    const message = await this.send(type, payload);
    return message.type === 'ERROR' ? message.error : undefined;
  }

  close(): void {
    this.ws.close();
  }
}

// Waits for something that happens shortly, such as another connection's update arriving
export async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
