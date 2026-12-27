import test from 'node:test';
import assert from 'node:assert/strict';
import { installVisionSourceRequestQueue } from '../src/multiplayer/index.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test('vision source queue coalesces duplicate pending requests', async () => {
  const first = deferred();
  const calls = [];
  const multiplayer = {
    setVisionSource(tokenId) {
      calls.push(tokenId);
      return first.promise;
    },
  };
  installVisionSourceRequestQueue(multiplayer);

  const left = multiplayer.setVisionSource('token-a');
  const right = multiplayer.setVisionSource('token-a');
  await Promise.resolve();

  assert.equal(left, right);
  assert.deepEqual(calls, ['token-a']);

  first.resolve({ tokenId: 'token-a' });
  assert.deepEqual(await left, { tokenId: 'token-a' });
});

test('vision source queue serializes rapid source changes', async () => {
  const first = deferred();
  const second = deferred();
  const calls = [];
  const multiplayer = {
    setVisionSource(tokenId) {
      calls.push(tokenId);
      return calls.length === 1 ? first.promise : second.promise;
    },
  };
  installVisionSourceRequestQueue(multiplayer);

  const selectA = multiplayer.setVisionSource('token-a');
  const selectB = multiplayer.setVisionSource('token-b');
  await Promise.resolve();
  assert.deepEqual(calls, ['token-a']);

  first.resolve({ tokenId: 'token-a' });
  assert.deepEqual(await selectA, { tokenId: 'token-a' });
  await Promise.resolve();
  assert.deepEqual(calls, ['token-a', 'token-b']);

  second.resolve({ tokenId: 'token-b' });
  assert.deepEqual(await selectB, { tokenId: 'token-b' });
});

test('returning to an earlier Token while the queue is busy honors the last selection', async () => {
  const calls = [];
  const first = deferred();
  const multiplayer = {
    async setVisionSource(tokenId) {
      calls.push(tokenId);
      if (calls.length === 1) await first.promise;
      return { tokenId };
    },
  };
  installVisionSourceRequestQueue(multiplayer);
  const start = multiplayer.setVisionSource('a');
  const second = multiplayer.setVisionSource('b');
  const third = multiplayer.setVisionSource('a');
  assert.notEqual(third, start);
  assert.equal(multiplayer.setVisionSource('a'), third);
  assert.equal(multiplayer.setVisionSource(null), third);
  first.resolve();
  assert.deepEqual(await Promise.all([start, second, third]), [{tokenId:'a'},{tokenId:'b'},{tokenId:'a'}]);
  assert.deepEqual(calls, ['a','b','a']);
});

test('reselecting a queued Token after a failed request keeps the latest intent', async () => {
  const calls = [];
  const multiplayer = { async setVisionSource(tokenId) {
    calls.push(tokenId);
    if (tokenId === 'c') throw new Error('denied');
    return tokenId;
  } };
  installVisionSourceRequestQueue(multiplayer);
  const results = await Promise.allSettled(['a','b','c','b'].map(id=>multiplayer.setVisionSource(id)));
  assert.equal(results[2].status, 'rejected');
  assert.equal(results[3].value, 'b');
  assert.deepEqual(calls, ['a','b','c','b']);
});

test('automatic clear does not erase a newer source awaiting ACK', async () => {
  const first = deferred();
  const calls = [];
  const multiplayer = {
    setVisionSource(tokenId) {
      calls.push(tokenId);
      return first.promise;
    },
  };
  installVisionSourceRequestQueue(multiplayer);

  const select = multiplayer.setVisionSource('token-a');
  const automaticClear = multiplayer.setVisionSource(null);
  await Promise.resolve();

  assert.equal(select, automaticClear);
  assert.deepEqual(calls, ['token-a']);

  first.resolve({ tokenId: 'token-a' });
  assert.deepEqual(await automaticClear, { tokenId: 'token-a' });
});
