// Run against the packaged server connected to a disposable CI database.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const auth = '/v1/auth';
const rooms = '/v1/rooms';

function account() {
  return { username: 'ci_' + randomBytes(8).toString('hex'), password: randomBytes(24).toString('hex') };
}

async function call(method, path, token, body, status = 200) {
  const response = await fetch('http://127.0.0.1:8080' + path, {
    method,
    signal: AbortSignal.timeout(10_000),
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
  return response.json();
}

const get = (path, token) => call('GET', path, token);
const post = (path, token, body, status) => call('POST', path, token, body, status);
assert.deepEqual(await get('/health'), { status: 'ok' });
const credentials = account();
const host = await post(auth + '/register', undefined, credentials, 201);
const friend = await post(auth + '/register', undefined, account(), 201);
assert.notEqual(host.user.id, friend.user.id);
const online = await post(rooms + '/quick', host.token);
assert.equal(online.quick, true);
assert.deepEqual(online.seats.map(seat => seat.computer), [false, true, true]);
assert.equal(online.game.rulesVersion, 3);
assert.equal((await post(rooms + '/quick', host.token)).game.gameId, online.game.gameId);
await post(rooms + '/' + online.roomId + '/leave', host.token);
const room = await post(rooms, host.token);
assert.match(room.code, /^\d{6}$/);
const preview = await get(rooms + '/' + room.code, friend.token);
assert.equal(preview.roomId, room.roomId);
assert.equal(preview.mySeat, null);
const table = rooms + '/' + room.roomId;
assert.equal((await post(table + '/join', friend.token)).mySeat, 1);
assert.equal((await post(table + '/add-bot', host.token)).canStart, false);
const ready = await post(table + '/ready', friend.token);
assert.equal(ready.canStart, true);
assert.deepEqual(ready.seats.map(seat => seat.computer), [false, false, true]);

const ownerView = await post(table + '/start', host.token);
const friendView = await get(rooms + '/current', friend.token);
for (const view of [ownerView, friendView]) {
  assert.equal(view.game.hand.length, 17);
  assert.equal('hands' in view.game, false);
}
assert.equal(new Set([...ownerView.game.hand, ...friendView.game.hand]).size, 34);
assert.deepEqual(await post(auth + '/logout', host.token), { ok: true });
assert.deepEqual(await call('GET', rooms + '/current', host.token, undefined, 401), { error: 'LOGIN_REQUIRED' });
const returning = await post(auth + '/login', undefined, credentials);
assert.equal(returning.user.id, host.user.id);
const restored = await get(rooms + '/current', returning.token);
assert.equal(restored.roomId, room.roomId);
assert.equal(restored.mySeat, 0);
assert.deepEqual(restored.game.hand, ownerView.game.hand);

for (const { token } of [friend, returning]) {
  await post(table + '/leave', token);
  assert.deepEqual(await post(auth + '/logout', token), { ok: true });
}
console.log('Packaged server OK: separate accounts and hands, bot, rejoin, leave and logout.');
