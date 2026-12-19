import React, { Suspense, lazy, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth0 } from '@auth0/auth0-react';
import { useNavigate } from 'react-router-dom';
import { SMARTPASTE_WIDGET } from '../../constants/features';
import { SmartPasteChromeContext, SmartPasteContext } from './SmartPasteContext';
import { clearFixtures, fetchPreferences, savePreferences, seedFixtures } from './api';
import { useSmartPasteRecords } from './hooks/useSmartPasteRecords';
import { closeWindow, getSupport, getWidgetRoot, openWindow, resizeWindow, usePictureInPicture } from './hooks/usePictureInPicture';
import { resetLastOpened } from './utils/events';
import UnsupportedBrowserDialog from './UnsupportedBrowserDialog';
import { DEFAULT_SIZES, MODES, isShortcut, isSmartPasteDesktop, readCloseOnReturn, readLocalOff, readSize, writeCloseOnReturn, writeLocalOff, writeSize } from './utils/prefs';

const loadWidget = () => import('./SmartPasteWidget');
const SmartPasteWidget = lazy(loadWidget);
const modeKey = (sub) => `pw_smartpaste_mode:${sub}`;

const readMode = (sub) => {
    try {
        const m = sub && localStorage.getItem(modeKey(sub));
        return MODES.includes(m) ? m : 'expanded';
    } catch {
        return 'expanded';
    }
};

const EMPTY_RECORDS = Object.freeze({
    recent: [],
    listStatus: 'idle',
    syncState: 'ok',
    lastSyncedAt: null,
    selectedId: null,
    selected: null,
    selectedStatus: 'idle',
    formatted: null,
    select: () => {},
    refresh: () => {},
});

const Shell = () => (
    <div className="flex h-full items-center justify-center bg-white" style={{ fontFamily: 'var(--font-sans)' }}>
        <div className="h-4 w-4 rounded-full border-2 border-[#2d5fb8] border-t-transparent animate-spin" />
    </div>
);

// Lives beside the app, not around it: record polling re-renders only this subtree and the widget.
function WidgetHost({ chrome, userKey, onAuthError }) {
    const navigate = useNavigate();
    const records = useSmartPasteRecords({ active: chrome.isOpen, userKey, onAuthError });
    const recordsRef = useRef(records);
    recordsRef.current = records;

    const openRecordInPetWise = useCallback(
        (id) => {
            const { recent, selected } = recordsRef.current;
            const rec = (selected?.id === id && selected) || recent.find((r) => r.id === id);
            navigate(rec?.caseId ? `/dashboard/cases/${rec.caseId}` : '/dashboard/saved-reports');
            chrome.returnToPetWise();
        },
        [navigate, chrome]
    );

    const value = useMemo(() => ({ ...chrome, records, openRecordInPetWise }), [chrome, records, openRecordInPetWise]);
    const root = getWidgetRoot(chrome.pipWindow);
    if (!root) return null;
    return createPortal(
        <SmartPasteContext.Provider value={value}>
            <Suspense fallback={<Shell />}>
                <SmartPasteWidget />
            </Suspense>
        </SmartPasteContext.Provider>,
        root
    );
}

// apiRef exposes { wipe } to Dashboard, which renders this provider and so can't use the context.
export function SmartPasteProvider({ children, isMobile = false, apiRef }) {
    const { user, isAuthenticated } = useAuth0();
    const sub = isAuthenticated ? user?.sub || null : null;
    const { win, kind } = usePictureInPicture();
    const support = useMemo(() => getSupport(), []);
    const available = SMARTPASTE_WIDGET && !isMobile && !!sub && support !== 'none' && isSmartPasteDesktop();

    const [prefsStatus, setPrefsStatus] = useState('loading');
    const [savedAutoLaunch, setSavedAutoLaunch] = useState(undefined);
    const [localOff, setLocalOff] = useState(() => readLocalOff(sub));
    const [closeOnReturn, setCloseOnReturnState] = useState(() => readCloseOnReturn(sub));
    const [mode, setModeState] = useState(() => readMode(sub));
    const [epoch, setEpoch] = useState(0);
    const [browserWarning, setBrowserWarning] = useState(false);
    const enabled = available && savedAutoLaunch !== false && !localOff;

    const live = useRef({});
    live.current = { sub, available, mode };

    useEffect(() => {
        setLocalOff(readLocalOff(sub));
        setCloseOnReturnState(readCloseOnReturn(sub));
        setModeState(readMode(sub));
        setSavedAutoLaunch(undefined);
        if (!sub || !SMARTPASTE_WIDGET || isMobile) {
            setPrefsStatus('loading');
            return undefined;
        }
        let current = true;
        setPrefsStatus('loading');
        fetchPreferences().then(({ data, error }) => {
            if (!current) return;
            if (error?.code === 'PREFS_UNAVAILABLE') return setPrefsStatus('loaded');
            if (error) return setPrefsStatus('error');
            const saved = data?.smartpaste_auto_launch;
            setSavedAutoLaunch(typeof saved === 'boolean' ? saved : undefined);
            if (MODES.includes(data?.smartpaste_mode)) setModeState(data.smartpaste_mode);
            setPrefsStatus('loaded');
        });
        return () => {
            current = false;
        };
    }, [sub, isMobile]);

    const wipe = useCallback(() => {
        closeWindow();
        resetLastOpened();
        setEpoch((n) => n + 1);
    }, []);

    // Signing out or switching accounts closes the window and drops every record held in memory.
    const lastSub = useRef(sub);
    useEffect(() => {
        if (lastSub.current !== sub) wipe();
        lastSub.current = sub;
    }, [sub, wipe]);

    // Remember the size the vet drags the window to, per mode.
    useEffect(() => {
        if (!win) return undefined;
        let t = null;
        const onResize = () => {
            clearTimeout(t);
            t = setTimeout(() => writeSize(live.current.sub, live.current.mode, win.innerWidth, win.innerHeight), 400);
        };
        win.addEventListener('resize', onResize);
        return () => {
            clearTimeout(t);
            win.removeEventListener('resize', onResize);
        };
    }, [win]);

    useEffect(() => () => closeWindow(), []);

    // Only ever opened by the vet (button, sidebar, shortcut): requestWindow needs the transient user activation, so
    // nothing may await before openWindow. Opening on blur instead makes Chrome steal focus from the PIMS.
    // Without Document PiP it can't stay on top of the PIMS, so explain that instead (Open anyway still works).
    const open = useCallback((e, { force = false } = {}) => {
        const { sub: s, mode: m, available: a } = live.current;
        if (!a) return;
        if (support !== 'pip' && !force) return setBrowserWarning(true);
        openWindow({ ...readSize(s, m), takeOver: true });
    }, [support]);
    const openAnyway = useCallback(() => {
        setBrowserWarning(false);
        open(null, { force: true });
    }, [open]);

    useEffect(() => {
        if (!enabled) return undefined;
        const onKey = (e) => {
            if (!isShortcut(e)) return;
            e.preventDefault();
            open();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [enabled, open]);

    // Switching back to the PetWise tab closes it. Clicking into PetWise while its tab is still showing (beside a
    // desktop PIMS) does not, so the vet can go back and forth between the two windows.
    useEffect(() => {
        if (!win || !enabled || !closeOnReturn) return undefined;
        const onVisible = () => !document.hidden && closeWindow();
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [win, enabled, closeOnReturn]);

    const setCloseOnReturn = useCallback((next) => {
        writeCloseOnReturn(live.current.sub, !!next);
        setCloseOnReturnState(!!next);
    }, []);

    // The sidebar switch turns the whole feature on or off (buttons, shortcut). Off also closes the window.
    const setEnabled = useCallback((next) => {
        const c = live.current;
        if (!c.available) return;
        writeLocalOff(c.sub, !next);
        setLocalOff(!next);
        setSavedAutoLaunch(!!next);
        if (!next) closeWindow();
        savePreferences({ smartpaste_auto_launch: !!next });
    }, []);

    const setMode = useCallback((next) => {
        if (!MODES.includes(next)) return;
        const s = live.current.sub;
        setModeState(next);
        try {
            localStorage.setItem(modeKey(s), next);
        } catch {
            // Storage unavailable; the mode still applies for this window.
        }
        const size = readSize(s, next) || DEFAULT_SIZES[next];
        resizeWindow(size.width, size.height);
        savePreferences({ smartpaste_mode: next });
    }, []);

    const returnToPetWise = useCallback(() => {
        try {
            window.focus();
        } catch {
            // Browsers may refuse; the main tab is still one click away.
        }
    }, []);

    const dev = useMemo(() => (process.env.NODE_ENV === 'development' ? { seed: seedFixtures, clear: clearFixtures } : null), []);

    const chrome = useMemo(
        () => ({
            available,
            support,
            isOpen: !!win,
            enabled,
            prefsStatus,
            open,
            close: closeWindow,
            setEnabled,
            closeOnReturn,
            setCloseOnReturn,
            returnToPetWise,
            openRecordInPetWise: () => {},
            mode,
            setMode,
            pipWindow: win,
            fallbackNotice: kind === 'popup',
            records: EMPTY_RECORDS,
            dev,
            prefetch: loadWidget,
            wipe,
        }),
        [available, support, win, kind, enabled, prefsStatus, open, setEnabled, closeOnReturn, setCloseOnReturn, returnToPetWise, mode, setMode, dev, wipe]
    );

    useImperativeHandle(apiRef, () => ({ wipe }), [wipe]);

    const onAuthError = useCallback(() => wipe(), [wipe]);

    return (
        <SmartPasteChromeContext.Provider value={chrome}>
            {children}
            {available && <WidgetHost chrome={chrome} userKey={sub ? `${sub}#${epoch}` : null} onAuthError={onAuthError} />}
            {available && browserWarning && <UnsupportedBrowserDialog onClose={() => setBrowserWarning(false)} onOpenAnyway={openAnyway} />}
        </SmartPasteChromeContext.Provider>
    );
}

export default SmartPasteProvider;
