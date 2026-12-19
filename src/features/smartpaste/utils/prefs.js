// Chrome's document PiP window ignores anything under about 240x52.
export const PIP_MIN = { width: 240, height: 52 };

export const DEFAULT_SIZES = {
    expanded: { width: 420, height: 480 },
    minimized: { width: 280, height: 56 },
};

// A saved 'compact' (older builds) falls back to expanded.
export const MODES = ['expanded', 'minimized'];

const MOBILE_UA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;

export const offKey = (sub) => `pw_smartpaste_off:${sub}`;
// Versioned so sizes saved under an older default are dropped once.
export const sizeKey = (sub, mode) => `pw_smartpaste_size_v4:${sub}:${mode}`;
export const keepOpenKey = (sub) => `pw_smartpaste_keep_open:${sub}`;

export function clampSize(width, height, fallback = DEFAULT_SIZES.expanded) {
    const w = Number(width);
    const h = Number(height);
    return {
        width: Math.max(PIP_MIN.width, Math.round(Number.isFinite(w) ? w : fallback.width)),
        height: Math.max(PIP_MIN.height, Math.round(Number.isFinite(h) ? h : fallback.height)),
    };
}

function storageGet(store, key) {
    try {
        return store.getItem(key);
    } catch {
        return null;
    }
}

function storageSet(store, key, value) {
    try {
        if (value == null) store.removeItem(key);
        else store.setItem(key, value);
    } catch {
        // Private mode or a full quota. The in-memory flag still applies for this render.
    }
}

export function readLocalOff(sub) {
    if (!sub) return false;
    return storageGet(localStorage, offKey(sub)) === '1';
}

export function writeLocalOff(sub, off) {
    if (!sub) return;
    storageSet(localStorage, offKey(sub), off ? '1' : null);
}

// Closing on return to PetWise is the default; this stores the opt-out.
export function readCloseOnReturn(sub) {
    if (!sub) return true;
    return storageGet(localStorage, keepOpenKey(sub)) !== '1';
}

export function writeCloseOnReturn(sub, close) {
    if (!sub) return;
    storageSet(localStorage, keepOpenKey(sub), close ? null : '1');
}

export function readSize(sub, mode) {
    const fallback = DEFAULT_SIZES[mode] || DEFAULT_SIZES.expanded;
    if (!sub) return { ...fallback };
    const raw = storageGet(localStorage, sizeKey(sub, mode));
    if (!raw) return { ...fallback };
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed.width !== 'number' || typeof parsed.height !== 'number') return { ...fallback };
        return clampSize(parsed.width, parsed.height, fallback);
    } catch {
        return { ...fallback };
    }
}

export function writeSize(sub, mode, width, height) {
    if (!sub || !DEFAULT_SIZES[mode]) return;
    const size = clampSize(width, height, DEFAULT_SIZES[mode]);
    storageSet(localStorage, sizeKey(sub, mode), JSON.stringify(size));
}

function mediaMatches(query) {
    try {
        return !!window.matchMedia && window.matchMedia(query).matches;
    } catch {
        return false;
    }
}

// Same user-agent rule as Dashboard (not viewport width). Also refuses a phone installed as a PWA,
// including a standalone display whose UA string does not look like a phone.
export function isSmartPasteDesktop() {
    if (typeof navigator === 'undefined') return false;
    try {
        if (process.env.NODE_ENV === 'development' && localStorage.getItem('forceMobile') === 'true') return false;
    } catch {
        // ignore
    }
    const ua = navigator.userAgent || '';
    if (MOBILE_UA.test(ua)) return false;
    const standalone = mediaMatches('(display-mode: standalone)') || window.navigator?.standalone === true;
    if (!standalone) return true;
    if (MOBILE_UA.test(ua)) return false;
    const coarse = mediaMatches('(pointer: coarse)');
    const screenMin = Math.min(window.screen?.width || 0, window.screen?.height || 0);
    if (coarse && screenMin > 0 && screenMin < 500) return false;
    return true;
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
export const SHORTCUT_LABEL = IS_MAC ? 'Option+S' : 'Alt+S';

// Alt/Option+S, matched on the physical key: on a Mac event.key is 'ß' and differs by layout.
export function isShortcut(event) {
    if (!event || event.repeat || event.isComposing) return false;
    if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return false;
    return event.code === 'KeyS';
}
