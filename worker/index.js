/**
 * Cloudflare Worker for the SIDA awareness quiz.
 *
 * Static files are served from ./public through the ASSETS binding.
 * Live room state lives in one Durable Object per room, so the site needs
 * no always-on server: the PC can be switched off.
 *
 * The frontend polls GET /api/room/:code every ~1.2s, which keeps the same
 * behaviour as the local Python server without holding long-lived streams.
 */

const QUESTION_COUNT = 7;
const QUIZ_SECONDS = 300; // one shared five-minute window for all questions
const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const ALLOWED_LIMITS = new Set([2, 4, 8, 16]);
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const CORRECT_KEYS = [
  ['C', 'D'], // 1 - طرق الانتقال
  ['A', 'B', 'C'], // 2 - من الأم إلى الجنين
  ['A', 'B', 'C'], // 3 - الطريق الذي لا ينقل الفيروس
  ['C'], // 4 - الحالة الوبائية بتونس
  ['A'], // 5 - مراكز الكشف في تونس
  ['A'], // 6 - التحليل تطوعي
  ['B', 'C', 'D'], // 7 - الوقاية
];

const ROOM_PATH = /^\/api\/room\/([A-Z0-9]{6})(?:\/([a-z]+))?$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/health') {
      return json({
        ok: true,
        questionCount: QUESTION_COUNT,
        publicBaseUrl: url.origin,
        lanUrls: [],
        realtime: false,
      });
    }

    if (path === '/api/config') {
      return json({
        questionCount: QUESTION_COUNT,
        publicBaseUrl: url.origin,
        lanUrls: [],
        realtime: false,
      });
    }

    if (path === '/api/room') {
      if (request.method !== 'POST') return json({ ok: false, error: 'استعمل طلب POST لإنشاء غرفة.' }, 405);
      return createRoom(request, env, url);
    }

    const match = path.match(ROOM_PATH);
    if (match) {
      const code = match[1];
      const action = match[2] || 'get';
      if (action === 'events') {
        // Polling is used on Cloudflare; a short 204 lets EventSource fall back fast.
        return json({ ok: false, error: 'البث المباشر غير مستعمل على هذا السيرفر.' }, 404);
      }
      if (request.method === 'GET' && action !== 'get') {
        return json({ ok: false, error: 'مسار غير معروف.' }, 404);
      }
      if (request.method === 'POST' && action === 'get') {
        return json({ ok: false, error: 'مسار غير معروف.' }, 404);
      }
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      const target = new URL(`https://room.internal/${action}`);
      target.search = url.search;
      const body = request.method === 'POST' ? await request.text() : '';
      return stub.fetch(new Request(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: body || '{}',
      }));
    }

    if (path.startsWith('/api/')) {
      return json({ ok: false, error: 'مسار غير معروف.' }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};

async function createRoom(request, env, url) {
  let body = {};
  try {
    body = await request.json();
  } catch (_) {
    body = {};
  }
  const name = cleanText(body.name, 60);
  if (name.length < 2) return json({ ok: false, error: 'اكتب اسم الغرفة من حرفين على الأقل.' }, 400);

  let limit = body.maxPlayers;
  if (limit === 'unlimited' || limit === 0 || limit === '0' || limit === null || limit === undefined || limit === '') {
    limit = null;
  } else {
    limit = Number(limit);
    if (!Number.isInteger(limit) || !ALLOWED_LIMITS.has(limit)) {
      return json({ ok: false, error: 'عدد اللاعبين يجب أن يكون 2 أو 4 أو 8 أو 16 أو غير محدود.' }, 400);
    }
  }

  const hostToken = randomToken(24);
  const hostPlays = Boolean(body.hostPlays);
  const hostName = cleanText(body.hostName, 24) || 'المضيف';
  const lang = body.lang === 'fr' ? 'fr' : 'ar';

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const code = randomCode();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    const response = await stub.fetch('https://room.internal/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name, limit, hostToken, hostPlays, hostName, lang }),
    });
    if (response.status === 409) continue; // code already used, try another
    return response;
  }
  return json({ ok: false, error: 'تعذر إنشاء الغرفة حاليًا، أعد المحاولة.' }, 503);
}

export class Room {
  constructor(state) {
    this.state = state;
    this.storage = state.storage;
    this.room = undefined;
  }

  async load() {
    if (this.room === undefined) {
      this.room = (await this.storage.get('room')) || null;
    }
    return this.room;
  }

  async persist() {
    if (this.room) await this.storage.put('room', this.room);
  }

  async fetch(request) {
    const url = new URL(request.url);
    const action = url.pathname.replace(/^\//, '');
    let body = {};
    try {
      body = await request.json();
    } catch (_) {
      body = {};
    }
    const query = Object.fromEntries(url.searchParams.entries());

    const room = await this.load();
    const now = Date.now();

    if (action === 'create') {
      if (room && now - room.createdAt < ROOM_TTL_MS) {
        return json({ ok: false, error: 'رمز الغرفة مستعمل، أعد المحاولة.' }, 409);
      }
      this.room = buildRoom({ ...body, now });
      await this.persist();
      return json(this.createPayload());
    }

    if (!room) return json({ ok: false, error: 'غرفة غير موجودة أو منتهية الصلاحية.' }, 404);
    if (now - room.createdAt > ROOM_TTL_MS) {
      this.room = null;
      await this.storage.delete('room');
      return json({ ok: false, error: 'غرفة غير موجودة أو منتهية الصلاحية.' }, 404);
    }

    const expired = finalizeIfDue(this.room, now);
    if (expired) await this.persist();

    if (action === 'get') {
      return json({ ok: true, room: snapshot(this.room, now) });
    }

    const hostToken = query.hostToken || String(body.hostToken || '');
    const playerToken = query.playerToken || String(body.token || '');
    const isHost = hostToken.length > 0 && hostToken === this.room.hostToken;

    if (action === 'join') return this.join(room, body, now);
    if (action === 'start') return this.start(room, isHost);
    if (action === 'answer') return this.answer(room, body, playerToken, isHost);
    if (action === 'submit') return this.submit(room, playerToken, isHost);

    return json({ ok: false, error: 'إجراء غير معروف.' }, 404);
  }

  createPayload() {
    const room = this.room;
    const payload = {
      ok: true,
      code: room.code,
      hostToken: room.hostToken,
      room: snapshot(room, Date.now()),
    };
    if (room.hostPlayerId) {
      const hostPlayer = room.players.find((player) => player.id === room.hostPlayerId);
      if (hostPlayer) {
        payload.playerId = hostPlayer.id;
        payload.token = hostPlayer.token;
      }
    }
    return payload;
  }

  async join(room, body, now) {
    if (room.status !== 'lobby') return json({ ok: false, error: 'بدأت المسابقة بالفعل، لا يمكن الانضمام الآن.' }, 409);
    const name = cleanText(body.name, 24);
    if (name.length < 2) return json({ ok: false, error: 'اكتب اسمًا ظاهرًا من حرفين على الأقل.' }, 400);
    if (room.maxPlayers !== null && room.players.length >= room.maxPlayers) {
      return json({ ok: false, error: 'الغرفة ممتلئة. جرّب غرفة أخرى.' }, 409);
    }
    if (room.players.some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return json({ ok: false, error: 'هذا الاسم مستخدم بالفعل في الغرفة.' }, 409);
    }
    const player = makePlayer(name, now);
    room.players.push(player);
    await this.persist();
    return json({ ok: true, playerId: player.id, token: player.token, room: snapshot(room, now) });
  }

  async start(room, isHost) {
    if (!isHost) return json({ ok: false, error: 'هذا التحكم خاص بالمضيف فقط.' }, 403);
    if (room.status !== 'lobby') return json({ ok: false, error: 'المسابقة بدأت بالفعل.' }, 409);
    if (room.players.length < 1) return json({ ok: false, error: 'يجب أن ينضم لاعب واحد على الأقل قبل البدء.' }, 409);
    const now = Date.now();
    room.status = 'playing';
    room.durationSeconds = QUIZ_SECONDS;
    room.deadline = now / 1000 + QUIZ_SECONDS;
    for (const player of room.players) {
      player.answers = {};
      player.results = {};
      player.score = 0;
      player.completed = false;
    }
    await this.persist();
    return json({ ok: true, room: snapshot(room, now) });
  }

  async answer(room, body, playerToken, isHost) {
    if (room.status !== 'playing') return json({ ok: false, error: 'الإجابات مغلقة حاليًا.' }, 409);
    const player = findPlayer(room, playerToken, isHost);
    if (!player) return json({ ok: false, error: 'جلسة اللاعب غير صالحة، أعد الانضمام.' }, 403);
    if (player.completed) return json({ ok: false, error: 'تم إرسال إجاباتك بالفعل.' }, 409);
    const index = Number(body.questionIndex);
    if (!Number.isInteger(index) || index < 0 || index >= QUESTION_COUNT) {
      return json({ ok: false, error: 'رقم السؤال غير صالح.' }, 400);
    }
    const answer = String(body.answer || '').trim().toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(answer)) {
      return json({ ok: false, error: 'اختر إجابة صالحة.' }, 400);
    }
    const answers = playerAnswers(player);
    answers[index] = answer;
    player.answers = answers;
    const now = Date.now();
    await this.persist();
    return json({ ok: true, room: snapshot(room, now) });
  }

  async submit(room, playerToken, isHost) {
    if (room.status !== 'playing') return json({ ok: false, error: 'الإجابات مغلقة حاليًا.' }, 409);
    const player = findPlayer(room, playerToken, isHost);
    if (!player) return json({ ok: false, error: 'جلسة اللاعب غير صالحة، أعد الانضمام.' }, 403);
    if (player.completed) return json({ ok: false, error: 'تم إرسال إجاباتك بالفعل.' }, 409);
    if (Object.keys(playerAnswers(player)).length < QUESTION_COUNT) {
      return json({ ok: false, error: 'أجب عن جميع الأسئلة السبعة قبل الإرسال.' }, 400);
    }
    player.answers = playerAnswers(player);
    player.completed = true;
    if (room.players.every((item) => item.completed)) finalizeRoom(room);
    const now = Date.now();
    await this.persist();
    return json({ ok: true, room: snapshot(room, now) });
  }
}

/* ------------------------------------------------------------------------- */
/* Room helpers                                                              */
/* ------------------------------------------------------------------------- */
function buildRoom({ code, name, limit, hostToken, hostPlays, hostName, lang, now }) {
  const room = {
    code,
    name: cleanText(name, 60),
    hostToken,
    maxPlayers: limit,
    lang: lang === 'fr' ? 'fr' : 'ar',
    durationSeconds: QUIZ_SECONDS,
    status: 'lobby',
    deadline: null,
    createdAt: now,
    players: [],
  };
  if (hostPlays) {
    const hostPlayer = makePlayer(hostName || 'المضيف', now);
    room.players.push(hostPlayer);
    room.hostPlayerId = hostPlayer.id;
  }
  return room;
}

function makePlayer(name, now) {
  return {
    id: randomToken(9),
    token: randomToken(18),
    name: cleanText(name, 24),
    score: 0,
    joinedAt: now / 1000,
    answers: {},
    results: {},
    completed: false,
  };
}

function findPlayer(room, playerToken, isHost) {
  let player = room.players.find((item) => playerToken.length > 0 && item.token === playerToken);
  if (!player && isHost && room.hostPlayerId) {
    player = room.players.find((item) => item.id === room.hostPlayerId);
  }
  return player || null;
}

function playerAnswers(player) {
  const raw = player.answers || {};
  const answers = {};
  for (let index = 0; index < QUESTION_COUNT; index += 1) {
    const value = raw[index] ?? raw[String(index)];
    if (['A', 'B', 'C', 'D'].includes(value)) answers[index] = value;
  }
  return answers;
}

function playerResults(player) {
  const raw = player.results || {};
  const results = {};
  for (let index = 0; index < QUESTION_COUNT; index += 1) {
    results[index] = Boolean(raw[index] ?? raw[String(index)]);
  }
  return results;
}

function finalizeRoom(room) {
  if (room.status !== 'playing') return false;
  for (const player of room.players) {
    const answers = playerAnswers(player);
    const results = {};
    let score = 0;
    for (let index = 0; index < QUESTION_COUNT; index += 1) {
      const correct = CORRECT_KEYS[index].includes(answers[index]);
      results[index] = correct;
      if (correct) score += 1;
    }
    player.answers = answers;
    player.results = results;
    player.score = score;
    player.completed = true;
  }
  room.status = 'finished';
  room.deadline = null;
  room.finishedAt = Date.now() / 1000;
  return true;
}

function finalizeIfDue(room, now) {
  if (room.status !== 'playing' || room.deadline === null) return false;
  if (now / 1000 < Number(room.deadline)) return false;
  return finalizeRoom(room);
}

function snapshot(room, now) {
  const revealed = room.status === 'finished';
  const players = room.players.map((player) => {
    const answers = playerAnswers(player);
    const item = {
      id: player.id,
      name: player.name,
      score: player.score,
      joinedAt: player.joinedAt,
      answeredCount: Object.keys(answers).length,
      completed: Boolean(player.completed),
    };
    if (revealed) {
      item.answers = Object.fromEntries(Object.entries(answers).map(([key, value]) => [String(key), value]));
      item.results = Object.fromEntries(Object.entries(playerResults(player)).map(([key, value]) => [String(key), value]));
    }
    return item;
  });

  const state = {
    code: room.code,
    name: room.name,
    status: room.status,
    maxPlayers: room.maxPlayers,
    lang: room.lang === 'fr' ? 'fr' : 'ar',
    durationSeconds: Math.trunc(room.durationSeconds || QUIZ_SECONDS),
    questionCount: QUESTION_COUNT,
    deadline: room.deadline,
    createdAt: room.createdAt / 1000,
    players,
    serverNow: now / 1000,
  };
  if (room.hostPlayerId) state.hostPlayerId = room.hostPlayerId;
  if (revealed) state.correctKeys = CORRECT_KEYS.map((keys) => [...keys].sort());
  return state;
}

function cleanText(value, limit) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, limit);
}

function randomCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

function randomToken(bytesLength) {
  const bytes = new Uint8Array(bytesLength);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}
