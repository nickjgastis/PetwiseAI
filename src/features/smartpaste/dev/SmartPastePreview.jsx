import React, { useMemo, useState } from 'react';
import { SmartPasteContext } from '../SmartPasteContext';
import SmartPasteWidget from '../SmartPasteWidget';
import { formatRecord } from '../utils/recordFormatter';

// Development-only visual harness (/dev/smartpaste). Synthetic data, no login, no network.
const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();

const SOAP = `Subjective
Max is a 7-year-old male neutered Labrador Retriever presented for vomiting x 3 days.
- Vomiting 2-3 times daily, food and bile
- Appetite reduced to about 50% of normal

Objective
Weight: 34.2 kg, T: 39.1 °C, HR: 96 bpm
**Diagnostics**
- Lipase 1,240 U/L (ref 100-750)

Assessment
Acute vomiting, most consistent with dietary indiscretion.

Plan
- Maropitant 2 mg/kg PO q24h x 4 days
- Recheck in 48 h`;

const SOAP_NO_O = `Subjective
Bella presented for annual vaccines.

Assessment
Healthy adult dog.

Plan
- DA2PP and rabies administered`;

const SUMMARY = `Visit Summary
Max came in today because he has been vomiting for three days.

At Home
Feed small, low fat meals 4 times a day.`;

const DENTAL = `Dental Procedure Summary
Luna presented for a COHAT under general anesthesia.

Tooth Findings
108: Complicated crown fracture, extracted

Home Care
Soft food for 10 days.`;

const RECORDS = [
    { id: 'a', caseId: 'c1', recordType: 'soap', patientName: 'Max', caseTitle: 'SmartPaste test', createdAt: minutesAgo(12), updatedAt: minutesAgo(12), hasText: true, reportText: SOAP },
    { id: 'b', caseId: 'c1', recordType: 'summary', patientName: 'Max', caseTitle: 'SmartPaste test', createdAt: minutesAgo(10), updatedAt: minutesAgo(10), hasText: true, reportText: SUMMARY },
    { id: 'c', caseId: 'c2', recordType: 'soap', patientName: 'Max', caseTitle: 'Feline, Priya Shah', createdAt: minutesAgo(40), updatedAt: minutesAgo(40), hasText: true, fromMobile: true, reportText: SOAP },
    { id: 'd', caseId: 'c3', recordType: 'dental', patientName: 'Luna', caseTitle: '', createdAt: minutesAgo(90), updatedAt: minutesAgo(90), hasText: true, reportText: DENTAL },
    { id: 'e', caseId: 'c4', recordType: 'soap', patientName: 'Bella', caseTitle: '', createdAt: minutesAgo(200), updatedAt: minutesAgo(200), hasText: true, reportText: SOAP_NO_O },
    { id: 'f', caseId: 'c5', recordType: 'soap', patientName: 'Oscar', caseTitle: '', createdAt: minutesAgo(1), updatedAt: minutesAgo(1), hasText: false, generating: true, reportText: '' },
];

const FRAMES = [
    { label: 'Expanded 340 x 460', mode: 'expanded', w: 340, h: 460 },
    { label: 'Expanded narrow 260 x 420', mode: 'expanded', w: 260, h: 420 },
    { label: 'Expanded short 340 x 320', mode: 'expanded', w: 340, h: 320 },
    { label: 'Minimized 280 x 56', mode: 'minimized', w: 280, h: 56 },
    { label: 'Minimized 240 x 52', mode: 'minimized', w: 240, h: 52 },
];

const STATES = ['ready', 'loading', 'generating', 'empty', 'deleted', 'error', 'none'];

function Frame({ frame, base }) {
    const [mode, setMode] = useState(frame.mode);
    const value = useMemo(() => ({ ...base, mode, setMode }), [base, mode]);
    return (
        <figure className="m-0">
            <figcaption className="mb-1.5 text-[11px] font-semibold text-[#1a2b4a]/55">{frame.label}</figcaption>
            <div className="rounded-[10px] overflow-hidden bg-white shadow-[0_20px_50px_-20px_rgba(19,35,63,0.45)] ring-1 ring-black/10" style={{ width: frame.w, height: frame.h }}>
                <SmartPasteContext.Provider value={value}>
                    <SmartPasteWidget />
                </SmartPasteContext.Provider>
            </div>
        </figure>
    );
}

export default function SmartPastePreview() {
    const [state, setState] = useState('ready');
    const [selectedId, setSelectedId] = useState('a');
    const [fallback, setFallback] = useState(false);

    const base = useMemo(() => {
        const id = state === 'none' ? null : selectedId;
        const rec = RECORDS.find((r) => r.id === id) || null;
        const status = state === 'none' ? 'idle' : state === 'ready' ? (rec?.generating ? 'generating' : 'ready') : state;
        const selected = rec && ['ready', 'generating', 'empty'].includes(status) ? { ...rec, reportText: status === 'empty' ? '' : rec.reportText } : null;
        return {
            available: true,
            support: fallback ? 'popup' : 'pip',
            isOpen: true,
            autoLaunch: true,
            prefsStatus: 'loaded',
            open: () => {},
            close: () => {},
            returnToPetWise: () => {},
            openRecordInPetWise: () => {},
            pipWindow: window,
            fallbackNotice: fallback,
            dev: null,
            records: {
                recent: RECORDS,
                listStatus: 'ready',
                syncState: 'ok',
                lastSyncedAt: Date.now() - 4000,
                selectedId: id,
                selected,
                selectedStatus: status,
                formatted: status === 'ready' && selected ? formatRecord(selected) : null,
                select: (next) => {
                    setSelectedId(next);
                    setState('ready');
                },
                refresh: () => {},
            },
        };
    }, [state, selectedId, fallback]);

    return (
        <div className="min-h-screen bg-gradient-to-br from-[#dfe7f3] to-[#eef2f8] p-6" style={{ fontFamily: 'var(--font-sans)' }}>
            <div className="flex flex-wrap items-center gap-2 mb-5 text-[12px]">
                <strong className="text-[#13233f] mr-2">SmartPaste preview</strong>
                {STATES.map((s) => (
                    <button key={s} type="button" onClick={() => setState(s)} className={`h-7 px-3 rounded-full border cursor-pointer ${state === s ? 'bg-[#2d5fb8] text-white border-[#2d5fb8]' : 'bg-white text-[#13233f] border-[#d3def0]'}`}>
                        {s}
                    </button>
                ))}
                <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className="h-7 px-2 rounded-full border border-[#d3def0] !text-[12px]">
                    {RECORDS.map((r) => (
                        <option key={r.id} value={r.id}>
                            {r.patientName} {r.recordType}
                        </option>
                    ))}
                </select>
                <label className="flex items-center gap-1">
                    <input type="checkbox" checked={fallback} onChange={(e) => setFallback(e.target.checked)} /> popup fallback
                </label>
            </div>
            <div className="flex flex-wrap items-start gap-6">
                {FRAMES.map((f) => (
                    <Frame key={f.label} frame={f} base={base} />
                ))}
            </div>
            <textarea placeholder="Drop target: drag a section here" className="mt-6 w-[420px] h-32 p-3 rounded-[10px] border border-[#d3def0] !text-[13px]" />
        </div>
    );
}
