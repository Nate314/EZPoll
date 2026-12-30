import path from 'node:path';

export type Config = {
  port: number;
  databasePath: string; // or ':memory:'
  distDir: string; // the built client
  allowedOrigins: string[]; // sites other than this server's own that may connect, such as the client on Firebase
  createLimitPerMinute: number; // new users, and new sessions, per address
  trustProxy: boolean; // exactly one proxy is in front, which adds the visitor's address to X-Forwarded-For
  signIn: NodeJS.ProcessEnv; // the variables that decide whose sign-ins count; see openUsersAuth in @nathangawith/users/server
  heartbeatMs: number; // a connection that misses one ping is dropped at the next
};

const ROOT = path.join(import.meta.dirname, '..');

function positive(name: string, value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${name} must be a positive whole number`);
  return number;
}

function parseTrustProxy(value: string | undefined): boolean {
  if (value && value !== '1') throw new Error('TRUST_PROXY must be 1 or empty');
  return value === '1';
}

export function loadConfig(env: Partial<Record<string, string>>): Config {
  return {
    port: positive('PORT', env.PORT, 3000),
    databasePath: env.DATABASE_PATH || path.join(ROOT, 'data', 'ezpoll.sqlite'),
    distDir: path.join(ROOT, env.DIST_DIR || 'dist'),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim()).filter(Boolean),
    createLimitPerMinute: positive('CREATE_LIMIT_PER_MINUTE', env.CREATE_LIMIT_PER_MINUTE, 20),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    signIn: { LOCAL_SIGN_IN: env.LOCAL_SIGN_IN, USERS_CONFIG: env.USERS_CONFIG, PUBLISHED: env.PUBLISHED },
    heartbeatMs: 15_000,
  };
}
