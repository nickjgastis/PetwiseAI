import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchCase, fetchRecent, fetchRecord } from '../api';
import { getLastOpened, onWidgetRecordEvent } from '../utils/events';
import { formatRecord } from '../utils/recordFormatter';

export const POLL_MS = 15000;
export const BACKOFF_MS = [15000, 30000, 60000, 120000];
export const FULL_EVERY = 4;
const MAX_RECENT = 60;

const createdMs = (r) => Date.parse(r.createdAt || r.updatedAt || '') || 0;
// The record a case opens on: newest one with text, else the newest (shown as generating).
export const pickForCase = (rows) => {
    const sorted = rows.slice().sort((a, b) => createdMs(b) - createdMs(a));
    return sorted.find((r) => r.hasText && !r.generating) || sorted[0] || null;
};
const mergeById = (...lists) => {
    const m = new Map();
    lists.flat().forEach((r) => !m.has(r.id) && m.set(r.id, r));
    return [...m.values()];
};

// Raw Postgres timestamps share one format, so string order is time order; Date.parse covers anything else.
const newer = (a, b) => {
    if (!a) return false;
    if (!b) return true;
    const ta = Date.parse(a);
    const tb = Date.parse(b);
    return Number.isNaN(ta) || Number.isNaN(tb) ? a > b : ta > tb;
};
const byUpdated = (a, b) => (newer(a.updatedAt, b.updatedAt) ? -1 : newer(b.updatedAt, a.updatedAt) ? 1 : 0);
const maxUpdated = (rows, start) => rows.reduce((m, r) => (newer(r.updatedAt, m) ? r.updatedAt : m), start || null);

const EMPTY = {
    recent: [],
    listStatus: 'idle',
    syncState: 'ok',
    lastSyncedAt: null,
    selectedId: null,
    selected: null,
    selectedStatus: 'idle',
    formatted: null,
    caseRows: [],
    caseRowsFor: null,
    // Case being looked up to follow PetWise (its records aren't known yet), so the widget can show it loading.
    followingCase: null,
};

const statusFor = (record) => {
    if (record.generating) return 'generating';
    if (!String(record.reportText || '').trim()) return 'empty';
    return 'ready';
};

// The records object documented in SmartPasteContext. Never changes selectedId on its own: only select(),
// or a record the vet deliberately opened in PetWise.
export function useSmartPasteRecords({ active, userKey, onAuthError }) {
    const [state, setState] = useState(EMPTY);
    const stateRef = useRef(state);
    const onAuthErrorRef = useRef(onAuthError);
    onAuthErrorRef.current = onAuthError;

    const live = useRef({ active: false, userKey: null });
    const timer = useRef(null);
    const inFlight = useRef(false);
    const queued = useRef(false);
    const ticks = useRef(0);
    const failures = useRef(0);
    const since = useRef(null);
    const listAbort = useRef(null);
    const recordAbort = useRef(null);
    const recordSeq = useRef(0);
    const caseSeq = useRef(0);
    const followed = useRef(null);
    const formatCache = useRef(new Map());

    // Eager, so async callbacks that resolve before the next render still see the latest selection.
    const patch = useCallback((p) => {
        const s = stateRef.current;
        const next = { ...s, ...(typeof p === 'function' ? p(s) : p) };
        stateRef.current = next;
        setState(next);
    }, []);

    const authLost = useCallback(() => {
        clearTimeout(timer.current);
        live.current.active = false;
        onAuthErrorRef.current?.();
    }, []);

    // Every record in one case, for the type tabs; null on failure or if the account changed meanwhile.
    const loadCase = useCallback(
        async (caseId) => {
            const seq = ++caseSeq.current;
            const owner = live.current.userKey;
            const { data, error } = await fetchCase(caseId);
            if (seq !== caseSeq.current || live.current.userKey !== owner || error?.code === 'ABORTED') return null;
            if (error?.code === '401') {
                authLost();
                return null;
            }
            if (error) return null;
            const rows = Array.isArray(data) ? data : [];
            patch({ caseRows: rows, caseRowsFor: caseId });
            return rows;
        },
        [patch, authLost]
    );

    const loadRecord = useCallback(
        async (id, { keepContent = false } = {}) => {
            recordAbort.current?.abort();
            const controller = new AbortController();
            recordAbort.current = controller;
            const seq = ++recordSeq.current;
            const owner = live.current.userKey;
            if (!keepContent) patch({ selected: null, formatted: null, selectedStatus: 'loading' });
            const { data, error } = await fetchRecord(id, { signal: controller.signal });
            const current = seq === recordSeq.current && stateRef.current.selectedId === id && live.current.userKey === owner;
            if (!current || error?.code === 'ABORTED') return;
            if (error?.code === '401') return authLost();
            if (error) return patch(keepContent ? {} : { selectedStatus: 'error' });
            if (!data) return patch({ selected: null, formatted: null, selectedStatus: 'deleted' });
            const status = statusFor(data);
            const cacheKey = `${data.id}\u0000${data.updatedAt}`;
            let formatted = formatCache.current.get(cacheKey);
            if (!formatted && status === 'ready') {
                formatted = formatRecord(data);
                formatCache.current.set(cacheKey, formatted);
                if (formatCache.current.size > 20) formatCache.current.delete(formatCache.current.keys().next().value);
            }
            patch({ selected: data, formatted: status === 'ready' ? formatted : null, selectedStatus: status });
            if (data.caseId && data.caseId !== stateRef.current.caseRowsFor) loadCase(data.caseId);
        },
        [patch, authLost, loadCase]
    );

    const select = useCallback(
        (id) => {
            if (!id) return;
            const key = String(id);
            const { selectedId, selected } = stateRef.current;
            patch({ selectedId: key });
            // Re-selecting what's on screen (the editor saving again) refreshes in place instead of flashing a skeleton.
            loadRecord(key, { keepContent: key === selectedId && !!selected });
        },
        [patch, loadRecord]
    );

    // Opens a case on its newest record, unless the record on screen already belongs to it.
    const selectCase = useCallback(
        async (caseId) => {
            if (!caseId) return;
            const key = String(caseId);
            const { selected, recent, caseRows, caseRowsFor } = stateRef.current;
            if (selected?.caseId === key) return;
            const known = mergeById(recent.filter((r) => r.caseId === key), caseRowsFor === key ? caseRows : []);
            const pick = pickForCase(known);
            if (pick) return select(pick.id);
            const owner = live.current.userKey;
            patch({ followingCase: key });
            const rows = await loadCase(key);
            if (stateRef.current.followingCase === key) patch({ followingCase: null });
            if (!rows || live.current.userKey !== owner) return;
            const fetched = pickForCase(rows);
            if (fetched) select(fetched.id);
        },
        [select, loadCase, patch]
    );

    // Rows that changed since the last load: refresh the selection in place. Other records never switch it.
    const applyChanges = useCallback(
        (changed) => {
            const { selectedId, selected } = stateRef.current;
            const mine = changed.find((r) => r.id === selectedId);
            if (mine && (!selected || newer(mine.updatedAt, selected.updatedAt) || mine.hasText !== !!selected.reportText?.trim())) {
                loadRecord(selectedId, { keepContent: !!selected });
            }
        },
        [loadRecord]
    );

    const schedule = useCallback((ms) => {
        clearTimeout(timer.current);
        if (!live.current.active) return;
        timer.current = setTimeout(() => runRef.current(false), ms);
    }, []);

    const runRef = useRef(() => {});
    runRef.current = async (forceFull) => {
        if (!live.current.active) return;
        if (inFlight.current) {
            queued.current = true;
            return;
        }
        inFlight.current = true;
        clearTimeout(timer.current);
        const owner = live.current.userKey;
        const initial = stateRef.current.listStatus === 'idle';
        const full = forceFull || initial || !since.current || ticks.current % FULL_EVERY === 0;
        ticks.current += 1;
        const controller = new AbortController();
        listAbort.current = controller;
        patch((s) => ({ syncState: 'syncing', listStatus: s.listStatus === 'idle' ? 'loading' : s.listStatus }));
        const { data, error } = await fetchRecent({ since: full ? null : since.current, signal: controller.signal });
        inFlight.current = false;
        if (!live.current.active || live.current.userKey !== owner || error?.code === 'ABORTED') return;
        if (error?.code === '401') return authLost();
        if (error) {
            failures.current += 1;
            patch((s) => ({ syncState: error.code === 'NETWORK' ? 'offline' : 'error', listStatus: s.listStatus === 'loading' ? 'error' : s.listStatus }));
            schedule(BACKOFF_MS[Math.min(failures.current - 1, BACKOFF_MS.length - 1)]);
            return;
        }
        failures.current = 0;
        const rows = Array.isArray(data) ? data : [];
        const previous = stateRef.current.recent;
        const prevById = new Map(previous.map((r) => [r.id, r]));
        let recent;
        let changed;
        if (full) {
            recent = rows.slice().sort(byUpdated).slice(0, MAX_RECENT);
            changed = recent.filter((r) => !prevById.has(r.id) || prevById.get(r.id).updatedAt !== r.updatedAt || prevById.get(r.id).hasText !== r.hasText);
            since.current = maxUpdated(recent, null);
        } else {
            const merged = new Map(prevById);
            rows.forEach((r) => merged.set(r.id, r));
            recent = [...merged.values()].sort(byUpdated).slice(0, MAX_RECENT);
            changed = rows;
            since.current = maxUpdated(rows, since.current);
        }
        patch({ recent, listStatus: 'ready', syncState: 'ok', lastSyncedAt: Date.now() });
        applyChanges(changed);
        if (queued.current) {
            queued.current = false;
            runRef.current(true);
            return;
        }
        schedule(POLL_MS);
    };

    const refresh = useCallback(() => runRef.current(true), []);

    // Account change: nothing from the previous user survives.
    useEffect(() => {
        live.current.userKey = userKey || null;
        recordAbort.current?.abort();
        listAbort.current?.abort();
        recordSeq.current += 1;
        caseSeq.current += 1;
        formatCache.current.clear();
        since.current = null;
        ticks.current = 0;
        failures.current = 0;
        inFlight.current = false;
        queued.current = false;
        stateRef.current = EMPTY;
        setState(EMPTY);
    }, [userKey]);

    // Closed window: stop all traffic and drop record text; keep only which record was selected.
    useEffect(() => {
        live.current.active = !!active && !!userKey;
        if (!live.current.active) {
            clearTimeout(timer.current);
            listAbort.current?.abort();
            recordAbort.current?.abort();
            recordSeq.current += 1;
            caseSeq.current += 1;
            inFlight.current = false;
            queued.current = false;
            formatCache.current.clear();
            const keep = stateRef.current.selectedId;
            patch({ ...EMPTY, selectedId: keep });
            return undefined;
        }
        ticks.current = 0;
        since.current = null;
        runRef.current(true);
        // Follow wherever the vet went while the window was closed; otherwise restore the last selection.
        const last = getLastOpened();
        const keep = stateRef.current.selectedId;
        const fresh = last && last.seq !== followed.current;
        if (last) followed.current = last.seq;
        if (fresh && last.type === 'case') selectCase(last.id);
        else if (fresh) select(last.id);
        else if (keep) select(keep);
        const off = onWidgetRecordEvent(({ type, id }) => {
            if (type !== 'saved') followed.current = getLastOpened()?.seq ?? followed.current;
            if (type === 'opened') select(id);
            else if (type === 'case') selectCase(id);
            else if (id === stateRef.current.selectedId) loadRecord(id, { keepContent: !!stateRef.current.selected });
            runRef.current(true);
        });
        return () => {
            off();
            clearTimeout(timer.current);
        };
    }, [active, userKey, patch, loadRecord, select, selectCase]);

    useEffect(
        () => () => {
            live.current.active = false;
            clearTimeout(timer.current);
            listAbort.current?.abort();
            recordAbort.current?.abort();
        },
        []
    );

    return useMemo(() => ({ ...state, select, selectCase, refresh }), [state, select, selectCase, refresh]);
}
