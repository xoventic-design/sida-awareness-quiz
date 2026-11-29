import { QUESTIONS, QUESTION_COUNT } from './questions.js';
import qrcode from './vendor/qrcode.mjs';

/* Make the vendored encoder UTF-8 safe for arbitrary public URLs. */
qrcode.stringToBytes = (value) => Array.from(new TextEncoder().encode(value));

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

/* Storage can throw in private mode or when blocked; never break the quiz for it. */
const store = {
  get(key) { try { return window.localStorage.getItem(key); } catch (_) { return null; } },
  set(key, value) { try { window.localStorage.setItem(key, value); } catch (_) { /* ignore */ } },
  remove(key) { try { window.localStorage.removeItem(key); } catch (_) { /* ignore */ } },
};

const state = {
  role: null,              // 'host' | 'player'
  code: null,
  hostToken: null,
  playerToken: null,
  playerId: null,
  room: null,
  config: { publicBaseUrl: '', lanUrls: [] },
  shareUrl: store.get('sida:shareUrl') || '',
  sound: store.get('sida:sound') !== 'off',
  limit: 'unlimited',
  hostPlays: false,
  timeValues: Array(QUESTION_COUNT).fill(20),
  selectedAnswer: null,
  renderedQuestion: -1,
  renderedScreen: '',
  lobbySignature: '',
  clockOffset: 0,
  timerId: null,
  expired: false,
  source: null,
  audio: null,
  toastCount: 0,
  countToken: 0,
  streamFailures: 0,
  streamReady: false,
  streamWatchdog: null,
  pollTimer: null,
  verifyingRoom: false,
};

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const AVATAR_COLORS = ['#b4232a', '#1f6f64', '#a8720c', '#8e5a9e', '#c25a4a', '#2f7d8a', '#9c6b3f', '#6b7f3a'];
const TITLES = ['بطل التوعية الصحية', 'سفير الوقاية', 'نجم التثقيف الصحي'];

/* ------------------------------------------------------------------------- */
/* Utilities                                                                 */
/* ------------------------------------------------------------------------- */
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function icon(name, className = '') {
  return `<svg class="icon ${className}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function toast(message, type = '') {
  const area = $('#toastArea');
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  area.append(node);
  state.toastCount += 1;
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 320);
  }, 3600);
}

function sessionLost(error) {
  if (error.status === 403) {
    toast('انتهت صلاحية جلستك. أعد الدخول من جديد.', 'error');
    exitToMenu(true);
    return true;
  }
  if (error.status === 404) {
    toast('لم تعد الغرفة موجودة. أنشئ غرفة جديدة.', 'error');
    exitToMenu(true);
    return true;
  }
  return false;
}

function beep(frequency = 660, duration = 0.09, wave = 'sine') {
  if (!state.sound) return;
  try {
    if (!state.audio) state.audio = new (window.AudioContext || window.webkitAudioContext)();
    const ctx = state.audio;
    if (ctx.state === 'suspended') ctx.resume();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + duration + 0.02);
  } catch (_) { /* audio is optional */ }
}

function chord() {
  beep(523, 0.12);
  setTimeout(() => beep(659, 0.12), 90);
  setTimeout(() => beep(784, 0.18), 180);
}

function confetti(amount = 70) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = $('#confettiLayer');
  const colors = ['#b4232a', '#d46a5f', '#1f6f64', '#a8720c', '#8e5a9e', '#e7b7a8'];
  for (let i = 0; i < amount; i += 1) {
    const piece = document.createElement('i');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[i % colors.length];
    piece.style.setProperty('--drift', `${(Math.random() - 0.5) * 260}px`);
    piece.style.animationDuration = `${2.2 + Math.random() * 2.4}s`;
    piece.style.animationDelay = `${Math.random() * 0.9}s`;
    piece.style.opacity = String(0.6 + Math.random() * 0.4);
    layer.append(piece);
    setTimeout(() => piece.remove(), 5600);
  }
}

function avatarColor(id) {
  let hash = 0;
  for (let i = 0; i < String(id).length; i += 1) hash = (hash * 31 + String(id).charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function initials(name) {
  const parts = String(name).trim().split(/\s+/);
  return (parts[0]?.[0] || '?') + (parts[1]?.[0] || '');
}

function avatarHtml(player, className = 'player-avatar') {
  return `<span class="${className}" style="background:${avatarColor(player.id)}">${escapeHtml(initials(player.name))}</span>`;
}

async function copyText(text, label = 'تم النسخ') {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      toast(label, 'success');
      return;
    }
    throw new Error('clipboard unavailable');
  } catch (_) {
    const input = document.createElement('textarea');
    input.value = text;
    input.setAttribute('readonly', '');
    input.style.position = 'fixed';
    input.style.top = '0';
    input.style.left = '0';
    input.style.opacity = '0';
    document.body.append(input);
    input.select();
    input.setSelectionRange(0, input.value.length);
    let copied = false;
    try { copied = document.execCommand('copy'); } catch (_) { copied = false; }
    input.remove();
    if (copied) toast(label, 'success');
    else toast('تعذر النسخ تلقائيًا. انسخ الرابط يدويًا.', 'error');
  }
}

function showScreen(name) {
  const changed = state.renderedScreen !== name;
  $$('.screen').forEach((screen) => screen.classList.remove('active'));
  const target = $(`#screen-${name}`);
  if (!target) return;
  target.classList.add('active');
  state.renderedScreen = name;
  $('#exitBtn').hidden = name === 'menu';
  if (changed) window.scrollTo({ top: 0, behavior: 'auto' });
}

function updateRoomPill() {
  const pill = $('#roomPill');
  if (state.code && state.room) {
    pill.hidden = false;
    pill.innerHTML = `<span class="room-pill-label">غرفة</span><strong>${state.code}</strong>`;
  } else {
    pill.hidden = true;
  }
}

function setConnection(online, text) {
  const dot = $('#connectionDot');
  const label = $('#connectionState');
  if (dot) dot.classList.toggle('is-offline', !online);
  if (label) label.textContent = text || (online ? 'متصل بالسيرفر' : 'السيرفر غير متصل');
}

function renderSoundIcon() {
  const slot = $('#soundIcon');
  if (slot) slot.innerHTML = icon(state.sound ? 'volume' : 'volume-off');
}

/* ------------------------------------------------------------------------- */
/* API                                                                       */
/* ------------------------------------------------------------------------- */
function withTokens(path) {
  const params = new URLSearchParams();
  if (state.hostToken) params.set('hostToken', state.hostToken);
  if (state.playerToken) params.set('playerToken', state.playerToken);
  const query = params.toString();
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path;
}

async function api(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout ?? 12000);
  let response;
  try {
    response = await fetch(withTokens(path), {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : {},
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('انتهت مهلة الاتصال. تحقق من الشبكة.');
    throw new Error('تعذر الاتصال بالسيرفر. تحقق من الشبكة.');
  } finally {
    clearTimeout(timeout);
  }
  let data;
  try { data = await response.json(); } catch (_) { data = { ok: false, error: 'استجابة غير صالحة من السيرفر.' }; }
  if (!response.ok || data.ok === false) {
    const failure = new Error(data.error || 'حدث خطأ في الاتصال.');
    failure.status = response.status;
    throw failure;
  }
  return data;
}

async function verifyRoomAlive() {
  if (state.verifyingRoom || !state.code) return;
  state.verifyingRoom = true;
  try {
    const data = await api(`/api/room/${state.code}`);
    onRoom(data.room);
  } catch (error) {
    if (error.status === 404) {
      toast('انتهت صلاحية الغرفة. أنشئ غرفة جديدة.', 'error');
      exitToMenu(true);
    }
  } finally {
    state.verifyingRoom = false;
  }
}

function connectStream() {
  if (!state.code) return;
  stopPolling();
  if (state.source) state.source.close();
  state.streamFailures = 0;
  state.streamReady = false;
  const params = new URLSearchParams();
  if (state.hostToken) params.set('hostToken', state.hostToken);
  if (state.playerToken) params.set('playerToken', state.playerToken);
  const url = `/api/room/${state.code}/events?${params.toString()}`;
  const source = new EventSource(url);
  state.source = source;
  source.onmessage = (event) => {
    state.streamReady = true;
    stopPolling();
    try {
      const payload = JSON.parse(event.data);
      if (payload.type === 'state') onRoom(payload.room);
    } catch (_) { /* ignore malformed frames */ }
  };
  source.onerror = () => {
    state.streamFailures += 1;
    setConnection(false, 'جارٍ إعادة الاتصال…');
    if (state.streamFailures >= 2 && !state.streamReady) fallBackToPolling();
    if (state.streamFailures === 3) verifyRoomAlive();
  };
  source.onopen = () => {
    state.streamFailures = 0;
    setConnection(true, 'متصل بالسيرفر');
  };
  // Some proxies and CDNs hold the event stream open without forwarding frames.
  // If nothing arrives shortly after connecting, switch to lightweight polling.
  clearTimeout(state.streamWatchdog);
  state.streamWatchdog = setTimeout(() => {
    if (!state.streamReady) fallBackToPolling();
  }, 3000);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function pollRoomOnce() {
  if (!state.code) { stopPolling(); return; }
  try {
    const data = await api(`/api/room/${state.code}`);
    setConnection(true, 'متصل بالسيرفر');
    onRoom(data.room);
  } catch (error) {
    setConnection(false, 'تعذر الوصول للسيرفر');
    if (error.status === 404) {
      toast('انتهت صلاحية الغرفة. أنشئ غرفة جديدة.', 'error');
      exitToMenu(true);
    }
  }
}

function fallBackToPolling() {
  clearTimeout(state.streamWatchdog);
  if (state.source) { state.source.close(); state.source = null; }
  if (state.pollTimer || !state.code) return;
  pollRoomOnce();
  state.pollTimer = setInterval(pollRoomOnce, 1200);
}

/* ------------------------------------------------------------------------- */
/* Screen: create                                                            */
/* ------------------------------------------------------------------------- */
function updateSetupPreview() {
  const roomNameReady = $('#roomName').value.trim().length >= 2;
  const hostReady = !state.hostPlays || $('#hostName').value.trim().length >= 2;
  const ready = roomNameReady && hostReady;

  $('#setupRole').textContent = state.hostPlays ? 'مضيف ولاعب' : 'مضيف فقط';
  $('#setupPlayers').textContent = state.limit === 'unlimited' ? 'غير محدود' : `${state.limit} لاعبين`;
  $('#setupTime').textContent = `${state.timeValues[0]} ثانية`;
  $('#setupReady').textContent = ready
    ? 'كل شيء جاهز! يمكنك إنشاء الغرفة.'
    : (!roomNameReady ? 'اكتب اسم الغرفة لإتمام الإعداد' : 'اكتب اسمك كلاعب لإتمام الإعداد');
  $('#setupPreview').classList.toggle('is-ready', ready);
  const done = Number(roomNameReady) + (state.hostPlays ? Number(hostReady) : 0);
  const total = state.hostPlays ? 2 : 1;
  $('#setupMeterFill').style.width = `${Math.round((done / total) * 100)}%`;
}

/* ------------------------------------------------------------------------- */
/* Screen: lobby / QR                                                        */
/* ------------------------------------------------------------------------- */
function buildQr(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 3;
  const total = count + margin * 2;
  const modules = Array.from({ length: count }, (_, row) =>
    Array.from({ length: count }, (_, col) => qr.isDark(row, col)));
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules[row][col]) path += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  return {
    count, total, margin, modules, path,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="230" height="230" role="img" aria-label="رمز QR للانضمام إلى الغرفة"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#2a1f1c" shape-rendering="crispEdges"/></svg>`,
  };
}

function preferredBaseUrl() {
  if (state.shareUrl) return state.shareUrl;
  if (state.config.publicBaseUrl) return state.config.publicBaseUrl;
  const host = location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '';
  if (isLocal && Array.isArray(state.config.lanUrls) && state.config.lanUrls.length) {
    return state.config.lanUrls[0];
  }
  return location.origin;
}

function joinUrl() {
  const base = preferredBaseUrl().replace(/\/$/, '');
  return `${base}/?room=${state.code}`;
}

function renderQr() {
  const frame = $('#qrFrame');
  if (!state.code || !frame) return;
  const url = joinUrl();
  try {
    const qr = buildQr(url);
    frame.innerHTML = qr.svg;
    frame.dataset.payload = url;
  } catch (error) {
    frame.innerHTML = `<div class="qr-loading">تعذر إنشاء الرمز: ${escapeHtml(error.message)}</div>`;
  }
}

function renderLobby() {
  const room = state.room;
  if (!room) return;
  const players = room.players;
  const signature = JSON.stringify([
    room.code, room.name, room.maxPlayers, room.hostPlayerId || '',
    state.role, Boolean(state.playerToken), preferredBaseUrl(),
    players.map((player) => [player.id, player.name]),
  ]);
  if (signature === state.lobbySignature) return;
  state.lobbySignature = signature;

  $('#lobbyRoomName').textContent = room.name;
  $('#lobbyCode').textContent = room.code;
  updateRoomPill();

  const list = $('#playerList');
  if (!players.length) {
    list.innerHTML = '<div class="player-empty">لا يوجد لاعبون بعد. شارك رمز الغرفة أو كود QR للبدء.</div>';
  } else {
    list.innerHTML = players.map((player, index) => `
      <div class="player-row" style="animation-delay:${index * 60}ms">
        ${avatarHtml(player)}
        <span class="player-name">${escapeHtml(player.name)}</span>
        ${room.hostPlayerId === player.id ? '<span class="player-tag is-host">المضيف</span>' : '<span class="player-tag">جاهز</span>'}
      </div>
    `).join('');
  }
  $('#playerCount').textContent = `${players.length} من ${room.maxPlayers ?? '∞'}`;

  const isHost = state.role === 'host';
  $('#lobbyControls').hidden = !isHost;
  $('#spectatorNote').hidden = isHost;
  const startBtn = $('#startBtn');
  startBtn.disabled = players.length < 1;
  if (players.length < 1) {
    $('#startNote').textContent = 'لا يمكن البدء حتى ينضم لاعب واحد على الأقل.';
  } else if (state.role === 'host' && state.playerToken) {
    $('#startNote').textContent = `جاهز للبدء — ${players.length} لاعب، وأنت تلعب معهم.`;
  } else {
    $('#startNote').textContent = `جاهز للبدء — ${players.length} لاعب في الغرفة.`;
  }

  const input = $('#shareUrlInput');
  if (document.activeElement !== input) input.value = preferredBaseUrl();
  renderQr();
}

/* ------------------------------------------------------------------------- */
/* Screen: question                                                          */
/* ------------------------------------------------------------------------- */
function stopTimer() {
  if (state.timerId) clearInterval(state.timerId);
  state.timerId = null;
}

function startTimer() {
  stopTimer();
  const room = state.room;
  const index = room.questionIndex;
  const total = room.questionSeconds[index] * 1000;
  const deadline = (room.deadline ?? 0) * 1000;
  const ring = $('#timerProgress');
  const wrap = $('.timer-wrap');

  const tick = () => {
    const remaining = Math.max(0, deadline - (Date.now() + state.clockOffset));
    $('#timerText').textContent = String(Math.ceil(remaining / 1000));
    ring.style.strokeDashoffset = String(264 * (1 - remaining / total));
    wrap.classList.toggle('urgent', remaining <= 5000);
    if (remaining <= 0) {
      if (!state.expired) {
        state.expired = true;
        beep(300, 0.2, 'square');
        $$('.option').forEach((option) => { option.disabled = true; });
        $('#answerStatus').innerHTML = `${icon('clock')} انتهى الوقت.`;
        if (state.role === 'host') $('#revealBtn').disabled = false;
      }
      stopTimer();
    }
  };
  tick();
  if (deadline > Date.now() + state.clockOffset) state.timerId = setInterval(tick, 100);
}

function answerStoreKey(index) {
  return `sida:answer:${state.code}:${state.playerId || 'guest'}:${index}`;
}

function myPlayer() {
  if (!state.room) return null;
  const id = state.playerId || (state.role === 'host' ? state.room.hostPlayerId : null);
  if (!id) return null;
  return state.room.players.find((player) => player.id === id) || null;
}

function renderDeckRail(index) {
  const rail = $('#deckRail');
  if (!rail) return;
  rail.innerHTML = QUESTIONS.map((question, i) => {
    const status = i < index ? 'is-done' : (i === index ? 'is-current' : '');
    const mark = i < index ? icon('check') : String(i + 1);
    return `
      <div class="step-dot ${status}" title="${escapeHtml(question.title)}" aria-label="السؤال ${i + 1}">
        <span>${mark}</span>
      </div>`;
  }).join('');
  requestAnimationFrame(() => {
    const current = rail.querySelector('.step-dot.is-current');
    if (current && rail.scrollWidth > rail.clientWidth + 2) {
      current.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
  });
}

function renderQuestion() {
  const room = state.room;
  const index = room.questionIndex;
  const question = QUESTIONS[index];
  if (!question) return;

  $('#qIndex').textContent = String(index + 1);
  $('#qTotal').textContent = String(QUESTION_COUNT);
  $('#qRoomName').textContent = room.name;
  $('#qNumber').textContent = String(index + 1).padStart(2, '0');
  $('#qBadge').textContent = 'سؤال توعوي';
  $('#qTitle').textContent = question.title;
  $('#qNote').textContent = question.note;
  renderDeckRail(index);
  const progress = $('#qProgress');
  if (progress) progress.style.width = `${((index + 1) / QUESTION_COUNT) * 100}%`;

  const fresh = state.renderedQuestion !== index;
  if (fresh) {
    state.renderedQuestion = index;
    state.expired = false;
    const stored = store.get(answerStoreKey(index));
    state.selectedAnswer = stored && ['A', 'B', 'C', 'D'].includes(stored) ? stored : null;
    $('#optionsGrid').innerHTML = question.options.map((option, optionIndex) => `
      <button type="button" class="option" data-key="${option.key}" style="animation-delay:${optionIndex * 60}ms">
        <span class="option-letter">${OPTION_LETTERS[optionIndex]}</span>
        <span class="option-text">${escapeHtml(option.text)}</span>
        <span class="option-check">${icon('check')}</span>
      </button>
    `).join('');
    const card = $('#screen-question .question-card');
    if (card) {
      card.style.animation = 'none';
      void card.offsetWidth;
      card.style.animation = '';
    }
  }

  const deadlineMs = Number(room.deadline) * 1000;
  const expired = !Number.isFinite(deadlineMs) || deadlineMs <= Date.now() + state.clockOffset;
  state.expired = expired;

  const isHost = state.role === 'host';
  const plays = Boolean(state.playerToken) || (isHost && Boolean(room.hostPlayerId) && room.hostPlayerId === state.playerId);
  const me = myPlayer();
  const answered = Boolean(me?.answered) || Boolean(state.selectedAnswer);
  const locked = (isHost && !plays) || answered || state.expired;

  $$('#optionsGrid .option').forEach((option) => {
    option.disabled = locked;
    option.classList.toggle('selected', option.dataset.key === state.selectedAnswer);
  });

  const status = $('#answerStatus');
  if (answered) {
    status.className = 'answer-status success';
    status.innerHTML = `${icon('check-circle')} تم تسجيل إجابتك${state.selectedAnswer ? ` (${state.selectedAnswer})` : ''}. ${isHost ? 'يمكنك كشف النتيجة الآن.' : 'انتظر المضيف.'}`;
  } else if (state.expired) {
    status.className = 'answer-status';
    status.innerHTML = `${icon('clock')} انتهى وقت السؤال.`;
  } else if (isHost && !plays) {
    status.className = 'answer-status';
    status.innerHTML = `${icon('users')} اللاعبون يختارون إجاباتهم الآن…`;
  } else if (isHost && plays) {
    status.className = 'answer-status';
    status.innerHTML = `${icon('info')} اختر إجابتك، ثم اكشف النتيجة عندما يجهز الجميع.`;
  } else {
    status.className = 'answer-status';
    status.innerHTML = `${icon('info')} اختر إجابة واحدة فقط.`;
  }

  const totalPlayers = room.players.length;
  const answeredCount = room.players.filter((player) => player.answered).length;
  $('#answeredCount').textContent = `${answeredCount} من ${totalPlayers}`;
  $('#answeredMeter').style.width = totalPlayers ? `${(answeredCount / totalPlayers) * 100}%` : '0%';
  $('#hostGameControls').hidden = !isHost;
  $('#revealBtn').disabled = !(answeredCount >= totalPlayers && totalPlayers > 0) && !state.expired;

  startTimer();
}

async function submitAnswer(key) {
  if (state.selectedAnswer || state.expired) return;
  const asHost = state.role === 'host' && state.room?.hostPlayerId === state.playerId;
  if (!state.playerToken && !asHost) return;
  state.selectedAnswer = key;
  store.set(answerStoreKey(state.room.questionIndex), key);
  beep(740, 0.07);
  $$('#optionsGrid .option').forEach((option) => { option.disabled = true; });
  const status = $('#answerStatus');
  status.className = 'answer-status success';
  status.innerHTML = `${icon('check-circle')} تم إرسال إجابتك (${key}). ${state.role === 'host' ? 'يمكنك كشف النتيجة الآن.' : 'انتظر المضيف.'}`;
  try {
    await api(`/api/room/${state.code}/answer`, {
      method: 'POST',
      body: {
        token: state.playerToken || '',
        hostToken: asHost ? state.hostToken : '',
        questionIndex: state.room.questionIndex,
        answer: key,
      },
    });
  } catch (error) {
    state.selectedAnswer = null;
    store.remove(answerStoreKey(state.room.questionIndex));
    if (sessionLost(error)) return;
    toast(error.message, 'error');
    const deadlineMs = Number(state.room.deadline) * 1000;
    if (!Number.isFinite(deadlineMs) || deadlineMs <= Date.now() + state.clockOffset) {
      state.expired = true;
      renderQuestion();
    } else {
      $$('#optionsGrid .option').forEach((option) => { option.disabled = false; });
    }
  }
}

/* ------------------------------------------------------------------------- */
/* Screen: reveal                                                            */
/* ------------------------------------------------------------------------- */
function renderReveal() {
  stopTimer();
  const room = state.room;
  const index = room.questionIndex;
  const question = QUESTIONS[index];
  const correctKeys = room.correctKeys || [];
  const me = myPlayer();
  const myChoice = me?.choice || store.get(answerStoreKey(index));

  $('#rIndex').textContent = `السؤال ${index + 1} من ${QUESTION_COUNT}`;
  $('#rTitle').textContent = question.title;
  $('#rNote').textContent = question.note;

  $('#rOptions').innerHTML = question.options.map((option, optionIndex) => {
    const isCorrect = correctKeys.includes(option.key);
    const isMineWrong = option.key === myChoice && !isCorrect;
    const classes = ['reveal-option'];
    if (isCorrect) classes.push('is-correct');
    if (isMineWrong) classes.push('is-wrong');
    const mark = isCorrect ? `${icon('check')} صحيحة` : (isMineWrong ? `${icon('x')} إجابتك` : '');
    return `
      <div class="${classes.join(' ')}" style="animation-delay:${optionIndex * 70}ms">
        <span class="option-letter">${OPTION_LETTERS[optionIndex]}</span>
        <span>${escapeHtml(option.text)}</span>
        <span class="mark">${mark}</span>
      </div>`;
  }).join('');

  const sorted = [...room.players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  $('#revealScoreCount').textContent = `${sorted.length} لاعب`;
  $('#scoreBoard').innerHTML = sorted.map((player, i) => {
    const gained = player.correct ? '+1' : '+0';
    const hostChip = room.hostPlayerId === player.id ? ' <span class="host-chip">مضيف</span>' : '';
    return `
      <div class="score-row" style="animation-delay:${i * 55}ms">
        <span class="score-fill" style="width:${(player.score / QUESTION_COUNT) * 100}%"></span>
        ${avatarHtml(player)}
        <span class="player-name">${escapeHtml(player.name)}${hostChip}</span>
        <span class="choice-mini">${player.choice ? `(${player.choice})` : '(—)'}</span>
        <span class="plus ${player.correct ? 'gained' : ''}">${gained}</span>
        <span class="total">${player.score}</span>
      </div>`;
  }).join('');

  const isHost = state.role === 'host';
  $('#hostNext').hidden = !isHost;
  $('#revealSpectator').hidden = isHost;
  $('#nextBtn').disabled = false;
  $('#nextBtn').innerHTML = index === QUESTION_COUNT - 1
    ? `<span>عرض النتائج النهائية</span>${icon('trophy')}`
    : `<span>السؤال التالي</span>${icon('arrow-left')}`;

  if (isHost) {
    beep(760, 0.12);
  } else if (me?.correct) {
    beep(880, 0.14);
    confetti(24);
  } else {
    beep(420, 0.12, 'triangle');
  }
}

/* ------------------------------------------------------------------------- */
/* Screen: final                                                             */
/* ------------------------------------------------------------------------- */
function animateFinalCounts() {
  const token = ++state.countToken;
  const nodes = $$('#finalStats [data-count]');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  nodes.forEach((node, i) => {
    const target = Number(node.dataset.count);
    const suffix = node.dataset.suffix || '';
    if (reduced || !Number.isFinite(target)) {
      node.textContent = `${target || 0}${suffix}`;
      return;
    }
    const start = performance.now() + i * 90;
    const step = (now) => {
      if (token !== state.countToken) return;
      const t = Math.min(1, Math.max(0, (now - start) / 700));
      const eased = 1 - Math.pow(1 - t, 3);
      node.textContent = `${Math.round(target * eased)}${suffix}`;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function renderFinal() {
  stopTimer();
  const room = state.room;
  $('#finalRoomName').textContent = room.name;
  updateRoomPill();
  const sorted = [...room.players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const top = sorted.slice(0, 3);
  const order = [1, 0, 2].filter((i) => i < top.length);
  const podiumClasses = ['first', 'second', 'third'];
  const totalCorrect = sorted.reduce((sum, player) => sum + player.score, 0);
  const accuracy = sorted.length ? Math.round((totalCorrect / (sorted.length * QUESTION_COUNT)) * 100) : 0;

  $('#finalStats').innerHTML = [
    { count: sorted.length, suffix: '', label: 'لاعب' },
    { count: QUESTION_COUNT, suffix: '', label: 'أسئلة' },
    { count: top[0]?.score ?? 0, suffix: ` من ${QUESTION_COUNT}`, label: 'أعلى نتيجة' },
    { count: accuracy, suffix: '%', label: 'دقة الإجابات' },
  ].map((item) => `
    <div class="final-stat">
      <strong data-count="${item.count}" data-suffix="${item.suffix}">0${item.suffix}</strong>
      <span>${item.label}</span>
    </div>`).join('');
  animateFinalCounts();

  $('#podium').innerHTML = order.map((position, slot) => {
    const player = top[position];
    const medal = [icon('trophy'), icon('medal'), icon('award')][position];
    const isHostPlayer = room.hostPlayerId === player.id;
    return `
      <div class="podium-card ${podiumClasses[position]}" style="animation-delay:${slot * 140}ms">
        <span class="podium-glow" aria-hidden="true"></span>
        ${position === 0 ? '<span class="crown-rays" aria-hidden="true"></span>' : ''}
        <div class="podium-medal">${medal}</div>
        ${avatarHtml(player, 'podium-avatar')}
        <div class="podium-rank">المركز ${position + 1}</div>
        <div class="podium-name">${escapeHtml(player.name)}${isHostPlayer ? ' <span class="host-chip">مضيف</span>' : ''}</div>
        <div class="podium-title">${TITLES[position]}</div>
        <div class="podium-bar"><span style="width:${(player.score / QUESTION_COUNT) * 100}%"></span></div>
        <div class="podium-score">${player.score}<small> من ${QUESTION_COUNT}</small></div>
      </div>`;
  }).join('') || '<div class="player-empty">لم يشارك أي لاعب في هذه الغرفة.</div>';

  const rest = sorted.slice(3);
  $('#restList').innerHTML = rest.length
    ? rest.map((player, i) => `
        <div class="rest-row" style="animation-delay:${i * 60}ms">
          <span class="rank">#${i + 4}</span>
          ${avatarHtml(player)}
          <span class="name">${escapeHtml(player.name)}</span>
          <span class="rest-bar"><span style="width:${(player.score / QUESTION_COUNT) * 100}%"></span></span>
          <span class="pts">${player.score} نقطة</span>
        </div>`).join('')
    : '<div class="player-empty">لا يوجد لاعبون إضافيون — الجميع على المنصة.</div>';

  $('#newRoomBtn').hidden = state.role !== 'host';
  confetti(70);
  chord();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function resultText() {
  const room = state.room;
  if (!room) return '';
  const sorted = [...room.players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  const lines = sorted.map((player, i) => `${i + 1}. ${player.name} — ${player.score} من ${QUESTION_COUNT}`);
  return [`نتائج ${room.name}`, ...lines].join('\n');
}

/* ------------------------------------------------------------------------- */
/* Routing                                                                   */
/* ------------------------------------------------------------------------- */
function onRoom(room) {
  const previousStatus = state.room?.status;
  state.room = room;
  state.clockOffset = room.serverNow * 1000 - Date.now();
  updateRoomPill();

  if (room.status === 'finished') {
    showScreen('final');
    if (previousStatus !== 'finished') renderFinal();
    return;
  }
  if (room.status === 'revealed') {
    showScreen('reveal');
    if (previousStatus !== 'revealed' || $('#rOptions').children.length === 0) renderReveal();
    return;
  }
  if (room.status === 'playing') {
    showScreen('question');
    renderQuestion();
    return;
  }
  showScreen('lobby');
  renderLobby();
}

/* ------------------------------------------------------------------------- */
/* Session lifecycle                                                         */
/* ------------------------------------------------------------------------- */
function storeSession(code) {
  state.code = code;
  store.set('sida:lastCode', code);
  if (state.role === 'host') store.set(`sida:host:${code}`, state.hostToken);
  if (state.role === 'player' && state.playerToken) {
    store.set(`sida:player:${code}`, state.playerToken);
    store.set(`sida:pid:${code}`, state.playerId);
  }
  connectStream();
}

function exitToMenu(force = false) {
  if (!force && state.room && state.room.status !== 'finished' && state.room.players.length) {
    const leave = window.confirm('هل تريد الخروج من الغرفة؟ ستفقد جلستك الحالية.');
    if (!leave) return false;
  }
  stopTimer();
  stopPolling();
  clearTimeout(state.streamWatchdog);
  if (state.source) { state.source.close(); state.source = null; }
  const code = state.code;
  if (code) {
    store.remove(`sida:host:${code}`);
    store.remove(`sida:player:${code}`);
    store.remove(`sida:pid:${code}`);
  }
  state.role = null;
  state.lobbySignature = '';
  state.room = null;
  state.code = null;
  state.hostToken = null;
  state.playerToken = null;
  state.playerId = null;
  state.selectedAnswer = null;
  state.renderedQuestion = -1;
  state.expired = false;
  state.streamFailures = 0;
  store.remove('sida:lastCode');
  $('#joinCode').value = '';
  $('#joinPreview').hidden = true;
  showScreen('menu');
  return true;
}

async function restoreSession() {
  const code = store.get('sida:lastCode');
  if (!code || !/^[A-Z0-9]{6}$/.test(code)) return false;
  const hostToken = store.get(`sida:host:${code}`);
  const playerToken = store.get(`sida:player:${code}`);
  if (!hostToken && !playerToken) return false;
  const clearSession = () => {
    store.remove('sida:lastCode');
    store.remove(`sida:host:${code}`);
    store.remove(`sida:player:${code}`);
    store.remove(`sida:pid:${code}`);
  };
  try {
    const data = await api(`/api/room/${code}`);
    const playerId = store.get(`sida:pid:${code}`);
    if (hostToken) {
      state.role = 'host';
      state.hostToken = hostToken;
      if (data.room.hostPlayerId) state.playerId = data.room.hostPlayerId;
      if (playerToken && playerId && playerId === data.room.hostPlayerId && data.room.players.some((p) => p.id === playerId)) {
        state.playerToken = playerToken;
        state.playerId = playerId;
      }
    } else {
      const player = data.room.players.find((p) => p.id === playerId);
      if (!player) {
        const failure = new Error('انتهت جلستك في هذه الغرفة.');
        failure.status = 403;
        throw failure;
      }
      state.role = 'player';
      state.playerToken = playerToken;
      state.playerId = playerId;
    }
    state.code = code;
    connectStream();
    onRoom(data.room);
    return true;
  } catch (error) {
    if (error.status === 404 || error.status === 403) {
      clearSession();
      if (error.status === 404) toast('انتهت صلاحية الغرفة السابقة.', 'error');
    }
    return false;
  }
}

/* ------------------------------------------------------------------------- */
/* Event wiring                                                              */
/* ------------------------------------------------------------------------- */
$('#hostBtn').addEventListener('click', () => { beep(620, 0.07); showScreen('create'); });
$('#openJoinBtn').addEventListener('click', () => { beep(560, 0.07); showScreen('join'); });
$('#brandHome').addEventListener('click', () => exitToMenu());
$('#brandHome').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); exitToMenu(); }
});
$('#exitBtn').addEventListener('click', () => exitToMenu());

$('#soundBtn').addEventListener('click', () => {
  state.sound = !state.sound;
  store.set('sida:sound', state.sound ? 'on' : 'off');
  renderSoundIcon();
  if (state.sound) beep(700, 0.08);
  toast(state.sound ? 'تم تشغيل الصوت' : 'تم كتم الصوت');
});

$('#createBack').addEventListener('click', () => showScreen('menu'));
$('#joinBack').addEventListener('click', () => showScreen('menu'));

$('#limitChips').addEventListener('click', (event) => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.limit = chip.dataset.value;
  $$('#limitChips .chip').forEach((node) => node.classList.toggle('selected', node === chip));
  updateSetupPreview();
  beep(540, 0.05);
});

$('#timePresets').addEventListener('click', (event) => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.timeValues = Array(QUESTION_COUNT).fill(Number(chip.dataset.value));
  $$('#timePresets .chip').forEach((node) => node.classList.toggle('selected', node === chip));
  updateSetupPreview();
  beep(600, 0.05);
});

$('#hostMode').addEventListener('click', (event) => {
  const card = event.target.closest('.mode-card');
  if (!card) return;
  state.hostPlays = card.dataset.hostPlays === 'yes';
  $$('#hostMode .mode-card').forEach((node) => node.classList.toggle('selected', node === card));
  $('#hostNameField').hidden = !state.hostPlays;
  updateSetupPreview();
  if (state.hostPlays) $('#hostName').focus();
  beep(560, 0.05);
});

$('#roomName').addEventListener('input', updateSetupPreview);
$('#hostName').addEventListener('input', updateSetupPreview);

$('#createBtn').addEventListener('click', async () => {
  const name = $('#roomName').value.trim();
  if (name.length < 2) { toast('اكتب اسم الغرفة أولًا.', 'error'); $('#roomName').focus(); return; }
  const hostName = state.hostPlays ? ($('#hostName').value.trim() || 'المضيف') : '';
  if (state.hostPlays && hostName.length < 2) { toast('اكتب اسمك كلاعب.', 'error'); $('#hostName').focus(); return; }
  const button = $('#createBtn');
  button.disabled = true;
  try {
    const data = await api('/api/room', {
      method: 'POST',
      body: {
        name,
        maxPlayers: state.limit,
        questionSeconds: state.timeValues,
        hostPlays: state.hostPlays,
        hostName,
      },
    });
    state.role = 'host';
    state.hostToken = data.hostToken;
    state.playerToken = data.token || null;
    state.playerId = data.playerId || null;
    state.renderedQuestion = -1;
    storeSession(data.code);
    onRoom(data.room);
    beep(760, 0.1);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

let previewTimer = null;
async function refreshJoinPreview() {
  const code = $('#joinCode').value.trim().toUpperCase();
  const preview = $('#joinPreview');
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    preview.hidden = true;
    preview.classList.remove('is-error');
    return;
  }
  try {
    const data = await api(`/api/room/${code}`);
    if ($('#joinCode').value.trim().toUpperCase() !== code) return;
    preview.hidden = false;
    const status = data.room.status;
    const label = {
      lobby: 'في انتظار اللاعبين',
      playing: 'المسابقة جارية',
      revealed: 'المسابقة جارية',
      finished: 'انتهت المسابقة',
    }[status] || 'غير متاحة';
    const joinable = status === 'lobby';
    preview.classList.toggle('is-error', !joinable);
    preview.innerHTML = joinable
      ? `${icon('check-circle')} ${escapeHtml(data.room.name)} — ${label} (${data.room.players.length} لاعب)`
      : `${icon('alert')} ${escapeHtml(data.room.name)} — ${label}. لا يمكن الانضمام الآن.`;
  } catch (error) {
    if ($('#joinCode').value.trim().toUpperCase() !== code) return;
    preview.hidden = false;
    preview.classList.add('is-error');
    preview.innerHTML = error.status === 404
      ? `${icon('alert')} لم يتم العثور على غرفة بهذا الرمز.`
      : `${icon('alert')} تعذر التحقق من الغرفة. تحقق من الشبكة.`;
  }
}

$('#joinCode').addEventListener('input', () => {
  $('#joinCode').value = $('#joinCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  clearTimeout(previewTimer);
  previewTimer = setTimeout(refreshJoinPreview, 260);
});

$('#joinBtn').addEventListener('click', async () => {
  const code = $('#joinCode').value.trim().toUpperCase();
  const name = $('#joinName').value.trim();
  if (!/^[A-Z0-9]{6}$/.test(code)) { toast('أدخل رمز غرفة من 6 حروف.', 'error'); return; }
  if (name.length < 2) { toast('اكتب اسمك أولًا.', 'error'); $('#joinName').focus(); return; }
  const button = $('#joinBtn');
  button.disabled = true;
  try {
    const data = await api(`/api/room/${code}/join`, { method: 'POST', body: { name } });
    state.role = 'player';
    state.playerToken = data.token;
    state.playerId = data.playerId;
    state.renderedQuestion = -1;
    storeSession(code);
    onRoom(data.room);
    beep(720, 0.1);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
});

['#joinCode', '#joinName'].forEach((selector) => {
  $(selector).addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      $('#joinBtn').click();
    }
  });
});

$('#startBtn').addEventListener('click', async () => {
  const button = $('#startBtn');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api(`/api/room/${state.code}/start`, { method: 'POST', body: { hostToken: state.hostToken } });
    chord();
  } catch (error) {
    if (sessionLost(error)) return;
    toast(error.message, 'error');
    if (state.room?.status === 'lobby') button.disabled = false;
  }
});

$('#optionsGrid').addEventListener('click', (event) => {
  const option = event.target.closest('.option');
  if (option && !option.disabled) submitAnswer(option.dataset.key);
});

$('#revealBtn').addEventListener('click', async () => {
  const button = $('#revealBtn');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api(`/api/room/${state.code}/reveal`, { method: 'POST', body: { hostToken: state.hostToken } });
    beep(900, 0.12);
  } catch (error) {
    if (sessionLost(error)) return;
    toast(error.message, 'error');
    button.disabled = false;
  }
});

$('#nextBtn').addEventListener('click', async () => {
  const button = $('#nextBtn');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api(`/api/room/${state.code}/next`, { method: 'POST', body: { hostToken: state.hostToken } });
    state.renderedQuestion = -1;
    beep(680, 0.08);
  } catch (error) {
    if (sessionLost(error)) return;
    toast(error.message, 'error');
    button.disabled = false;
  }
});

$('#copyCodeBtn').addEventListener('click', () => copyText(state.code, 'تم نسخ رمز الغرفة'));
$('#copyLinkBtn').addEventListener('click', () => copyText(joinUrl(), 'تم نسخ رابط الدعوة'));

$('#downloadQrBtn').addEventListener('click', () => {
  try {
    const qr = buildQr(joinUrl());
    const scale = 8;
    const canvas = document.createElement('canvas');
    canvas.width = (qr.total + 4) * scale;
    canvas.height = (qr.total + 4) * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#2a1f1c';
    for (let row = 0; row < qr.count; row += 1) {
      for (let col = 0; col < qr.count; col += 1) {
        if (qr.modules[row][col]) {
          ctx.fillRect((col + qr.margin) * scale, (row + qr.margin) * scale, scale, scale);
        }
      }
    }
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = `sida-quiz-${state.code}.png`;
    link.click();
    toast('تم تنزيل رمز QR', 'success');
  } catch (error) { toast(error.message, 'error'); }
});

$('#shareUrlInput').addEventListener('change', (event) => {
  let value = event.target.value.trim();
  if (!value) {
    state.shareUrl = '';
    store.remove('sida:shareUrl');
    renderLobby();
    toast('تم استخدام رابط السيرفر الحالي', 'success');
    return;
  }
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const parsed = new URL(value);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('bad protocol');
    state.shareUrl = `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
  } catch (_) {
    toast('رابط غير صالح. استخدم رابطًا يبدأ بـ http أو https.', 'error');
    event.target.value = preferredBaseUrl();
    return;
  }
  store.set('sida:shareUrl', state.shareUrl);
  event.target.value = state.shareUrl;
  renderQr();
  toast('تم تحديث رابط المشاركة ورمز QR', 'success');
});

$('#finalHomeBtn').addEventListener('click', () => exitToMenu());
$('#newRoomBtn').addEventListener('click', () => { if (exitToMenu()) showScreen('create'); });
$('#copyResultBtn').addEventListener('click', () => copyText(resultText(), 'تم نسخ النتيجة'));

/* Answer with the 1–4 keys, like a quiz buzzer. */
document.addEventListener('keydown', (event) => {
  if (state.renderedScreen !== 'question' || !state.playerToken) return;
  const index = ['1', '2', '3', '4'].indexOf(event.key);
  if (index === -1) return;
  const option = $$('#optionsGrid .option')[index];
  if (option && !option.disabled) {
    event.preventDefault();
    submitAnswer(option.dataset.key);
  }
});

/* Keyboard: Escape returns to the menu, Space reveals when host is allowed. */
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.renderedScreen && state.renderedScreen !== 'menu') exitToMenu();
  if (event.code === 'Space' && state.role === 'host' && state.renderedScreen === 'question' && !$('#revealBtn').disabled) {
    event.preventDefault();
    $('#revealBtn').click();
  }
});

/* Recover cleanly after sleep, tab switches, or a dropped Wi-Fi connection. */
window.addEventListener('online', () => {
  setConnection(true, 'متصل بالسيرفر');
  if (state.code) connectStream();
});
window.addEventListener('offline', () => setConnection(false, 'لا يوجد اتصال بالشبكة'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state.code) return;
  api(`/api/room/${state.code}`)
    .then((data) => onRoom(data.room))
    .catch((error) => { if (error.status === 404) sessionLost(error); });
});

/* ------------------------------------------------------------------------- */
/* Ambient details                                                            */
/* ------------------------------------------------------------------------- */
const FACTS = [
  'العلاج المضاد للفيروسات يحمي المناعة ويمنع انتقال الفيروس للآخرين.',
  'لا ينتقل الفيروس بالمصافحة أو العناق أو مشاركة الطعام.',
  'الفحص المبكر يساعد على بدء العلاج في الوقت المناسب.',
  'الشريط الأحمر رمز عالمي للتضامن مع المصابين.',
];

function initFactTicker() {
  const text = $('#factText');
  const dots = $('#factDots');
  if (!text || !dots) return;
  dots.innerHTML = FACTS.map((_, i) => `<span class="${i === 0 ? 'is-active' : ''}"></span>`).join('');
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let index = 0;
  setInterval(() => {
    index = (index + 1) % FACTS.length;
    text.classList.remove('is-changing');
    void text.offsetWidth;
    text.textContent = FACTS[index];
    text.classList.add('is-changing');
    $$('#factDots span').forEach((dot, i) => dot.classList.toggle('is-active', i === index));
  }, 4800);
}

function initCursorGlow() {
  const glow = $('#cursorGlow');
  if (!glow || !window.matchMedia('(pointer: fine)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let x = -400, y = -400, tx = -400, ty = -400, running = false;
  const tick = () => {
    x += (tx - x) * 0.14;
    y += (ty - y) * 0.14;
    glow.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (Math.abs(tx - x) > 1 || Math.abs(ty - y) > 1) requestAnimationFrame(tick);
    else running = false;
  };
  window.addEventListener('pointermove', (event) => {
    tx = event.clientX;
    ty = event.clientY;
    if (!running) { running = true; requestAnimationFrame(tick); }
  }, { passive: true });
}

/* ------------------------------------------------------------------------- */
/* Boot                                                                      */
/* ------------------------------------------------------------------------- */
async function boot() {
  renderSoundIcon();
  initFactTicker();
  initCursorGlow();
  updateSetupPreview();
  $$('#limitChips .chip').forEach((chip) => chip.classList.toggle('selected', chip.dataset.value === state.limit));
  try {
    state.config = await api('/api/config');
    setConnection(true, 'متصل بالسيرفر');
  } catch (_) {
    setConnection(false, 'السيرفر غير متصل');
    toast('تعذر الاتصال بالسيرفر. تأكد من تشغيل server.py', 'error');
  }

  const params = new URLSearchParams(location.search);
  const invitedCode = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^[A-Z0-9]{6}$/.test(invitedCode)) {
    $('#joinCode').value = invitedCode;
    showScreen('join');
    refreshJoinPreview();
    if (store.get('sida:lastCode') !== invitedCode) return;
  }
  await restoreSession();
}

boot();
