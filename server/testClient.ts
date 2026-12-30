import { WebSocket } from 'ws';
import { SOCKET_PATH, type Payload, type Reply, type RequestType, type ServerMessage } from '../shared/messages.ts';
import type { Mine, SessionState } from '../shared/types.ts';

type Answered = Extract<ServerMessage, { type: 'REPLY' | 'ERROR' }>;

// A raw connection, the way any script could talk to the server
export class TestClient {
  readonly ws: WebSocket;
  readonly states: SessionState[] = [];
  mine: Mine | undefined; // of the latest state
  readonly received: string[] = [];
  private nextId = 1;
  private readonly waiting = new Map<number | null, (message: Answered) => void>();

  constructor(serverUrl: string, origin?: string, headers?: Record<string, string>) {
    this.ws = new WebSocket(serverUrl.replace(/^http/, 'ws') + SOCKET_PATH, { origin, headers });
    this.ws.on('error', () => undefined); // reported by opened() and closed()
    this.ws.on('message', data => {
      this.received.push(String(data));
      const message = JSON.parse(String(data)) as ServerMessage;
      if (message.type === 'SESSION_STATE') {
        this.states.push(message.payload);
        this.mine = message.mine;
      } else this.waiting.get(message.id)?.(message);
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
