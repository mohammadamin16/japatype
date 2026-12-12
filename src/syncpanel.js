// The "Sync" folder at the top of the tweak panel: create or enter a sync code, see the status.
// The folder is rebuilt when syncing is switched on or off; the status line updates in place.
import { formatCode } from './synccode.js';

const STATE_TEXT = {
  off: () => 'Not syncing. Progress stays in this browser.',
  syncing: () => 'Syncing…',
  synced: (s) => `Synced at ${time(s.lastSync)}.`,
  offline: (s) => `Offline. ${waiting(s)} will upload when you’re back online.`,
  denied: () => 'The server doesn’t know this code. Check it, or create a new one.',
  error: (s) => `Sync failed: ${s.error}. It will retry.`,
};

const time = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–');
const waiting = (s) => (s.pending === 1 ? '1 word' : `${s.pending} words`);

/** Ask the browser not to evict our IndexedDB data. Only when the user sets up sync: Firefox asks. */
function persist() {
  navigator.storage?.persist?.().catch(() => {});
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // navigator.clipboard only exists on https and localhost, not on `dev:lan`
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** `sync` is from createSync(); the folder appears once it has loaded the saved code. */
export async function initSyncPanel(pane, sync) {
  const ui = { status: '', input: '', code: '' };
  let folder = null;
  let statusView = null;
  let wasOn = null;
  let note = ''; // a message from the last button press, shown until the status changes

  const line = (s) => note || (STATE_TEXT[s.state] ?? STATE_TEXT.error)(s)
    + (s.state === 'synced' && s.pending ? ` ${waiting(s)} still to upload.` : '');

  function build(s) {
    folder?.dispose();
    folder = pane.addFolder({ title: 'Sync', index: 0, expanded: true });
    ui.status = line(s);
    statusView = folder.addBinding(ui, 'status', { readonly: true, multiline: true, rows: 2, label: 'status', interval: 0 });

    if (!s.code) {
      folder.addButton({ title: 'Create a sync code' }).on('click', () => act(async () => {
        await sync.createCode();
        persist();
      }));
      folder.addBlade({ view: 'separator' });
      folder.addBinding(ui, 'input', { label: 'have a code?' });
      folder.addButton({ title: 'Use this code' }).on('click', () => act(async () => {
        await sync.join(ui.input);
        ui.input = '';
        persist();
      }));
      return;
    }

    ui.code = formatCode(s.code);
    folder.addBinding(ui, 'code', { readonly: true, label: 'your code', interval: 0 });
    folder.addButton({ title: 'Copy code' }).on('click', async () => {
      note = (await copyText(s.code)) ? 'Copied. Enter it on your other devices, and keep a copy somewhere safe.' : 'Couldn’t copy; write the code down instead.';
      refresh(sync.status);
    });
    folder.addBinding({ tip: 'Keep this code somewhere safe: it is the only way back to your synced progress. Anyone with it can read and add to your progress.' }, 'tip', { readonly: true, multiline: true, rows: 3, label: '', interval: 0 });
    folder.addButton({ title: 'Sync now' }).on('click', () => act(() => sync.syncNow()));
    folder.addButton({ title: 'Stop syncing on this device' }).on('click', () => {
      if (!confirm('Stop syncing on this device? Its progress stays here, and you can enter the code again later.')) return;
      act(() => sync.leave());
    });
  }

  async function act(fn) {
    note = '';
    try {
      await fn();
    } catch (err) {
      note = err.message;
    }
    refresh(sync.status);
  }

  function refresh(s) {
    const on = !!s.code;
    if (on !== wasOn) {
      wasOn = on;
      build(s);
      return;
    }
    ui.status = line(s);
    statusView?.refresh();
  }

  await sync.init();
  refresh(sync.status);
  return (s) => {
    note = '';
    refresh(s);
  };
}
