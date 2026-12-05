import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

test('create, validate, list', async () => {
  const server = createApp(':memory:').listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/notes`;
  const post = (b) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await post({ title: 'hi', body: '' })).status, 201);
  assert.equal((await post({ title: '' })).status, 400);
  assert.equal((await post({ title: 'x'.repeat(121) })).status, 400);
  const list = await (await fetch(base)).json();
  assert.equal(list.length, 1);
  server.close();
});
