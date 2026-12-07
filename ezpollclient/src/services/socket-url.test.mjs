// node ezpollclient/src/services/socket-url.test.mjs
import assert from 'node:assert';
import { socketTarget } from './socket-url.js';

assert.deepStrictEqual(socketTarget('http://localhost:3000'), { origin: 'http://localhost:3000', path: '/socket.io' });
assert.deepStrictEqual(socketTarget('http://localhost:3000/'), { origin: 'http://localhost:3000', path: '/socket.io' });
assert.deepStrictEqual(socketTarget('https://h.ts.net/ezpoll'), { origin: 'https://h.ts.net', path: '/ezpoll/socket.io' });
assert.deepStrictEqual(socketTarget('https://h.ts.net/ezpoll/'), { origin: 'https://h.ts.net', path: '/ezpoll/socket.io' });
console.log('ok: 4 cases');
