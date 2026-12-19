import React, { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuth0 } from '@auth0/auth0-react';
import { SmartPasteProvider } from '../SmartPasteProvider';
import SmartPasteSidebarItem from '../SmartPasteSidebarItem';
import SmartPasteButton from '../SmartPasteButton';
import { __resetPictureInPicture, closeWindow, isWindowOpen } from '../hooks/usePictureInPicture';
import { fetchPreferences, fetchRecent, fetchRecord, savePreferences } from '../api';
import { installPip, removePip } from '../dev/testWindow';

jest.mock('@auth0/auth0-react', () => ({ useAuth0: jest.fn() }));
jest.mock('../../../constants/features', () => ({ SMARTPASTE_WIDGET: true }));
jest.mock('../api', () => ({
    fetchPreferences: jest.fn(),
    savePreferences: jest.fn(() => Promise.resolve({ data: {}, error: null })),
    fetchRecent: jest.fn(() => Promise.resolve({ data: [], error: null })),
    fetchRecord: jest.fn(() => Promise.resolve({ data: null, error: null })),
    seedFixtures: jest.fn(),
    clearFixtures: jest.fn(),
}));
jest.mock('../SmartPasteWidget', () => () => <div data-testid="widget">widget</div>);

const signIn = (sub = 'auth0|a') => useAuth0.mockReturnValue({ isAuthenticated: !!sub, user: sub ? { sub } : null });

const Where = () => {
    const { pathname, hash } = useLocation();
    return <span data-testid="where">{pathname + hash}</span>;
};

const tree = (api, isMobile = false) => (
    <MemoryRouter>
        <SmartPasteProvider isMobile={isMobile} apiRef={api}>
            <ul>
                <SmartPasteSidebarItem collapsed={false} />
            </ul>
            <SmartPasteButton />
            <textarea aria-label="notes" />
            <Where />
        </SmartPasteProvider>
    </MemoryRouter>
);

const mount = ({ isMobile = false } = {}) => {
    const api = createRef();
    return { api, ...render(tree(api, isMobile)) };
};

const settingsSwitch = (name) => {
    if (!screen.queryByRole('dialog')) fireEvent.click(screen.getByRole('button', { name: 'SmartPaste settings' }));
    return screen.getByRole('switch', { name });
};
const pageButton = () => screen.queryByTitle(/^Open SmartPaste for pasting/);
const shortcut = (target = window) => fireEvent.keyDown(target, { code: 'KeyS', key: 'ß', altKey: true });

let pip;
beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    jest.clearAllMocks();
    pip = installPip();
    signIn();
    fetchPreferences.mockResolvedValue({ data: {}, error: null });
    savePreferences.mockResolvedValue({ data: {}, error: null });
    fetchRecent.mockResolvedValue({ data: [], error: null });
    fetchRecord.mockResolvedValue({ data: null, error: null });
});
afterEach(() => {
    delete document.hidden;
    closeWindow();
    __resetPictureInPicture();
    removePip();
});

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const ready = () => waitFor(() => expect(fetchPreferences).toHaveBeenCalled()).then(settle);
const opened = async () => {
    await waitFor(() => expect(isWindowOpen()).toBe(true));
    await settle();
};
const setHidden = (hidden) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
    });
};

describe('SmartPasteProvider', () => {
    it('never opens by itself: no nav-click launch, no media session handler', async () => {
        navigator.mediaSession = { setActionHandler: jest.fn() };
        try {
            mount();
            await ready();
            fireEvent.click(document.body);
            expect(pip.requestWindow).not.toHaveBeenCalled();
            expect(navigator.mediaSession.setActionHandler).not.toHaveBeenCalled();
        } finally {
            delete navigator.mediaSession;
        }
    });

    it('opens from the page button, the sidebar and the shortcut, even while typing', async () => {
        mount();
        await ready();
        fireEvent.click(pageButton());
        expect(pip.requestWindow).toHaveBeenCalledTimes(1);
        await opened();
        act(() => closeWindow());
        fireEvent.click(screen.getByTitle(/^Open SmartPaste \(/));
        expect(pip.requestWindow).toHaveBeenCalledTimes(2);
        await opened();
        act(() => closeWindow());
        shortcut(screen.getByLabelText('notes'));
        expect(pip.requestWindow).toHaveBeenCalledTimes(3);
    });

    it('ignores other keys', async () => {
        mount();
        await ready();
        fireEvent.keyDown(window, { code: 'KeyS', key: 'S', shiftKey: true });
        fireEvent.keyDown(window, { code: 'KeyS', key: 's', metaKey: true });
        expect(pip.requestWindow).not.toHaveBeenCalled();
    });

    it('closes when the vet switches back to the PetWise tab, not when they click into PetWise', async () => {
        mount();
        await ready();
        shortcut();
        await opened();
        fireEvent.focus(window);
        fireEvent.mouseDown(document.body);
        expect(isWindowOpen()).toBe(true);
        setHidden(true);
        expect(isWindowOpen()).toBe(true);
        setHidden(false);
        expect(isWindowOpen()).toBe(false);
        expect(pip.windows[0].close).toHaveBeenCalled();
    });

    it('stays open on return when the vet turned that off', async () => {
        mount();
        await ready();
        fireEvent.click(settingsSwitch('Close when I switch back to the PetWise tab'));
        expect(localStorage.getItem('pw_smartpaste_keep_open:auth0|a')).toBe('1');
        shortcut();
        await opened();
        setHidden(true);
        setHidden(false);
        expect(isWindowOpen()).toBe(true);
    });

    it('turning it off closes the window and removes the button and shortcut', async () => {
        mount();
        await ready();
        shortcut();
        await opened();
        fireEvent.click(settingsSwitch('SmartPaste on'));
        expect(isWindowOpen()).toBe(false);
        expect(savePreferences).toHaveBeenCalledWith({ smartpaste_auto_launch: false });
        expect(localStorage.getItem('pw_smartpaste_off:auth0|a')).toBe('1');
        expect(pageButton()).toBeNull();
        shortcut();
        expect(pip.requestWindow).toHaveBeenCalledTimes(1);
    });

    it('the settings help link goes to the SmartPaste guide', async () => {
        mount();
        await ready();
        fireEvent.click(screen.getByRole('button', { name: 'SmartPaste settings' }));
        fireEvent.click(screen.getByRole('button', { name: /How SmartPaste works/ }));
        expect(screen.getByTestId('where')).toHaveTextContent('/dashboard/help#smartpaste');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('settings say which browsers float the window', async () => {
        mount();
        await ready();
        fireEvent.click(screen.getByRole('button', { name: 'SmartPaste settings' }));
        expect(screen.getByText(/Works best in Chrome or Edge/)).toBeInTheDocument();
    });

    it('settings warn when the browser cannot float it', async () => {
        removePip();
        mount();
        await ready();
        fireEvent.click(screen.getByRole('button', { name: 'SmartPaste settings' }));
        expect(screen.getByText(/can’t keep SmartPaste on top/)).toBeInTheDocument();
    });

    it('in a browser that cannot float it, warns instead of opening, with an open-anyway escape hatch', async () => {
        removePip();
        const popup = jest.spyOn(window, 'open').mockReturnValue(null);
        try {
            mount();
            await ready();
            fireEvent.click(pageButton());
            shortcut();
            expect(popup).not.toHaveBeenCalled();
            expect(screen.getByRole('dialog', { name: /SmartPaste needs Chrome or Edge|Update/ })).toBeInTheDocument();
            fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
            expect(screen.queryByRole('dialog')).toBeNull();
            fireEvent.click(pageButton());
            fireEvent.click(screen.getByRole('button', { name: /Open anyway/ }));
            expect(popup).toHaveBeenCalledTimes(1);
            expect(screen.queryByRole('dialog')).toBeNull();
        } finally {
            popup.mockRestore();
        }
    });

    it('turning it on saves the preference without opening', async () => {
        fetchPreferences.mockResolvedValue({ data: { smartpaste_auto_launch: false }, error: null });
        mount();
        await ready();
        expect(pageButton()).toBeNull();
        fireEvent.click(settingsSwitch('SmartPaste on'));
        expect(savePreferences).toHaveBeenCalledWith({ smartpaste_auto_launch: true });
        expect(pip.requestWindow).not.toHaveBeenCalled();
        expect(pageButton()).not.toBeNull();
    });

    it('the sidebar label turns it back on and opens', async () => {
        fetchPreferences.mockResolvedValue({ data: { smartpaste_auto_launch: false }, error: null });
        mount();
        await ready();
        fireEvent.click(screen.getByTitle(/^Open SmartPaste \(/));
        expect(pip.requestWindow).toHaveBeenCalledTimes(1);
        expect(savePreferences).toHaveBeenCalledWith({ smartpaste_auto_launch: true });
    });

    it('stays off when turned off locally before the preferences column existed', async () => {
        fetchPreferences.mockResolvedValue({ data: null, error: { code: 'PREFS_UNAVAILABLE' } });
        localStorage.setItem('pw_smartpaste_off:auth0|a', '1');
        mount();
        await ready();
        expect(pageButton()).toBeNull();
        shortcut();
        expect(pip.requestWindow).not.toHaveBeenCalled();
    });

    it('polls only while the window is open', async () => {
        mount();
        await ready();
        expect(fetchRecent).not.toHaveBeenCalled();
        shortcut();
        await waitFor(() => expect(fetchRecent).toHaveBeenCalled());
    });

    it('closes the window and clears data on logout and account switch', async () => {
        const { api, rerender } = mount();
        await ready();
        shortcut();
        await opened();
        signIn('auth0|b');
        rerender(tree(api));
        expect(isWindowOpen()).toBe(false);
        expect(pip.windows[0].close).toHaveBeenCalled();
        expect(savePreferences).not.toHaveBeenCalled();
    });

    it('is unavailable on mobile', async () => {
        mount({ isMobile: true });
        await act(async () => {});
        expect(screen.queryByLabelText('SmartPaste settings')).toBeNull();
        expect(pageButton()).toBeNull();
        shortcut();
        expect(pip.requestWindow).not.toHaveBeenCalled();
    });
});

