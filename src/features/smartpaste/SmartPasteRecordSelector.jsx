import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FiCheck, FiSearch, FiX } from 'react-icons/fi';
import { typeStyle } from '../../components/caseStyles';
import { formatRecordWhen } from '../../utils/cases';

export const patientLabel = (r) => r?.patientName || 'Unnamed patient';

export const recordWhen = (r) => {
    const t = Date.parse(r?.createdAt || r?.updatedAt || '');
    return Number.isNaN(t) ? '' : formatRecordWhen(new Date(t));
};

const created = (r) => Date.parse(r.createdAt || r.updatedAt || '') || 0;
export const byCreated = (rows) => rows.slice().sort((a, b) => created(b) - created(a));

export const caseKey = (r) => (r?.caseId ? r.caseId : `r:${r?.id}`);

const TYPE_ORDER = ['soap', 'summary', 'callback', 'dental'];

// One entry per case (records without a case stand alone), newest case first.
export function groupCases(recent) {
    const groups = new Map();
    byCreated(recent).forEach((r) => {
        const key = caseKey(r);
        if (!groups.has(key)) groups.set(key, { key, caseId: r.caseId || null, lead: r, records: [] });
        groups.get(key).records.push(r);
    });
    return [...groups.values()].map((g) => {
        const types = [...new Set(g.records.map((r) => r.recordType || 'soap'))].sort((a, b) => TYPE_ORDER.indexOf(a) - TYPE_ORDER.indexOf(b));
        // Opening a case lands on its first type (SOAP before Dental), newest of that type.
        const readyRows = g.records.filter((r) => r.hasText && !r.generating);
        const ready = types.map((t) => readyRows.find((r) => (r.recordType || 'soap') === t)).find(Boolean) || readyRows[0] || null;
        return {
            ...g,
            patientName: g.records.find((r) => r.patientName)?.patientName || '',
            caseTitle: g.records.find((r) => r.caseTitle)?.caseTitle || '',
            types,
            ready,
            generating: g.records.some((r) => r.generating),
            fromMobile: g.lead.fromMobile,
        };
    });
}

const matches = (g, q) => {
    if (!q) return true;
    const hay = `${g.patientName} ${g.caseTitle} ${g.records.map((r) => r.reportName).join(' ')} ${g.types.map((t) => typeStyle(t).label).join(' ')}`.toLowerCase();
    return q
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .every((w) => hay.includes(w));
};

// Inline (no portal): the widget's document is not the app's, so nothing may render into the main body.
export default function SmartPasteRecordSelector({ recent, listStatus, selectedKey, onSelect, onClose, closable = true, inline = false }) {
    const [query, setQuery] = useState('');
    const [cursor, setCursor] = useState(0);
    const inputRef = useRef(null);
    const listRef = useRef(null);
    const all = useMemo(() => groupCases(recent), [recent]);
    const rows = useMemo(() => all.filter((g) => matches(g, query)), [all, query]);
    const dupes = useMemo(() => {
        const counts = new Map();
        all.forEach((g) => counts.set(patientLabel(g).toLowerCase(), (counts.get(patientLabel(g).toLowerCase()) || 0) + 1));
        return counts;
    }, [all]);

    useEffect(() => {
        inputRef.current?.focus();
    }, []);
    useEffect(() => setCursor(0), [query]);
    useEffect(() => {
        listRef.current?.querySelector(`[data-index="${cursor}"]`)?.scrollIntoView?.({ block: 'nearest' });
    }, [cursor]);

    const choose = (g) => {
        if (!g || !g.ready) return;
        onSelect(g);
    };

    const onKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setCursor((c) => Math.min(c + 1, rows.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setCursor((c) => Math.max(c - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(rows[cursor]);
        } else if (e.key === 'Escape' && closable) {
            e.preventDefault();
            onClose?.();
        }
    };

    return (
        <div className={`flex flex-col min-h-0 rounded-[14px] border border-[#e3eaf5] bg-white overflow-hidden ${inline ? 'flex-1' : 'pw-sp-pop h-full shadow-[0_18px_40px_-18px_rgba(19,35,63,0.35)]'}`} onKeyDown={onKeyDown}>
            <div className="flex items-center gap-1.5 p-2 border-b border-[#eef2f8]">
                <label className="relative flex-1 min-w-0">
                    <FiSearch aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-[#1a2b4a]/40" />
                    <input
                        ref={inputRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search cases"
                        aria-label="Search cases"
                        className="w-full h-8 pl-8 pr-3 rounded-full bg-[#f6f9fe] border border-[#e3eaf5] outline-none focus:border-[#2d5fb8]/40 focus:bg-white !text-[13px] text-[#13233f] placeholder:text-[#1a2b4a]/35"
                    />
                </label>
                {closable && (
                    <button type="button" onClick={onClose} aria-label="Close case list" className="w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-[13px] text-[#1a2b4a]/50 hover:bg-[#2d5fb8]/[0.06] hover:text-[#13233f] border-none bg-transparent cursor-pointer">
                        <FiX />
                    </button>
                )}
            </div>
            <div ref={listRef} role="listbox" aria-label="Recent cases" className="pw-sp-scroll flex-1 min-h-0 overflow-y-auto p-1">
                {listStatus !== 'ready' && !recent.length ? (
                    listStatus === 'error' ? (
                        <p className="m-0 px-3 py-6 text-center text-[12px] text-[#1a2b4a]/55">Couldn't load cases. Retrying.</p>
                    ) : (
                        [0, 1, 2, 3].map((i) => (
                            <div key={i} className="flex items-center gap-2.5 h-11 px-2.5">
                                <span className="flex-1">
                                    <span className="pw-sp-skel block h-2.5 w-24 rounded-full" />
                                    <span className="pw-sp-skel block h-2 w-32 rounded-full mt-1.5" />
                                </span>
                            </div>
                        ))
                    )
                ) : !rows.length ? (
                    <p className="m-0 px-3 py-6 text-center text-[12px] text-[#1a2b4a]/55">{query ? 'No matching cases' : 'No cases yet'}</p>
                ) : (
                    rows.map((g, i) => {
                        const active = g.key === selectedKey;
                        const disabled = !g.ready;
                        const dup = (dupes.get(patientLabel(g).toLowerCase()) || 0) > 1;
                        return (
                            <button
                                key={g.key}
                                type="button"
                                role="option"
                                aria-selected={active}
                                aria-disabled={disabled || undefined}
                                data-index={i}
                                onMouseEnter={() => setCursor(i)}
                                onClick={() => choose(g)}
                                className={`w-full flex items-center gap-2.5 min-h-[44px] px-2.5 py-1.5 rounded-[10px] text-left border-none cursor-pointer transition-colors ${active ? 'bg-[#2d5fb8]/[0.08]' : i === cursor ? 'bg-[#f3f6fc]' : 'bg-transparent'} ${disabled ? 'cursor-default' : ''}`}
                            >
                                <span className="flex-1 min-w-0">
                                    <span className={`block truncate text-[13px] font-semibold ${disabled ? 'text-[#13233f]/55' : 'text-[#13233f]'}`}>{patientLabel(g)}</span>
                                    <span className="block truncate text-[11px] text-[#1a2b4a]/50">
                                        {[recordWhen(g.lead), dup && g.caseTitle && g.caseTitle !== g.patientName ? g.caseTitle : null, g.fromMobile ? 'From phone' : null].filter(Boolean).join(' \u00b7 ')}
                                    </span>
                                </span>
                                {g.generating && !g.ready ? (
                                    <span className="shrink-0 inline-flex items-center gap-1 h-5 px-2 rounded-full bg-[#eef4fc] text-[10.5px] font-semibold text-[#2d5fb8]">
                                        <span className="w-2 h-2 rounded-full border-[1.5px] border-[#2d5fb8] border-t-transparent animate-spin" />
                                        Generating
                                    </span>
                                ) : !g.ready ? (
                                    <span className="shrink-0 text-[10.5px] text-[#1a2b4a]/40">Empty</span>
                                ) : (
                                    <span className="shrink-0 flex items-center gap-1" aria-label={g.types.map((t) => typeStyle(t).label).join(', ')}>
                                        {g.types.map((t) => (
                                            <span key={t} title={typeStyle(t).label} className={`w-[7px] h-[7px] rounded-full ${typeStyle(t).dot}`} />
                                        ))}
                                        {g.generating && <span className="w-2 h-2 rounded-full border-[1.5px] border-[#2d5fb8] border-t-transparent animate-spin" />}
                                        {active && <FiCheck aria-hidden className="ml-0.5 text-[13px] text-[#2d5fb8]" strokeWidth={3} />}
                                    </span>
                                )}
                            </button>
                        );
                    })
                )}
            </div>
        </div>
    );
}
