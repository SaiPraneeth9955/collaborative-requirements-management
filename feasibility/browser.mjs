import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';

const user = new URLSearchParams(location.search).get('user');
const doc = new Y.Doc();
const text = doc.getText('objective');
const persistence = new IndexeddbPersistence(`crm-probe:${user}:doc`, doc);
const status = document.querySelector('#status');
const content = document.querySelector('#content');
let socket;

const refresh = () => { content.textContent = text.toString(); };
doc.on('update', refresh);
await persistence.whenSynced;
refresh();
await navigator.serviceWorker.register('/sw.js');
await navigator.serviceWorker.ready;

function connect() {
  if (!navigator.onLine) { status.textContent = 'offline'; return; }
  socket = new WebSocket(`ws://${location.host}/collaborate?user=${user}`);
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => { status.textContent = 'syncing'; socket.send(Y.encodeStateVector(doc)); };
  socket.onmessage = (event) => {
    if (typeof event.data === 'string') {
      if (event.data === 'ack') status.textContent = 'acknowledged';
      return;
    }
    const bytes = new Uint8Array(event.data);
    if (bytes[0] === 0) {
      socket.send(Y.encodeStateAsUpdate(doc, bytes.slice(1)));
    } else Y.applyUpdate(doc, bytes.slice(1), 'remote');
  };
  socket.onclose = () => { status.textContent = 'offline'; };
  socket.onerror = () => { status.textContent = 'offline'; };
}

doc.on('update', (update, origin) => {
  if (origin === 'remote' || origin === persistence) return;
  if (socket?.readyState === WebSocket.OPEN) {
    status.textContent = 'pending';
    socket.send(update);
  } else status.textContent = 'offline';
});
document.querySelector('#append').addEventListener('click', () => {
  const input = document.querySelector('#edit');
  text.insert(text.length, input.value);
  input.value = '';
});
window.addEventListener('offline', () => { socket?.close(); status.textContent = 'offline'; });
window.addEventListener('online', connect);
connect();
