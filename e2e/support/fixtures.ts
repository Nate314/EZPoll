import { expect, test as base, type Browser } from '@playwright/test';
import type { Question } from '../../shared/types.ts';
import { Actor } from './actor.ts';
import * as backend from './backend.ts';
import { config } from './config.ts';
import { Monitor } from './monitor.ts';

export const QUESTION_NAMES = ['Yes/No', 'Yes/No/Maybe', 'Star Rating', 'Fibonacci'] as const;
export type QuestionName = typeof QUESTION_NAMES[number];

/** Answer labels the seed data defines for each question type, in order. */
export const ANSWERS: Record<QuestionName, string[]> = {
  'Yes/No': ['Yes', 'No'],
  'Yes/No/Maybe': ['Yes', 'No', 'Maybe'],
  'Star Rating': ['0', '1', '2', '3', '4', '5'],
  Fibonacci: ['0', '1', '2', '3', '5', '8', '13', '100', 'coffee break'],
};

export interface ActorOptions {
  /**
   * known: a user created over a socket is pre-seeded into sessionStorage.
   * none: a fresh browser context, the app creates its own user.
   * stale: sessionStorage holds a user GUID the server does not know.
   */
  identity?: 'known' | 'none' | 'stale';
  sessionGuid?: string;
  userGuid?: string;
  colorScheme?: 'light' | 'dark' | 'no-preference';
  viewport?: { width: number; height: number };
  /** Skip the automatic "no console errors" check at teardown. */
  allowConsoleErrors?: boolean;
}

export interface Poll {
  host: Actor;
  hostGuid: string;
  sessionGuid: string;
  inviteUrl: string;
  type: QuestionName;
  /** A participant in a brand-new context opens the invite link. */
  join(options?: ActorOptions): Promise<Actor>;
}

interface Fixtures {
  newActor: (options?: ActorOptions) => Promise<Actor>;
  createPoll: (type: QuestionName, options?: { via?: 'socket' | 'ui' } & ActorOptions) => Promise<Poll>;
}

interface WorkerFixtures {
  questions: Record<string, Question>;
}

const randomGuid = () => crypto.randomUUID();

async function makeActor(browser: Browser, options: ActorOptions): Promise<Actor> {
  const { identity = 'known' } = options;
  const context = await browser.newContext({
    baseURL: config.baseUrl,
    colorScheme: options.colorScheme,
    viewport: options.viewport,
  });
  const seed: Record<string, string> = {};
  if (identity === 'known') seed.user_guid = options.userGuid ?? await backend.newUser();
  if (identity === 'stale') seed.user_guid = options.userGuid ?? randomGuid();
  if (options.sessionGuid) seed.session_guid = options.sessionGuid;
  // Only seeds keys that are missing, so reloads keep whatever the app stored since.
  await context.addInitScript(values => {
    try {
      for (const [key, value] of Object.entries(values)) {
        if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value as string);
      }
    } catch { /* storage unavailable */ }
  }, seed);
  const page = await context.newPage();
  const monitor = new Monitor();
  monitor.attach(page);
  return new Actor(context, page, monitor, config.baseUrl);
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  questions: [async ({}, use) => {
    const list = await backend.questionTypes();
    await use(Object.fromEntries(list.map(q => [q.description, q])));
  }, { scope: 'worker' }],

  newActor: async ({ browser }, use) => {
    const actors: { actor: Actor; allowConsoleErrors: boolean }[] = [];
    await use(async (options = {}) => {
      const actor = await makeActor(browser, options);
      actors.push({ actor, allowConsoleErrors: !!options.allowConsoleErrors });
      return actor;
    });
    const problems = actors
      .filter(x => !x.allowConsoleErrors)
      .flatMap(x => [...x.actor.monitor.consoleErrors, ...x.actor.monitor.pageErrors]);
    for (const { actor } of actors) await actor.close().catch(() => undefined);
    expect(problems, 'console errors or uncaught page errors during the test').toEqual([]);
  },

  createPoll: async ({ newActor, questions }, use) => {
    await use(async (type, options = {}) => {
      const { via = 'socket', ...actorOptions } = options;
      const question = questions[type];
      if (!question) throw new Error(`question type ${type} is not seeded`);
      let host: Actor;
      let hostGuid: string;
      if (via === 'ui') {
        host = await newActor({ ...actorOptions, identity: 'known' });
        await host.createPollViaUi(type);
        hostGuid = (await host.userGuid())!;
      } else {
        hostGuid = await backend.newUser();
        const sessionGuid = await backend.createSession(hostGuid, question.id);
        host = await newActor({ ...actorOptions, identity: 'known', userGuid: hostGuid, sessionGuid });
        await host.openQuestion();
      }
      const inviteUrl = await host.inviteUrl();
      const sessionGuid = (await host.sessionGuid())!;
      return {
        host, hostGuid, sessionGuid, inviteUrl, type,
        join: async (joinOptions = {}) => {
          const participant = await newActor(joinOptions);
          await participant.openInvite(inviteUrl);
          return participant;
        },
      };
    });
  },
});

export { expect };
