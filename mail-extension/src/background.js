import {
  apiRequest,
  clearSession,
  getSession,
  getSyncState,
  SESSION_KEY,
  setSyncState,
  subscribeToPush
} from './api.js';
import { forgetPopupWindow, openPopupWindow } from './window.js';
import { createRealtime } from './realtime.js';

const SYNC_ALARM = 'cloud-mail-fallback-sync';
let syncPromise = null;
let syncPending = false;
const realtime = createRealtime(() => { synchronize().catch(() => {}); });

async function updateBadge(unreadCount) {
  const count = Number(unreadCount || 0);
  await chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  await chrome.action.setBadgeText({ text: count > 99 ? '99+' : count ? String(count) : '' });
}

async function showMailNotification(email) {
  const sender = email.name || email.sendEmail || chrome.i18n.getMessage('unknownSender');
  await chrome.notifications.create(`mail-${email.emailId}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: sender,
    message: ['spam', 'fraud', 'suspect'].includes(email.risk)
      ? chrome.i18n.getMessage('mailRisk') : email.subject || chrome.i18n.getMessage('noSubject'),
    contextMessage: email.accountEmail || '',
    priority: 1
  });
}

async function pullMail() {
  const session = await getSession();
  realtime.start(session);
  if (!session) return null;
  const { deviceId } = session;
  try {
    const state = await getSyncState();
    let cursor = state.cursor || 0;
    let data;
    do {
      const previous = cursor;
      const mode = state.initialized && !cursor ? '&incremental=1' : '';
      data = await apiRequest(`/extension/sync?cursor=${cursor}&size=50${mode}`, { signal: AbortSignal.timeout(20000) });
      if ((await getSession())?.deviceId !== deviceId) return null;
      if (state.initialized) {
        for (const email of data.list) {
          if (email.emailId <= cursor) continue;
          if ((await getSession())?.deviceId !== deviceId) return null;
          await showMailNotification(email);
          cursor = email.emailId;
          if (!await setSyncState(deviceId, cursor)) return null;
        }
      } else {
        cursor = data.cursor;
        if (!await setSyncState(deviceId, cursor)) return null;
      }
      await updateBadge(data.unreadCount);
      if (cursor > previous) {
        chrome.runtime.sendMessage({ type: 'mail-updated', deviceId }).catch(() => {});
      }
      if (!state.initialized || cursor <= previous) break;
    } while (data.hasMore);
    return data;
  } catch (error) {
    if (error.code === 401) await clearSession(deviceId);
    throw error;
  }
}

export function synchronize() {
  syncPending = true;
  if (syncPromise) return syncPromise;
  syncPromise = (async () => {
    try {
      let data;
      while (syncPending) {
        syncPending = false;
        try {
          data = await pullMail();
        } catch (error) {
          if (!syncPending) throw error;
        }
      }
      return data;
    } finally {
      syncPromise = null;
    }
  })();
  return syncPromise;
}

async function initializeSession() {
  const session = await getSession();
  if (!session) return { connected: false };
  await synchronize();
  return subscribeToPush(self.registration);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[SESSION_KEY]) return;
  const { oldValue, newValue } = changes[SESSION_KEY];
  if (oldValue?.deviceId !== newValue?.deviceId) {
    realtime.stop();
    if (newValue) synchronize().catch(() => {});
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
  initializeSession().catch(error => console.warn('Cloud Mail initialization skipped:', error));
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
  initializeSession().catch(error => console.warn('Cloud Mail startup sync skipped:', error));
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === SYNC_ALARM) synchronize().catch(() => {});
});

self.addEventListener('push', event => {
  event.waitUntil(synchronize().catch(() => {}));
});

chrome.notifications.onClicked.addListener(async notificationId => {
  if (!notificationId.startsWith('mail-')) return;
  const session = await getSession();
  if (session) await chrome.tabs.create({ url: `${session.serverUrl}/inbox` });
  await chrome.notifications.clear(notificationId);
});

chrome.windows.onRemoved.addListener(windowId => {
  forgetPopupWindow(windowId).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'open-popup-window') {
    openPopupWindow().then(sendResponse).catch(error => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === 'session-ready') {
    initializeSession().then(sendResponse).catch(error => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === 'sync-now') {
    synchronize().then(sendResponse).catch(error => sendResponse({ error: error.message }));
    return true;
  }
  return false;
});
