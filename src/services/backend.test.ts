import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { findBackend } from './backend.ts';

const LIST = 'https://list.example/api/backends';
const HOME = 'https://home.example/ezpoll';
const GOOGLE = 'https://google.example';
const SITE = 'https://ezpoll.example';

mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 5, 12) });

const settle = () => new Promise(resolve => setImmediate(resolve));

// Somebody who opens the page again and again, in a browser that keeps what the page saves
class Visitor {
  readonly saved = new Map<string, string>();
  readonly asked: string[] = [];
  readonly loadedAgain: string[] = []; // the address of the page, each time
  keepsNothing = false;
  address = '';
  list: () => Promise<Response>;

  constructor(server: string) {
    this.list = async () => Response.json({ other: 'https://other.example', ezpoll: server });
  }

  open(address = `${SITE}/home`, builtIn = HOME): string {
    this.address = address;
    const page = {
      location: { href: address, reload: () => this.loadedAgain.push(this.address) },
      history: { replaceState: (_state: unknown, _title: string, to: string) => { this.address = to; } },
      localStorage: {
        getItem: (key: string) => this.saved.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (this.keepsNothing) throw new Error('The storage is full');
          this.saved.set(key, value);
        },
      },
      fetch: (url: string) => {
        this.asked.push(url);
        return this.list();
      },
    };
    return findBackend(LIST, builtIn, page as unknown as Parameters<typeof findBackend>[2]);
  }
}

test('a first visit uses the address from config.json and does not wait for the list', async () => {
  const visitor = new Visitor(GOOGLE);
  visitor.list = () => new Promise(() => {});
  assert.equal(visitor.open(), HOME);
  await settle();
  assert.deepEqual(visitor.asked, [LIST]);
  assert.deepEqual(visitor.loadedAgain, []);
});

test('when the server has moved, the page loads once more, with the new address', async () => {
  const visitor = new Visitor(GOOGLE);
  assert.equal(visitor.open(), HOME);
  await settle();
  assert.equal(visitor.loadedAgain.length, 1);
  assert.equal(visitor.open(), GOOGLE);
  await settle();
  assert.equal(visitor.loadedAgain.length, 1);
});

test('it loads the address that the page was opened at: an invite link is gone from the address by then', async () => {
  const visitor = new Visitor(GOOGLE);
  visitor.open(`${SITE}/0aa6e8c1-3f0c-4b51-9d0e-6a4b8f1f7c11`);
  visitor.address = `${SITE}/home`;
  await settle();
  assert.deepEqual(visitor.loadedAgain, [`${SITE}/0aa6e8c1-3f0c-4b51-9d0e-6a4b8f1f7c11`]);
});

test('nothing happens while the list names the address in use', async () => {
  const visitor = new Visitor(HOME);
  visitor.open();
  await settle();
  assert.deepEqual(visitor.loadedAgain, []);
  assert.equal(visitor.saved.size, 0);
});

for (const [what, answer] of Object.entries<() => Promise<Response>>({
  'is down': async () => { throw new TypeError('Failed to fetch'); },
  'refuses': async () => Response.json({ ezpoll: HOME }, { status: 500 }),
  'is a page': async () => new Response('<!doctype html>'),
  'is null': async () => Response.json(null),
  'does not know EZPoll': async () => Response.json({ other: HOME }),
  'has an address without https': async () => Response.json({ ezpoll: 'http://home.example' }),
})) {
  test(`a list that ${what} changes nothing`, async () => {
    const visitor = new Visitor(GOOGLE);
    visitor.open();
    await settle();
    mock.timers.tick(24 * 60 * 60_000);
    visitor.list = answer;
    assert.equal(visitor.open(), GOOGLE);
    await settle();
    assert.equal(visitor.loadedAgain.length, 1);
    assert.equal(visitor.open(), GOOGLE);
  });
}

test('an answer after five seconds is for the next page, as somebody may be voting by then', async () => {
  const visitor = new Visitor(GOOGLE);
  let answer!: (response: Response) => void;
  visitor.list = () => new Promise(resolve => { answer = resolve; });
  visitor.open();
  mock.timers.tick(5_001);
  answer(Response.json({ ezpoll: GOOGLE }));
  await settle();
  assert.deepEqual(visitor.loadedAgain, []);
  assert.equal(visitor.open(), GOOGLE);
});

test('a browser that keeps nothing is not sent around in circles', async () => {
  const visitor = new Visitor(GOOGLE);
  visitor.keepsNothing = true;
  assert.equal(visitor.open(), HOME);
  await settle();
  assert.deepEqual(visitor.loadedAgain, []);
});

test('a list that changes its mind within a minute does not load the page again and again', async () => {
  const visitor = new Visitor(GOOGLE);
  visitor.open();
  await settle();
  visitor.list = async () => Response.json({ ezpoll: HOME });
  mock.timers.tick(59_000);
  assert.equal(visitor.open(), GOOGLE);
  await settle();
  assert.equal(visitor.loadedAgain.length, 1);
  mock.timers.tick(2_000);
  assert.equal(visitor.open(), GOOGLE);
  await settle();
  assert.equal(visitor.loadedAgain.length, 2);
  assert.equal(visitor.open(), HOME);
});

test('a clock that was wrong does not hold somebody to an old address', async () => {
  const visitor = new Visitor(GOOGLE);
  mock.timers.tick(365 * 24 * 60 * 60_000);
  visitor.open();
  await settle();
  mock.timers.setTime(Date.UTC(2027, 0, 6, 12));
  visitor.list = async () => Response.json({ ezpoll: HOME });
  visitor.open();
  await settle();
  assert.equal(visitor.open(), HOME);
});

test('a new address in config.json counts more than the remembered one', async () => {
  const visitor = new Visitor(GOOGLE);
  visitor.open();
  await settle();
  visitor.list = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal(visitor.open(undefined, 'https://elsewhere.example'), 'https://elsewhere.example');
});

test('a damaged note counts as none', () => {
  const visitor = new Visitor(HOME);
  visitor.open();
  for (const text of ['', '{', 'null', '5', '{}', JSON.stringify({ url: 5, builtIn: HOME, since: 0 })]) {
    visitor.saved.set('backend', text);
    assert.equal(visitor.open(), HOME, text);
  }
});
