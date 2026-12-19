// The widget lives in its own document, and the Clipboard API only works for the focused one, so callers pass
// the widget window. Resolves true or false; never throws.
export async function copyText(text, targetWindow) {
    const w = targetWindow || (typeof window !== 'undefined' ? window : null);
    if (!w || typeof text !== 'string' || !text) return false;
    try {
        if (w.navigator?.clipboard?.writeText) {
            await w.navigator.clipboard.writeText(text);
            return true;
        }
    } catch {
        // Permission denied or document not focused; try the legacy path.
    }
    try {
        const doc = w.document;
        const area = doc.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        doc.body.appendChild(area);
        area.select();
        const ok = doc.execCommand('copy');
        area.remove();
        return !!ok;
    } catch {
        return false;
    }
}
