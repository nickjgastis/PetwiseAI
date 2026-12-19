import { clampSize, isShortcut, readLocalOff, readSize, writeLocalOff, writeSize } from '../utils/prefs';

const key = (over = {}) => ({ code: 'KeyS', key: 'ß', altKey: true, shiftKey: false, metaKey: false, ctrlKey: false, repeat: false, isComposing: false, ...over });

describe('isShortcut', () => {
    it('matches Alt/Option+S by physical key, whatever character it types', () => {
        expect(isShortcut(key())).toBe(true);
        expect(isShortcut(key({ key: 's' }))).toBe(true);
    });

    it.each([
        ['no Alt', { altKey: false }],
        ['extra Shift', { shiftKey: true }],
        ['extra Cmd', { metaKey: true }],
        ['extra Ctrl', { ctrlKey: true }],
        ['another key', { code: 'KeyD' }],
        ['key repeat', { repeat: true }],
        ['IME composition', { isComposing: true }],
    ])('ignores %s', (_, over) => {
        expect(isShortcut(key(over))).toBe(false);
    });
});

describe('local flags', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it('persists the off flag per user', () => {
        writeLocalOff('auth0|a', true);
        expect(readLocalOff('auth0|a')).toBe(true);
        expect(readLocalOff('auth0|b')).toBe(false);
    });

    it('remembers size per mode and clamps to the PiP minimum', () => {
        writeSize('auth0|a', 'minimized', 100, 20);
        expect(readSize('auth0|a', 'minimized')).toEqual({ width: 240, height: 52 });
        writeSize('auth0|a', 'compact', 300, 200);
        expect(localStorage.getItem('pw_smartpaste_size_v4:auth0|a:compact')).toBeNull();
        expect(readSize('auth0|a', 'expanded')).toEqual({ width: 420, height: 480 });
        localStorage.setItem('pw_smartpaste_size_v4:auth0|a:expanded', 'garbage');
        expect(readSize('auth0|a', 'expanded')).toEqual({ width: 420, height: 480 });
        expect(clampSize('x', 'y')).toEqual({ width: 420, height: 480 });
    });

    it('stores nothing clinical', () => {
        writeLocalOff('auth0|a', true);
        writeSize('auth0|a', 'expanded', 360, 480);
        const all = [...Object.values(localStorage), ...Object.values(sessionStorage)].join(' ');
        expect(all).toMatch(/^[\d{}":,a-z ]*$/);
    });
});
