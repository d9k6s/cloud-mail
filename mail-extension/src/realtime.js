import { apiRequest, getSession, normalizeServerUrl } from './api.js';

export function createRealtime(onUpdate) {
  let connection = null;

  function stop() {
    const previous = connection;
    connection = null;
    if (!previous) return;
    clearTimeout(previous.timer);
    previous.socket?.close();
  }

  function retry(current) {
    if (connection !== current) return;
    clearTimeout(current.timer);
    const socket = current.socket;
    current.socket = null;
    socket?.close();
    const delay = Math.min(20000, 1000 * 2 ** current.attempt++);
    current.timer = setTimeout(() => connect(current), delay + Math.random() * 500);
  }

  async function connect(current) {
    try {
      const { ticket } = await apiRequest('/extension/realtime-ticket', {
        method: 'POST',
        signal: AbortSignal.timeout(10000)
      });
      const session = await getSession();
      if (connection !== current || session?.deviceId !== current.deviceId) return;
      const url = new URL(`${normalizeServerUrl(current.serverUrl)}/realtime/extension`);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url.href, ['cloud-mail-v1', `ticket.${ticket}`]);
      current.socket = socket;
      const active = () => connection === current && current.socket === socket;
      current.timer = setTimeout(() => retry(current), 10000);

      function ping() {
        if (!active()) return;
        try {
          socket.send('ping');
          current.timer = setTimeout(() => retry(current), 8000);
        } catch {
          retry(current);
        }
      }

      socket.onopen = () => {
        if (!active()) return;
        clearTimeout(current.timer);
        ping();
        onUpdate();
      };
      socket.onmessage = event => {
        if (!active()) return;
        if (event.data === 'pong') {
          current.attempt = 0;
          clearTimeout(current.timer);
          current.timer = setTimeout(ping, 20000);
          return;
        }
        let payload;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload?.type === 'new_message') onUpdate();
      };
      socket.onerror = () => { if (active()) retry(current); };
      socket.onclose = event => {
        if (!active()) return;
        retry(current);
        if (event?.code === 4401) onUpdate();
      };
    } catch (error) {
      if (connection !== current) return;
      if ([401, 403, 404, 429, 503].includes(error.code ?? error.httpStatus)) stop();
      else retry(current);
    }
  }

  function start(session) {
    if (connection?.deviceId === session?.deviceId) return;
    stop();
    if (!session?.scopes.includes('notification.receive') || !session.scopes.includes('mail.read')) return;
    connection = { deviceId: session.deviceId, serverUrl: session.serverUrl, attempt: 0 };
    void connect(connection);
  }

  return { start, stop };
}
