import { useSyncExternalStore } from 'react';

// One widget window per tab, held at module level so Strict Mode, remounts and rapid clicks share it.
// Other PetWise tabs learn about it over a BroadcastChannel (messages still arrive in background tabs,
// unlike timers, which Chrome throttles there).

const CHANNEL = 'pw-smartpaste';
const POPUP_NAME = 'pw_smartpaste';
const TITLE = 'PetWise SmartPaste';
const TAB_ID = Math.random().toString(36).slice(2);
// A close within this long after another tab opened its window was caused by that tab, not the vet.
const REPLACED_MS = 3000;

const store = {
    win: null,
    kind: null,
    pending: null,
    closingOnPurpose: false,
    remoteOwner: null,
    remoteOpenedAt: 0,
    cleanup: [],
};
let snapshot = { win: null, kind: null, remoteOpen: false };
const listeners = new Set();
const closeListeners = new Set();
let channel = null;

const emitChange = () => {
    snapshot = { win: store.win, kind: store.kind, remoteOpen: !!store.remoteOwner };
    listeners.forEach((l) => l());
};

export const getSupport = (w = typeof window !== 'undefined' ? window : null) => {
    if (!w) return 'none';
    if ('documentPictureInPicture' in w && typeof w.documentPictureInPicture?.requestWindow === 'function') return 'pip';
    if (typeof w.open === 'function') return 'popup';
    return 'none';
};

const post = (message) => {
    try {
        channel?.postMessage({ ...message, tabId: TAB_ID });
    } catch {
        // Channel closed.
    }
};

function ensureChannel() {
    if (channel || typeof BroadcastChannel === 'undefined') return;
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = ({ data }) => {
        if (!data || data.tabId === TAB_ID) return;
        if (data.type === 'opened') {
            store.remoteOwner = data.tabId;
            store.remoteOpenedAt = Date.now();
        } else if (data.type === 'closed' && store.remoteOwner === data.tabId) {
            store.remoteOwner = null;
        } else if (data.type === 'who' && store.win) {
            post({ type: 'opened' });
        } else if (data.type === 'close-request' && store.win) {
            closeWindow();
        }
        emitChange();
    };
    // A tab that died without saying so would block auto-launch forever; ask again when this tab is shown.
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        store.remoteOwner = null;
        emitChange();
        post({ type: 'who' });
    });
    window.addEventListener('pagehide', () => {
        if (store.win) closeWindow();
    });
    post({ type: 'who' });
}

const absolutize = (css, origin) => css.replace(/url\(\s*(['"]?)\/(?!\/)/g, `url($1${origin}/`);

// Copies the app's stylesheets (Tailwind, global.css, the inline @font-face in index.html, CRA dev style tags,
// lazily added chunk CSS) into the widget document and keeps them in sync.
function mirrorStyles(win) {
    const origin = window.location.origin;
    const target = win.document.head;
    let clones = [];
    const sync = () => {
        clones.forEach((n) => n.remove());
        clones = [];
        document.head.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => {
            let clone;
            if (node.tagName === 'LINK') {
                clone = win.document.createElement('link');
                clone.rel = 'stylesheet';
                clone.href = node.href;
                if (node.media) clone.media = node.media;
            } else {
                clone = win.document.createElement('style');
                clone.textContent = absolutize(node.textContent || '', origin);
            }
            target.appendChild(clone);
            clones.push(clone);
        });
        win.document.documentElement.className = document.documentElement.className;
    };
    sync();
    let queued = null;
    const observer = new MutationObserver(() => {
        clearTimeout(queued);
        queued = setTimeout(sync, 30);
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
        clearTimeout(queued);
        observer.disconnect();
    };
}

function handleClosed() {
    if (!store.win) return;
    const replaced = !!store.remoteOwner && Date.now() - store.remoteOpenedAt < REPLACED_MS;
    const reason = store.closingOnPurpose ? 'program' : replaced ? 'replaced' : 'user';
    store.cleanup.forEach((fn) => fn());
    store.cleanup = [];
    store.win = null;
    store.kind = null;
    store.closingOnPurpose = false;
    post({ type: 'closed' });
    emitChange();
    closeListeners.forEach((l) => l(reason));
}

function setup(win, kind) {
    const doc = win.document;
    doc.title = TITLE;
    const base = doc.createElement('base');
    base.href = `${window.location.origin}/`;
    doc.head.appendChild(base);
    doc.body.style.margin = '0';
    doc.body.style.background = '#ffffff';
    let root = doc.getElementById('pw-smartpaste-root');
    if (!root) {
        root = doc.createElement('div');
        root.id = 'pw-smartpaste-root';
        root.style.height = '100%';
        doc.body.appendChild(root);
    }
    doc.documentElement.style.height = '100%';
    doc.body.style.height = '100%';
    store.win = win;
    store.kind = kind;
    store.cleanup.push(mirrorStyles(win));
    const onHide = () => handleClosed();
    win.addEventListener('pagehide', onHide);
    store.cleanup.push(() => win.removeEventListener('pagehide', onHide));
    if (kind === 'popup') {
        // Popups don't always fire pagehide when the vet closes them.
        const poll = setInterval(() => win.closed && handleClosed(), 1000);
        store.cleanup.push(() => clearInterval(poll));
    }
    post({ type: 'opened' });
    emitChange();
    return win;
}

export const getWidgetRoot = (win) => win?.document?.getElementById('pw-smartpaste-root') || null;

export const isWindowOpen = () => !!store.win || !!store.pending;

// Must be called synchronously inside a trusted click or key press (requestWindow needs the transient user
// activation). Resolves the window, or null when the browser refused (blocked popup, no activation, unsupported).
export function openWindow({ width, height, takeOver = false } = {}) {
    ensureChannel();
    if (store.win && !store.win.closed) {
        try {
            store.win.focus();
        } catch {
            // Some browsers refuse focus without activation; the window is already visible.
        }
        return Promise.resolve(store.win);
    }
    if (store.pending) return store.pending;
    if (takeOver && store.remoteOwner) post({ type: 'close-request' });
    const support = getSupport();
    if (support === 'pip') {
        let request;
        try {
            request = window.documentPictureInPicture.requestWindow({ width, height });
        } catch {
            return Promise.resolve(null);
        }
        store.pending = Promise.resolve(request)
            .then((win) => setup(win, 'pip'))
            .catch(() => null)
            .finally(() => {
                store.pending = null;
                emitChange();
            });
        emitChange();
        return store.pending;
    }
    if (support === 'popup') {
        let win = null;
        try {
            win = window.open('', POPUP_NAME, `popup,width=${width},height=${height}`);
        } catch {
            win = null;
        }
        if (!win) return Promise.resolve(null);
        // A popup that survived a reload of this tab still holds the old document; start it clean.
        win.document.head.innerHTML = '';
        win.document.body.innerHTML = '';
        return Promise.resolve(setup(win, 'popup'));
    }
    return Promise.resolve(null);
}

export function closeWindow() {
    if (!store.win) return;
    store.closingOnPurpose = true;
    const win = store.win;
    try {
        win.close();
    } catch {
        // Already gone.
    }
    handleClosed();
}

export function resizeWindow(width, height) {
    try {
        store.win?.resizeTo(width, height);
        return true;
    } catch {
        return false;
    }
}

// reason: 'user' (the vet closed it), 'program' (we closed it), 'replaced' (another tab took over).
export function onWindowClosed(listener) {
    closeListeners.add(listener);
    return () => closeListeners.delete(listener);
}

const subscribe = (l) => {
    ensureChannel();
    listeners.add(l);
    return () => listeners.delete(l);
};
const getSnapshot = () => snapshot;

// { win, kind: 'pip' | 'popup' | null, remoteOpen }
export const usePictureInPicture = () => useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

// Tests only.
export const __resetPictureInPicture = () => {
    store.cleanup.forEach((fn) => fn());
    Object.assign(store, { win: null, kind: null, pending: null, closingOnPurpose: false, remoteOwner: null, remoteOpenedAt: 0, cleanup: [] });
    snapshot = { win: null, kind: null, remoteOpen: false };
    closeListeners.clear();
};
