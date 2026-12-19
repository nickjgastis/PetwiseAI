// Floating (always on top) needs Document Picture-in-Picture: Chromium 116+. Everything else gets a normal popup.
export const BROWSERS = [
    { name: 'Google Chrome', floats: true },
    { name: 'Microsoft Edge', floats: true },
    { name: 'Brave and Opera', floats: true },
    { name: 'Safari', floats: false },
    { name: 'Firefox', floats: false },
];

export const BEST_BROWSERS = 'Chrome or Edge';
export const NO_FLOAT_NOTE = 'It opens as a normal window that does not stay on top of your PIMS.';

// Best guess from the user agent, for the warning copy only. chromium: true means "update it", not "switch".
export function detectBrowser(ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '') {
    if (/Firefox\/|FxiOS/.test(ua)) return { name: 'Firefox', chromium: false };
    if (/Edg\//.test(ua)) return { name: 'Edge', chromium: true };
    if (/OPR\//.test(ua)) return { name: 'Opera', chromium: true };
    if (/Chrome\/|Chromium\//.test(ua)) return { name: 'Chrome', chromium: true };
    if (/Safari\//.test(ua)) return { name: 'Safari', chromium: false };
    return { name: null, chromium: false };
}
