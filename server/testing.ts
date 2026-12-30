import type { AddressInfo } from 'node:net';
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
  const app = await createServer(config);
  await new Promise<void>(resolve => app.server.listen(config.port, '127.0.0.1', resolve));
  const { port } = app.server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, port, stop: app.close };
}

// Waits for something that happens shortly, such as another connection's update arriving
export async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
