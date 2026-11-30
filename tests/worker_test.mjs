/* End-to-end API check for the Cloudflare Worker (run against wrangler dev). */
const BASE = process.env.BASE || 'http://127.0.0.1:8787';

async function call(path, { method = 'GET', body, token } = {}) {
  const url = new URL(BASE + path);
  if (token) url.searchParams.set(token.key, token.value);
  const response = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json; charset=utf-8' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERT: ${message}`);
  console.log(`  ok - ${message}`);
}

const health = await call('/api/health');
assert(health.status === 200 && health.data.realtime === false, 'health reports polling mode');

const created = await call('/api/room', {
  method: 'POST',
  body: { name: 'غرفة اختبار', maxPlayers: 4, hostPlays: true, hostName: 'المضيف', lang: 'fr' },
});
assert(created.status === 200 && created.data.ok, 'room created');
const { code, hostToken, playerId: hostId, token: hostPlayerToken, room } = created.data;
assert(/^[A-Z0-9]{6}$/.test(code), `code format (${code})`);
assert(room.lang === 'fr', 'host language stored on the room');
assert(room.players.length === 1 && room.hostPlayerId === hostId, 'host is also a player');
assert(typeof hostPlayerToken === 'string' && hostPlayerToken.length > 10, 'host player token returned');

const joined = await call(`/api/room/${code}/join`, { method: 'POST', body: { name: 'لاعب ثان' } });
assert(joined.status === 200 && joined.data.ok, 'second player joined');
assert(joined.data.room.lang === 'fr', 'joined player receives the host language');
assert(joined.data.room.players.length === 2, 'room has two players');
const playerToken = joined.data.token;

const arabicRoom = await call('/api/room', {
  method: 'POST',
  body: { name: 'غرفة عربية', maxPlayers: 2, hostPlays: false },
});
assert(arabicRoom.status === 200 && arabicRoom.data.room.lang === 'ar', 'language defaults to Arabic');

const duplicate = await call(`/api/room/${code}/join`, { method: 'POST', body: { name: 'لاعب ثان' } });
assert(duplicate.status === 409, 'duplicate name rejected');

const notHost = await call(`/api/room/${code}/start`, { method: 'POST', body: {} });
assert(notHost.status === 403, 'non-host cannot start');

const started = await call(`/api/room/${code}/start`, {
  method: 'POST',
  body: {},
  token: { key: 'hostToken', value: hostToken },
});
assert(started.status === 200 && started.data.room.status === 'playing', 'host starts the game');
const remaining = started.data.room.deadline - started.data.room.serverNow;
assert(remaining > 290 && remaining <= 300, `shared timer is ${Math.round(remaining)}s`);

const correct = ['C', 'C', 'A', 'C', 'A', 'A', 'B'];
const wrong = ['A', 'D', 'D', 'A', 'C', 'B', 'A'];

for (let index = 0; index < 7; index += 1) {
  const hostAnswer = await call(`/api/room/${code}/answer`, {
    method: 'POST',
    body: { questionIndex: index, answer: correct[index] },
    token: { key: 'hostToken', value: hostToken },
  });
  assert(hostAnswer.status === 200, `host answer ${index + 1} saved`);
  const playerAnswer = await call(`/api/room/${code}/answer`, {
    method: 'POST',
    body: { questionIndex: index, answer: wrong[index] },
    token: { key: 'playerToken', value: playerToken },
  });
  assert(playerAnswer.status === 200, `player answer ${index + 1} saved`);
}

const earlySubmit = await call(`/api/room/${code}/submit`, {
  method: 'POST',
  body: {},
  token: { key: 'hostToken', value: hostToken },
});
assert(earlySubmit.status === 200 && earlySubmit.data.room.status === 'playing', 'game waits for the other player');

const finalSubmit = await call(`/api/room/${code}/submit`, {
  method: 'POST',
  body: {},
  token: { key: 'playerToken', value: playerToken },
});
assert(finalSubmit.status === 200 && finalSubmit.data.room.status === 'finished', 'game finishes when everyone submits');

const final = await call(`/api/room/${code}`);
const host = final.data.room.players.find((player) => player.id === hostId);
const other = final.data.room.players.find((player) => player.id !== hostId);
assert(host.score === 7, 'host scored 7/7');
assert(other.score === 0, 'second player scored 0/7');
assert(final.data.room.correctKeys.length === 7, 'correct answers revealed after finish');
assert(host.answers['0'] === 'C' && host.results['0'] === true, 'answer review data present');

const unknown = await call('/api/room/ZZZZZZ');
assert(unknown.status === 404, 'unknown room returns 404');

for (const path of ['/', '/js/app.js', '/css/style.css', '/assets/q1.jpg', '/assets/q7.png']) {
  const response = await fetch(BASE + path);
  assert(response.ok, `static ${path} (${response.status})`);
}

console.log('\nWorker API test passed.');
