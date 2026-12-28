import assert from 'node:assert/strict';
import { test } from 'node:test';
import { socketUrl } from './socketUrl.ts';

const PAGE = 'http://localhost:3000';

test('the socket is at the page when config.json names no server', () => {
  assert.equal(socketUrl('', PAGE), 'ws://localhost:3000/ws');
  assert.equal(socketUrl('', 'https://ezpoll.example'), 'wss://ezpoll.example/ws');
});

test('a server elsewhere may be behind a path, with or without a trailing slash', () => {
  assert.equal(socketUrl('http://localhost:3001', PAGE), 'ws://localhost:3001/ws');
  assert.equal(socketUrl('https://h.ts.net/ezpoll', PAGE), 'wss://h.ts.net/ezpoll/ws');
  assert.equal(socketUrl('https://h.ts.net/ezpoll/', PAGE), 'wss://h.ts.net/ezpoll/ws');
});
