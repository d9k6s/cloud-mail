import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createRealtime } from '../src/realtime.js';
import { SESSION_KEY, apiRequest, getSession } from '../src/api.js';

const session = {
  serverUrl: 'https://mail.example.com',
  deviceId: 'device-1',
  accessToken: 'access',
  accessTokenExpiresAt: Date.now() + 900000,
  refreshToken: 'refresh',
  scopes: ['mail.read', 'notification.receive']
};
const storage = { [SESSION_KEY]: session };
const handlers = {};
const notifications = [];
const updates = [];
const badges = [];
const sockets = [];
const listen = name => ({ addListener(handler) { handlers[name] = handler; } });
globalThis.self = { addEventListener(name, handler) { handlers[name] = handler; } };
globalThis.chrome = {
  storage: {
    local: {
      get: async key => ({ [key]: storage[key] }),
      set: async values => { Object.assign(storage, values); },
      remove: async keys => { for (const key of keys) delete storage[key]; }
    },
    onChanged: listen('storage')
  },
  action: {
    setBadgeBackgroundColor: async () => {},
    setBadgeText: async ({ text }) => { badges.push(text); }
  },
  runtime: {
    getURL: path => path,
    onInstalled: listen('installed'),
    onStartup: listen('startup'),
    onMessage: listen('message'),
    sendMessage: async message => { updates.push(message); }
  },
  alarms: { onAlarm: listen('alarm'), create: () => {} },
  windows: { onRemoved: listen('removed') },
  i18n: { getMessage: key => key, getUILanguage: () => 'en' },
  notifications: {
    onClicked: listen('clicked'),
    create: async id => { notifications.push(id); }
  }
};
if (!navigator.locks) Object.defineProperty(navigator, 'locks', {
  value: { request: async (key, callback) => callback() }
});
globalThis.WebSocket = class {
  constructor(url, protocols) {
    this.url = url;
    this.protocols = protocols;
    this.sent = [];
    sockets.push(this);
  }
  send(message) { this.sent.push(message); }
  close() { this.closed = true; }
};
const { synchronize } = await import('../src/background.js');
const reply = (data, code = 200) => Response.json({ code, data }, { status: code });
const incoming = { data: '{"type":"new_message"}' };

test('uses fresh tickets, detects missed pong, backs off and ignores stale sockets', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let count = 0;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://mail.example.com/api/extension/realtime-ticket');
    assert.equal(options.headers.Authorization, 'Bearer access');
    return reply({ ticket: `short-${++count}` });
  };
  let pulls = 0;
  const realtime = createRealtime(() => { pulls++; });
  realtime.start(session);
  realtime.start(session);
  await flush();
  assert.equal(count, 1);
  const first = sockets.at(-1);
  assert.equal(first.url, 'wss://mail.example.com/realtime/extension');
  assert.deepEqual(first.protocols, ['cloud-mail-v1', 'ticket.short-1']);
  first.onopen();
  assert.deepEqual(first.sent, ['ping']);
  first.onmessage({ data: 'pong' });
  first.onmessage({ data: 'not json' });
  first.onmessage({ data: '{"type":"other"}' });
  first.onmessage(incoming);
  assert.equal(pulls, 2);
  context.mock.timers.tick(20000);
  assert.deepEqual(first.sent, ['ping', 'ping']);
  context.mock.timers.tick(8000);
  assert.equal(first.closed, true);
  context.mock.timers.tick(999);
  assert.equal(count, 1);
  context.mock.timers.tick(501);
  await flush();
  assert.equal(count, 2);
  const second = sockets.at(-1);
  second.onerror();
  second.onclose();
  context.mock.timers.tick(1999);
  await flush();
  assert.equal(count, 2);
  context.mock.timers.tick(501);
  await flush();
  const third = sockets.at(-1);
  third.onopen();
  first.onmessage(incoming);
  assert.equal(pulls, 3);
  realtime.stop();
  third.onclose();
  context.mock.timers.tick(60000);
  await flush();
  assert.equal(count, 3);
});

test('stops retrying on denied tickets and discards pending connections on logout', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const count = sockets.length;
  let requests = 0;
  globalThis.fetch = async () => { requests++; return reply(null, 403); };
  const realtime = createRealtime(() => assert.fail('unexpected update'));
  realtime.start(session);
  await flush();
  context.mock.timers.tick(60000);
  await flush();
  assert.equal(requests, 1);
  globalThis.fetch = async () => reply({ ticket: 'late' });
  realtime.start(session);
  realtime.stop();
  await flush();
  assert.equal(sockets.length, count);
});

test('checks the session on 4401 and catches up after reconnecting with a new ticket', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let requests = 0;
  let pulls = 0;
  globalThis.fetch = async () => reply({ ticket: `renew-${++requests}` });
  const realtime = createRealtime(() => { pulls++; });
  realtime.start(session);
  await flush();
  const socket = sockets.at(-1);
  socket.onopen();
  socket.onclose({ code: 4401 });
  assert.equal(pulls, 2);
  context.mock.timers.tick(1500);
  await flush();
  const next = sockets.at(-1);
  assert.deepEqual(next.protocols, ['cloud-mail-v1', 'ticket.renew-2']);
  next.onopen();
  assert.equal(pulls, 3);
  realtime.stop();
});

test('deduplicates Push, socket, alarm and manual sync, draining events during a pull', async () => {
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  let calls = 0;
  globalThis.fetch = async url => {
    if (url.endsWith('/realtime-ticket')) return reply({ ticket: 'initial' });
    calls++;
    if (calls === 1) return reply({ list: [{ emailId: 4 }], cursor: 4, unreadCount: 1 });
    if (calls === 2) {
      started.resolve();
      return pending.promise;
    }
    const cursor = Number(new URL(url).searchParams.get('cursor'));
    return reply({ list: cursor < 6 ? [{ emailId: 5 }, { emailId: 6 }] : [], cursor: 6, unreadCount: 3 });
  };
  await synchronize();
  assert.deepEqual(notifications, []);
  const socket = sockets.at(-1);
  socket.onopen();
  await started.promise;
  let push;
  handlers.push({ waitUntil(promise) { push = promise; } });
  handlers.alarm({ name: 'cloud-mail-fallback-sync' });
  socket.onmessage(incoming);
  const manual = new Promise(resolve => handlers.message({ type: 'sync-now' }, {}, resolve));
  pending.resolve(reply({ list: [{ emailId: 5 }], cursor: 5, unreadCount: 2 }));
  await Promise.all([push, manual]);
  assert.equal(calls, 3);
  await synchronize();
  assert.deepEqual(notifications, ['mail-5', 'mail-6']);
  assert.equal(storage.cloudMailSync.cursor, 6);
  assert.equal(badges.at(-1), '3');
  assert.deepEqual(updates.at(-1), { type: 'mail-updated', deviceId: session.deviceId });
  handlers.storage({ [SESSION_KEY]: { oldValue: session } }, 'local');
  assert.equal(socket.closed, true);
});

test('pages from an empty baseline and skips already notified rows after partial failure', async () => {
  storage.cloudMailSync = { cursor: 0, initialized: true };
  notifications.length = 0;
  const urls = [];
  globalThis.fetch = async url => {
    if (url.endsWith('/realtime-ticket')) return reply(null, 503);
    urls.push(url);
    const cursor = Number(new URL(url).searchParams.get('cursor'));
    const list = [1, 2, 3].filter(id => id > cursor).slice(0, 2).map(emailId => ({ emailId }));
    return reply({ list, cursor: list.at(-1)?.emailId || cursor, hasMore: cursor === 0, unreadCount: 3 });
  };
  const create = chrome.notifications.create;
  chrome.notifications.create = async id => {
    if (id === 'mail-2') throw new Error('notification failed');
    await create(id);
  };
  await assert.rejects(synchronize(), /notification failed/);
  assert.equal(storage.cloudMailSync.cursor, 1);
  chrome.notifications.create = create;
  await synchronize();
  assert.match(urls[0], /incremental=1/);
  assert.deepEqual(notifications, ['mail-1', 'mail-2', 'mail-3']);
  storage.cloudMailSync = { cursor: 0, initialized: true };
  await synchronize();
  assert.match(urls.at(-1), /cursor=2/);
  assert.equal(storage.cloudMailSync.cursor, 3);
});

test('refreshes expired access and ignores mail returned for a previous session', async () => {
  storage[SESSION_KEY] = { ...session, accessTokenExpiresAt: 0 };
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/auth/refresh')) return reply({
      accessToken: 'renewed', accessTokenExpiresIn: 900, refreshToken: 'next', scopes: session.scopes
    });
    assert.equal(options.headers.Authorization, 'Bearer renewed');
    return reply({});
  };
  await apiRequest('/extension/profile');
  assert.equal((await getSession()).refreshToken, 'next');
  const count = notifications.length;
  globalThis.fetch = async url => {
    if (url.endsWith('/realtime-ticket')) return reply(null, 403);
    storage[SESSION_KEY] = { ...session, deviceId: 'new-device' };
    return reply({ list: [{ emailId: 55 }], cursor: 55, unreadCount: 1 });
  };
  await synchronize();
  assert.equal(notifications.length, count);
  assert.notEqual(storage.cloudMailSync.cursor, 55);
});
