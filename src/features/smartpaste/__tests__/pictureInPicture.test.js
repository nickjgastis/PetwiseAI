import { __resetPictureInPicture, closeWindow, getSupport, getWidgetRoot, isWindowOpen, onWindowClosed, openWindow } from '../hooks/usePictureInPicture';
import { flush, installPip, makeWindow, removePip } from '../dev/testWindow';

afterEach(() => {
    closeWindow();
    __resetPictureInPicture();
    removePip();
    jest.restoreAllMocks();
});

describe('usePictureInPicture window manager', () => {
    it('detects support', () => {
        expect(getSupport({ documentPictureInPicture: { requestWindow() {} }, open() {} })).toBe('pip');
        expect(getSupport({ open() {} })).toBe('popup');
        expect(getSupport({})).toBe('none');
    });

    it('requests the window synchronously and only once for rapid clicks', async () => {
        const { requestWindow } = installPip();
        const a = openWindow({ width: 340, height: 460 });
        const b = openWindow({ width: 340, height: 460 });
        expect(requestWindow).toHaveBeenCalledTimes(1);
        expect(requestWindow).toHaveBeenCalledWith({ width: 340, height: 460 });
        expect(isWindowOpen()).toBe(true);
        const [wa, wb] = await Promise.all([a, b]);
        expect(wa).toBe(wb);
    });

    it('focuses the existing window instead of opening another', async () => {
        const { requestWindow, windows } = installPip();
        await openWindow({ width: 340, height: 460 });
        await openWindow({ width: 340, height: 460 });
        expect(requestWindow).toHaveBeenCalledTimes(1);
        expect(windows[0].focus).toHaveBeenCalled();
    });

    it('sets a title with no patient details and a mount root', async () => {
        installPip();
        const win = await openWindow({ width: 340, height: 460 });
        expect(win.document.title).toBe('PetWise SmartPaste');
        expect(getWidgetRoot(win)).not.toBeNull();
    });

    it('reports why the window closed', async () => {
        installPip();
        const reasons = [];
        onWindowClosed((r) => reasons.push(r));
        await openWindow({ width: 340, height: 460 });
        closeWindow();
        expect(reasons).toEqual(['program']);
        const win = await openWindow({ width: 340, height: 460 });
        win.dispatchEvent(new Event('pagehide'));
        expect(reasons).toEqual(['program', 'user']);
        expect(isWindowOpen()).toBe(false);
    });

    it('resolves null when the browser refuses', async () => {
        window.documentPictureInPicture = { requestWindow: jest.fn(() => Promise.reject(new Error('NotAllowedError'))) };
        await expect(openWindow({ width: 340, height: 460 })).resolves.toBeNull();
        expect(isWindowOpen()).toBe(false);
    });

    it('falls back to a single named popup without PiP', async () => {
        const popup = makeWindow();
        const open = jest.spyOn(window, 'open').mockImplementation(() => popup);
        const win = await openWindow({ width: 340, height: 460 });
        expect(win).toBe(popup);
        expect(open).toHaveBeenCalledWith('', 'pw_smartpaste', expect.stringContaining('popup'));
        await openWindow({ width: 340, height: 460 });
        expect(open).toHaveBeenCalledTimes(1);
        await flush();
    });

    it('returns null when the popup is blocked', async () => {
        jest.spyOn(window, 'open').mockImplementation(() => null);
        await expect(openWindow({ width: 340, height: 460 })).resolves.toBeNull();
    });
});
