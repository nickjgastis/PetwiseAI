import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SmartPasteContext } from '../SmartPasteContext';
import SmartPasteWidget from '../SmartPasteWidget';
import { formatRecord } from '../utils/recordFormatter';

const TEXT = 'Subjective\nVomiting x 3 days.\n\nObjective\nT: 39.1\n\nAssessment\nGastroenteritis.\n\nPlan\n- Recheck';
const rec = (id, over = {}) => ({ id, caseId: `c-${id}`, recordType: 'soap', patientName: 'Max', caseTitle: '', createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-18T10:00:00Z', hasText: true, generating: false, reportText: TEXT, ...over });

const ctx = (over = {}, records = {}) => {
    const selected = rec('a');
    return {
        mode: 'expanded',
        setMode: jest.fn(),
        pipWindow: window,
        fallbackNotice: false,
        returnToPetWise: jest.fn(),
        openRecordInPetWise: jest.fn(),
        dev: null,
        ...over,
        records: {
            recent: [selected, rec('b', { patientName: 'Max', caseTitle: 'Feline, Priya Shah' }), rec('g', { patientName: 'Oscar', hasText: false, generating: true })],
            listStatus: 'ready',
            syncState: 'ok',
            lastSyncedAt: Date.now(),
            selectedId: 'a',
            selected,
            selectedStatus: 'ready',
            formatted: formatRecord(selected),
            select: jest.fn(),
            refresh: jest.fn(),
            ...records,
        },
    };
};

const mount = (value) =>
    render(
        <SmartPasteContext.Provider value={value}>
            <SmartPasteWidget />
        </SmartPasteContext.Provider>
    );

describe('SmartPasteWidget', () => {
    it('shows each SOAP section and the full record', () => {
        mount(ctx());
        ['Subjective', 'Objective', 'Assessment', 'Plan', 'Full SOAP'].forEach((label) => expect(screen.getByRole('button', { name: new RegExp(`Copy ${label}`) })).toBeInTheDocument());
        expect(screen.getByText(/Synced/)).toBeInTheDocument();
    });

    it('never shows stale text while a record loads', () => {
        mount(ctx({}, { selected: null, formatted: null, selectedStatus: 'loading' }));
        expect(screen.queryByRole('button', { name: /Copy Subjective/ })).toBeNull();
    });

    it.each([
        ['generating', 'Still generating'],
        ['deleted', 'This record was deleted'],
        ['error', "Couldn't load this record"],
        ['empty', 'This record is empty'],
    ])('shows the %s state', (status, text) => {
        mount(ctx({}, { selected: null, formatted: null, selectedStatus: status }));
        expect(screen.getByText(text)).toBeInTheDocument();
    });

    it('lists cases with enough detail to tell two patients named Max apart, and blocks generating ones', () => {
        const value = ctx();
        mount(value);
        fireEvent.click(screen.getByRole('button', { name: /Change case/ }));
        const options = screen.getAllByRole('option');
        expect(options).toHaveLength(3);
        expect(options[1]).toHaveTextContent('Feline, Priya Shah');
        fireEvent.click(options[2]);
        expect(value.records.select).not.toHaveBeenCalled();
        fireEvent.click(options[1]);
        expect(value.records.select).toHaveBeenCalledWith('b');
    });

    it('lists one row per case and opens it on its first record type with text', () => {
        const recent = [
            rec('s', { caseId: 'k', createdAt: '2026-12-18T08:00:00Z' }),
            rec('cb', { caseId: 'k', recordType: 'callback', createdAt: '2026-12-18T09:00:00Z' }),
            rec('gen', { caseId: 'k', createdAt: '2026-12-18T11:00:00Z', hasText: false, generating: true }),
            rec('o', { patientName: 'Oscar' }),
        ];
        const value = ctx({}, { recent, selectedId: null, selected: null, formatted: null, selectedStatus: 'idle' });
        mount(value);
        const options = screen.getAllByRole('option');
        expect(options).toHaveLength(2);
        fireEvent.click(options[0]);
        expect(value.records.select).toHaveBeenCalledWith('s');
    });

    it('keeps the current record when its own case is picked again', () => {
        const soap = rec('s', { caseId: 'k', createdAt: '2026-12-18T08:00:00Z' });
        const selected = rec('d', { caseId: 'k', recordType: 'dental', createdAt: '2026-12-18T09:00:00Z' });
        const value = ctx({}, { selected, selectedId: 'd', recent: [soap, selected], formatted: formatRecord(selected) });
        mount(value);
        fireEvent.click(screen.getByRole('button', { name: /Change case/ }));
        fireEvent.click(screen.getAllByRole('option')[0]);
        expect(value.records.select).not.toHaveBeenCalled();
        expect(screen.queryByRole('option')).toBeNull();
    });

    it('toggles between the record types of a case, including ones only known from the case fetch', () => {
        const selected = rec('a', { caseId: 'k' });
        const value = ctx({}, { selected, recent: [selected], formatted: formatRecord(selected), caseRowsFor: 'k', caseRows: [rec('sum', { caseId: 'k', recordType: 'summary', createdAt: '2026-10-01T10:00:00Z' })] });
        mount(value);
        const tabs = screen.getAllByRole('tab');
        expect(tabs.map((t) => t.textContent)).toEqual(['SOAP', 'Summary']);
        fireEvent.click(tabs[1]);
        expect(value.records.select).toHaveBeenCalledWith('sum');
    });

    it('fits many sections in two columns', () => {
        const text = ['History', 'Exam', 'Bloods', 'Imaging', 'Diagnosis', 'Treatment', 'Discharge'].map((h) => `${h}:\n${h} text.`).join('\n\n');
        const selected = rec('a', { recordType: 'summary', reportText: text });
        const { container } = mount(ctx({}, { selected, recent: [selected], formatted: formatRecord(selected) }));
        const fill = container.querySelector('.pw-sp-fill');
        expect(fill.children.length).toBeGreaterThan(5);
        expect(fill.getAttribute('data-cols')).toBe('2');
    });

    it('shows a followed record loading instead of the picker', () => {
        mount(ctx({}, { recent: [], selectedId: 'far', selected: null, formatted: null, selectedStatus: 'loading' }));
        expect(screen.queryByRole('textbox', { name: 'Search cases' })).toBeNull();
    });

    it('shows a followed case loading instead of the picker', () => {
        mount(ctx({}, { recent: [], selectedId: null, selected: null, formatted: null, selectedStatus: 'idle', followingCase: 'k' }));
        expect(screen.queryByRole('textbox', { name: 'Search cases' })).toBeNull();
    });

    it('closes the picker it opened on once PetWise hands it a record', () => {
        const value = ctx({}, { selectedId: null, selected: null, formatted: null, selectedStatus: 'idle' });
        const { rerender } = mount(value);
        expect(screen.getByRole('textbox', { name: 'Search cases' })).toBeInTheDocument();
        rerender(
            <SmartPasteContext.Provider value={ctx()}>
                <SmartPasteWidget />
            </SmartPasteContext.Provider>
        );
        expect(screen.queryByRole('textbox', { name: 'Search cases' })).toBeNull();
        expect(screen.getByRole('button', { name: /Copy Subjective/ })).toBeInTheDocument();
    });

    it('opens the selector when nothing is selected', () => {
        mount(ctx({}, { selectedId: null, selected: null, formatted: null, selectedStatus: 'idle' }));
        expect(screen.getByRole('textbox', { name: 'Search cases' })).toBeInTheDocument();
    });

    it('the header only minimizes, and the minimized bar only expands', () => {
        const value = ctx();
        const { unmount } = mount(value);
        expect(screen.queryByRole('button', { name: 'Compact' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Return to PetWise' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
        expect(value.setMode).toHaveBeenCalledWith('minimized', expect.anything());
        unmount();
        const min = ctx({ mode: 'minimized' });
        mount(min);
        expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Expand']);
        expect(screen.getByText('Max')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
        expect(min.setMode).toHaveBeenCalledWith('expanded', expect.anything());
    });

    it('puts the full record first, above the sections', () => {
        mount(ctx());
        const copies = screen.getAllByRole('button', { name: /^Copy / }).map((b) => b.getAttribute('aria-label'));
        expect(copies[0]).toMatch(/^Copy Full SOAP/);
        expect(copies.slice(1).map((c) => c.split('.')[0])).toEqual(['Copy Subjective', 'Copy Objective', 'Copy Assessment', 'Copy Plan']);
    });

    it('warns that a popup may not stay on top', () => {
        mount(ctx({ fallbackNotice: true }));
        expect(screen.getByText(/may not stay on top/)).toBeInTheDocument();
    });
});
