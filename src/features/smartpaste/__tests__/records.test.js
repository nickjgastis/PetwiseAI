import { act, renderHook, waitFor } from '@testing-library/react';
import { useSmartPasteRecords } from '../hooks/useSmartPasteRecords';
import { emitCaseOpened, emitRecordOpened, emitRecordSaved, resetLastOpened } from '../utils/events';
import { fetchCase, fetchRecent, fetchRecord } from '../api';

jest.mock('../api', () => ({ fetchRecent: jest.fn(), fetchRecord: jest.fn(), fetchCase: jest.fn() }));

const row = (id, over = {}) => ({ id, caseId: `case-${id}`, recordType: 'soap', reportName: `Note ${id}`, patientName: 'Max', caseTitle: '', createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z', hasText: true, generating: false, fromMobile: false, ...over });
const full = (id, over = {}) => ({ ...row(id, over), reportText: `Subjective\nPatient ${id}.\n\nPlan\n- Recheck`, ...over });
const deferred = () => {
    let resolve;
    const promise = new Promise((r) => {
        resolve = r;
    });
    return { promise, resolve };
};

const setup = (props = {}) => renderHook((p) => useSmartPasteRecords(p), { initialProps: { active: true, userKey: 'auth0|a#0', onAuthError: jest.fn(), ...props } });

beforeEach(() => {
    jest.clearAllMocks();
    resetLastOpened();
    fetchRecent.mockResolvedValue({ data: [row('a'), row('b', { updatedAt: '2026-12-18T09:00:00Z' })], error: null });
    fetchRecord.mockImplementation((id) => Promise.resolve({ data: full(id), error: null }));
    fetchCase.mockImplementation((caseId) => Promise.resolve({ data: [], error: null }));
});

describe('useSmartPasteRecords', () => {
    it('makes no requests while the window is closed', async () => {
        setup({ active: false });
        await act(async () => {});
        expect(fetchRecent).not.toHaveBeenCalled();
        expect(fetchRecord).not.toHaveBeenCalled();
    });

    it('loads the list when opened and the record on select', async () => {
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        expect(result.current.recent.map((r) => r.id)).toEqual(['a', 'b']);
        act(() => result.current.select('a'));
        expect(result.current.selectedStatus).toBe('loading');
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        expect(result.current.formatted.sections[0].text).toContain('Patient a.');
    });

    it('drops a stale record response after switching patients', async () => {
        const slow = deferred();
        fetchRecord.mockImplementationOnce(() => slow.promise);
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => result.current.select('a'));
        act(() => result.current.select('b'));
        await waitFor(() => expect(result.current.selected?.id).toBe('b'));
        await act(async () => slow.resolve({ data: full('a'), error: null }));
        expect(result.current.selectedId).toBe('b');
        expect(result.current.selected.id).toBe('b');
        expect(result.current.formatted.sections[0].text).toContain('Patient b.');
    });

    it('never switches patient on its own when a newer record arrives', async () => {
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => result.current.select('a'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        fetchRecent.mockResolvedValue({ data: [row('c', { patientName: 'Max', updatedAt: '2026-12-18T11:00:00Z' }), row('a'), row('b', { updatedAt: '2026-12-18T09:00:00Z' })], error: null });
        await act(async () => result.current.refresh());
        await waitFor(() => expect(result.current.recent.some((r) => r.id === 'c')).toBe(true));
        expect(result.current.selectedId).toBe('a');
    });

    it('follows a record the vet opens in PetWise, but only offers one that was just saved', async () => {
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => emitRecordOpened('b'));
        expect(result.current.selectedId).toBe('b');
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        act(() => emitRecordSaved('zzz'));
        expect(result.current.selectedId).toBe('b');
    });

    it('starts on the record last opened in PetWise', async () => {
        emitRecordOpened('b');
        const { result } = setup();
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        expect(result.current.selectedId).toBe('b');
    });

    it('follows a case page to its newest record with text, and loads the case for the type tabs', async () => {
        fetchRecent.mockResolvedValue({ data: [row('s', { caseId: 'k1', createdAt: '2026-12-18T08:00:00Z' }), row('g', { caseId: 'k1', createdAt: '2026-12-18T11:00:00Z', hasText: false, generating: true }), row('x')], error: null });
        fetchRecord.mockImplementation((id) => Promise.resolve({ data: full(id, { caseId: 'k1' }), error: null }));
        fetchCase.mockResolvedValue({ data: [row('s', { caseId: 'k1' }), row('old', { caseId: 'k1', recordType: 'callback', createdAt: '2026-11-01T08:00:00Z' })], error: null });
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        await act(async () => emitCaseOpened('k1'));
        expect(result.current.selectedId).toBe('s');
        await waitFor(() => expect(result.current.caseRowsFor).toBe('k1'));
        expect(result.current.caseRows.map((r) => r.id)).toContain('old');
    });

    it('fetches an unknown case before following it', async () => {
        fetchCase.mockResolvedValue({ data: [row('far', { caseId: 'k9' })], error: null });
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        await act(async () => emitCaseOpened('k9'));
        await waitFor(() => expect(result.current.selectedId).toBe('far'));
    });

    it('stays on the shown record when its own case page opens', async () => {
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => result.current.select('b'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        await act(async () => emitCaseOpened('case-b'));
        expect(result.current.selectedId).toBe('b');
    });

    it('refreshes in place when the editor saves the record already shown', async () => {
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => emitRecordOpened('a'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        act(() => emitRecordOpened('a'));
        expect(result.current.selectedStatus).toBe('ready');
        expect(result.current.formatted).not.toBeNull();
    });

    it('on reopen, follows where the vet went while closed over the old selection', async () => {
        const { result, rerender } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => result.current.select('a'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        rerender({ active: false, userKey: 'auth0|a#0' });
        emitRecordOpened('b');
        rerender({ active: true, userKey: 'auth0|a#0' });
        await waitFor(() => expect(result.current.selectedId).toBe('b'));
        rerender({ active: false, userKey: 'auth0|a#0' });
        rerender({ active: true, userKey: 'auth0|a#0' });
        expect(result.current.selectedId).toBe('b');
    });

    it('shows deleted, generating and error states', async () => {
        const { result } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        fetchRecord.mockResolvedValueOnce({ data: null, error: null });
        act(() => result.current.select('a'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('deleted'));
        fetchRecord.mockResolvedValueOnce({ data: full('b', { reportText: '', hasText: false, generating: true }), error: null });
        act(() => result.current.select('b'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('generating'));
        fetchRecord.mockResolvedValueOnce({ data: null, error: { code: '500' } });
        act(() => result.current.select('a'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('error'));
        expect(result.current.formatted).toBeNull();
    });

    it('never runs two list requests at once', async () => {
        const first = deferred();
        fetchRecent.mockImplementationOnce(() => first.promise);
        const { result } = setup();
        await act(async () => {
            result.current.refresh();
            result.current.refresh();
        });
        expect(fetchRecent).toHaveBeenCalledTimes(1);
        await act(async () => first.resolve({ data: [row('a')], error: null }));
        await waitFor(() => expect(fetchRecent).toHaveBeenCalledTimes(2));
    });

    it('marks offline and backs off on network errors', async () => {
        jest.useFakeTimers();
        try {
            fetchRecent.mockResolvedValue({ data: null, error: { code: 'NETWORK' } });
            const { result } = setup();
            await act(async () => {});
            expect(result.current.syncState).toBe('offline');
            expect(fetchRecent).toHaveBeenCalledTimes(1);
            await act(async () => jest.advanceTimersByTime(15000));
            expect(fetchRecent).toHaveBeenCalledTimes(2);
            await act(async () => jest.advanceTimersByTime(15000));
            expect(fetchRecent).toHaveBeenCalledTimes(2);
            await act(async () => jest.advanceTimersByTime(15000));
            expect(fetchRecent).toHaveBeenCalledTimes(3);
        } finally {
            jest.useRealTimers();
        }
    });

    it('stops and reports when the session is gone', async () => {
        fetchRecent.mockResolvedValue({ data: null, error: { code: '401' } });
        const onAuthError = jest.fn();
        setup({ onAuthError });
        await waitFor(() => expect(onAuthError).toHaveBeenCalledTimes(1));
    });

    it('clears record text when closed and everything on account change', async () => {
        const { result, rerender } = setup();
        await waitFor(() => expect(result.current.listStatus).toBe('ready'));
        act(() => result.current.select('a'));
        await waitFor(() => expect(result.current.selectedStatus).toBe('ready'));
        rerender({ active: false, userKey: 'auth0|a#0' });
        expect(result.current.selected).toBeNull();
        expect(result.current.formatted).toBeNull();
        expect(result.current.recent).toEqual([]);
        expect(result.current.selectedId).toBe('a');
        rerender({ active: false, userKey: 'auth0|b#0' });
        expect(result.current.selectedId).toBeNull();
    });
});
