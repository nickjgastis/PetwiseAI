import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FiAlertCircle, FiChevronDown, FiChevronLeft, FiChevronRight, FiRefreshCw, FiX } from 'react-icons/fi';
import { PiCornersOut, PiMinus } from 'react-icons/pi';
import { RECORD_TYPES, typeStyle } from '../../components/caseStyles';
import { useSmartPaste } from './SmartPasteContext';
import SmartPasteRecordSelector, { byCreated, caseKey, groupCases, patientLabel, recordWhen } from './SmartPasteRecordSelector';
import SmartPasteSection from './SmartPasteSection';
import { copyText } from './utils/clipboard';
import './styles/smartpaste.css';

const ago = (ts, now) => {
    if (!ts) return '';
    const s = Math.max(0, Math.round((now - ts) / 1000));
    if (s < 10) return 'just now';
    if (s < 60) return `${s}s ago`;
    const m = Math.round(s / 60);
    return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
};

const IconButton = ({ label, onClick, children, className = '' }) => (
    <button
        type="button"
        onClick={onClick}
        title={label}
        aria-label={label}
        className={`pw-sp-pressable shrink-0 w-8 h-8 rounded-[10px] flex items-center justify-center text-[15px] text-[#1a2b4a]/50 hover:text-[#13233f] hover:bg-[#13233f]/[0.05] border-none bg-transparent cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#2d5fb8]/30 ${className}`}
    >
        {children}
    </button>
);

const Brand = ({ small = false }) => (
    <span className="flex items-center gap-2 min-w-0">
        <span className="w-6 h-6 shrink-0 rounded-[8px] bg-white shadow-[0_1px_2px_rgba(19,35,63,0.12),0_0_0_1px_rgba(19,35,63,0.05)] flex items-center justify-center">
            <img src="/PW.png" alt="" className="w-4 h-4 object-contain" />
        </span>
        {!small && (
            <>
                <span className="font-display text-[14px] font-semibold tracking-[-0.02em] text-[#13233f] whitespace-nowrap">SmartPaste</span>
                <span className="pw-sp-hide-tiny shrink-0 text-[8.5px] font-bold px-1.5 py-[2px] rounded-full tracking-[0.08em]" style={{ background: 'rgba(92,204,240,0.16)', color: '#1e86b8' }}>
                    BETA
                </span>
            </>
        )}
    </span>
);

const Skeleton = ({ rows = 4 }) => (
    <div className="pw-sp-fill" aria-hidden>
        <div className="pw-sp-skel pw-sp-fit-full rounded-[14px]" />
        {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="pw-sp-skel rounded-[12px]" />
        ))}
    </div>
);

// Full record plus paste sections, all one row height sized to the space left; over five sections go two columns.
const Fill = ({ count, children }) => (
    <div className="pw-sp-fill pw-sp-scroll overflow-y-auto" data-cols={count > 5 ? 2 : 1}>
        {children}
    </div>
);

const TypeTabs = ({ tabs, selectedId, onChoose }) => (
    <div role="tablist" aria-label="Record type" className="shrink-0 flex items-center gap-0.5 p-[3px] h-[30px] rounded-[10px] bg-[#e9eef6]">
        {tabs.map(({ type, record }) => {
            const style = typeStyle(type);
            const active = record.id === selectedId;
            return (
                <button
                    key={type}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => !active && onChoose(record.id)}
                    className={`pw-sp-pressable flex-1 min-w-0 h-full rounded-[7px] flex items-center justify-center gap-1.5 text-[11.5px] font-semibold border-none cursor-pointer transition-colors duration-150 ${active ? 'bg-white text-[#13233f] shadow-[0_1px_3px_rgba(19,35,63,0.14)]' : 'bg-transparent text-[#1a2b4a]/55 hover:text-[#13233f]'}`}
                >
                    <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${style.dot} ${active ? '' : 'opacity-60'}`} />
                    <span className="truncate">{style.label}</span>
                </button>
            );
        })}
    </div>
);

const Message = ({ icon, title, children, action }) => (
    <div className="flex flex-col items-center justify-center text-center gap-1.5 py-6 px-4">
        {icon}
        <p className="m-0 text-[13px] font-semibold text-[#13233f]">{title}</p>
        {children && <p className="m-0 text-[11.5px] text-[#1a2b4a]/55 leading-snug">{children}</p>}
        {action}
    </div>
);

const Spinner = () => <span className="w-4 h-4 rounded-full border-2 border-[#2d5fb8] border-t-transparent animate-spin" />;

// Newest record of each type in the selected record's case (recent list plus the case's full record set);
// a record without a case only offers itself.
const useTypeTabs = (current, recent, caseRows, caseRowsFor) =>
    useMemo(() => {
        if (!current) return [];
        const all = current.caseId ? [...recent, ...(caseRowsFor === current.caseId ? caseRows : [])] : [];
        const pool = byCreated(all.filter((r) => r.caseId === current.caseId && r.hasText && !r.generating));
        const byType = new Map([[current.recordType, current]]);
        pool.forEach((r) => {
            if (!byType.has(r.recordType)) byType.set(r.recordType, r);
        });
        return RECORD_TYPES.filter((t) => byType.has(t)).map((t) => ({ type: t, record: byType.get(t) }));
    }, [current, recent, caseRows, caseRowsFor]);

function StatusBody({ status, onRetry, onPick }) {
    if (status === 'generating')
        return (
            <Message icon={<Spinner />} title="Still generating">
                It shows here as soon as it's ready.
            </Message>
        );
    if (status === 'empty') return <Message title="This record is empty">Nothing to copy yet.</Message>;
    if (status === 'deleted')
        return (
            <Message title="This record was deleted" action={<button type="button" onClick={onPick} className="mt-1 h-7 px-3 rounded-full border border-[#e3eaf5] bg-white text-[12px] font-semibold text-[#2d5fb8] cursor-pointer hover:bg-[#f6f9fe]">Pick another case</button>} />
        );
    if (status === 'error')
        return (
            <Message
                icon={<FiAlertCircle className="text-[18px] text-[#1a2b4a]/40" />}
                title="Couldn't load this record"
                action={
                    <button type="button" onClick={onRetry} className="mt-1 inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-[#e3eaf5] bg-white text-[12px] font-semibold text-[#2d5fb8] cursor-pointer hover:bg-[#f6f9fe]">
                        <FiRefreshCw className="text-[11px]" /> Retry
                    </button>
                }
            />
        );
    return null;
}

function FullSheet({ section, onClose, targetWindow, onAnnounce }) {
    const [copied, setCopied] = useState(false);
    return (
        <div className="pw-sp-pop absolute inset-0 z-30 flex flex-col bg-white">
            <div className="flex items-center gap-2 h-11 px-3 border-b border-[#eef2f8]">
                <span className="flex-1 min-w-0 truncate font-display text-[13.5px] font-semibold text-[#13233f]">{section.label}</span>
                <button
                    type="button"
                    onClick={async () => {
                        const ok = await copyText(section.text, targetWindow);
                        setCopied(ok);
                        onAnnounce(ok ? `${section.label} copied` : 'Copy failed');
                        setTimeout(() => setCopied(false), 1200);
                    }}
                    className={`pw-sp-pressable h-8 px-3.5 rounded-full text-[12px] font-semibold border-none cursor-pointer ${copied ? 'bg-emerald-50 text-emerald-700' : 'bg-[#2d5fb8] text-white hover:bg-[#2a58aa]'}`}
                >
                    {copied ? 'Copied' : 'Copy'}
                </button>
                <IconButton label="Close" onClick={onClose}>
                    <FiX />
                </IconButton>
            </div>
            <pre className="pw-sp-scroll flex-1 min-h-0 overflow-y-auto m-0 p-3.5 whitespace-pre-wrap break-words text-[12.5px] leading-[1.6] text-[#13233f]" style={{ fontFamily: 'var(--font-sans)' }}>
                {section.text}
            </pre>
        </div>
    );
}

export default function SmartPasteWidget() {
    const sp = useSmartPaste();
    const { records, mode, setMode, pipWindow } = sp;
    const { recent, listStatus, syncState, lastSyncedAt, selectedId, selected, selectedStatus, formatted, caseRows = [], caseRowsFor = null, followingCase = null } = records;
    const [selectorOpen, setSelectorOpen] = useState(!selectedId);
    const [sheet, setSheet] = useState(null);
    const [announce, setAnnounce] = useState('');
    const [devMsg, setDevMsg] = useState('');
    const [now, setNow] = useState(Date.now());

    // Following PetWise to a record (often after opening on the picker while a case loads) closes the picker.
    useEffect(() => {
        setSelectorOpen(!selectedId);
        setSheet(null);
    }, [selectedId]);
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 15000);
        return () => clearInterval(t);
    }, []);

    const current = (selected && selected.id === selectedId && selected) || recent.find((r) => r.id === selectedId) || null;
    const ready = selectedStatus === 'ready' && formatted && selected?.id === selectedId;
    const tabs = useTypeTabs(current, recent, caseRows, caseRowsFor);
    const navList = useMemo(() => groupCases(recent).filter((g) => g.ready), [recent]);
    const currentKey = current ? caseKey(current) : null;
    const index = navList.findIndex((g) => g.key === currentKey);
    const newer = index > 0 ? navList[index - 1] : null;
    const older = index >= 0 && index < navList.length - 1 ? navList[index + 1] : null;
    // Following a record or case that isn't loaded yet: show it loading, not the picker.
    const following = !current && ((!!selectedId && selectedStatus === 'loading') || !!followingCase);

    const choose = useCallback(
        (id) => {
            records.select(id);
            setSelectorOpen(false);
        },
        [records]
    );
    const chooseCase = useCallback(
        (g) => {
            if (!g?.ready) return;
            if (g.key === currentKey) setSelectorOpen(false);
            else choose(g.ready.id);
        },
        [choose, currentKey]
    );
    const onAnnounce = useCallback((msg) => setAnnounce(msg), []);
    const sectionProps = { targetWindow: pipWindow, onAnnounce };
    const sections = ready ? formatted.sections : [];
    const full = ready ? formatted.full : null;
    const name = current ? patientLabel(current) : 'Pick a case';
    const goMode = (m) => (e) => setMode(m, e);

    const syncLabel = syncState === 'syncing' ? 'Syncing' : syncState === 'offline' ? 'Offline \u00b7 retrying' : syncState === 'error' ? 'Sync issue \u00b7 retrying' : lastSyncedAt ? `Synced ${ago(lastSyncedAt, now)}` : 'Connecting';
    const syncDot = syncState === 'ok' && lastSyncedAt ? 'bg-emerald-500' : syncState === 'syncing' || !lastSyncedAt ? 'bg-amber-400' : 'bg-slate-400';

    const live = (
        <span className="sr-only" aria-live="polite">
            {announce}
        </span>
    );

    const body = () => {
        if (!current && !following) return null;
        if (selectedStatus === 'loading' || (!current && followingCase) || (selectedStatus === 'ready' && !ready)) return <Skeleton rows={!current || current.recordType === 'soap' ? 4 : 2} />;
        if (selectedStatus !== 'ready') return <StatusBody status={selectedStatus} onRetry={() => records.select(selectedId)} onPick={() => setSelectorOpen(true)} />;
        return null;
    };

    // Just out of the way: which patient it is on, and a way back.
    if (mode === 'minimized') {
        return (
            <div className="pw-sp pw-sp-min flex items-center gap-2 pl-2.5 pr-1.5 bg-white" data-mode="minimized">
                {live}
                <Brand small />
                <span className="flex-1 min-w-0 truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-[#13233f]">{current ? name : 'SmartPaste'}</span>
                <IconButton label="Expand" onClick={goMode('expanded')}>
                    <PiCornersOut />
                </IconButton>
            </div>
        );
    }

    // Nothing selected: the list is the content. Otherwise it drops down over the sections, below the patient card.
    const picker = !current && !following && <SmartPasteRecordSelector inline recent={recent} listStatus={listStatus} selectedKey={null} onSelect={chooseCase} closable={false} />;
    const selector = current && selectorOpen && (
        <div className="pw-sp-below-card absolute z-20 inset-x-3 bottom-3">
            <SmartPasteRecordSelector recent={recent} listStatus={listStatus} selectedKey={currentKey} onSelect={chooseCase} onClose={() => setSelectorOpen(false)} />
        </div>
    );

    return (
        <div className="pw-sp flex flex-col bg-[#f5f7fb]" data-mode="expanded">
            {live}
            <header className="flex items-center gap-1 h-11 pl-3 pr-1.5 shrink-0 bg-white/80 backdrop-blur border-b border-[#e9eef6]">
                <Brand />
                <span className="flex-1" />
                <IconButton label="Minimize" onClick={goMode('minimized')}>
                    <PiMinus />
                </IconButton>
            </header>

            <main className="relative flex-1 min-h-0 flex flex-col gap-2 p-3">
                {picker}
                {current && (
                    <div className="pw-sp-card shrink-0 flex items-center gap-1 pl-3 pr-1 rounded-[12px] bg-white shadow-[0_0_0_1px_rgba(19,35,63,0.05),0_8px_20px_-16px_rgba(19,35,63,0.35)]">
                        <button type="button" onClick={() => setSelectorOpen((o) => !o)} aria-expanded={selectorOpen} aria-label={`${name}. Change case`} className="flex-1 min-w-0 h-full bg-transparent border-none p-0 cursor-pointer text-left">
                            <span className="flex items-center gap-1 min-w-0">
                                <span className="truncate font-display text-[14px] font-semibold tracking-[-0.02em] text-[#13233f] leading-tight">{name}</span>
                                <FiChevronDown className={`shrink-0 text-[12px] text-[#1a2b4a]/40 transition-transform duration-150 ${selectorOpen ? 'rotate-180' : ''}`} />
                            </span>
                            <span className="pw-sp-hide-short flex items-center gap-1.5 min-w-0 text-[11px] leading-tight text-[#1a2b4a]/50">
                                <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${typeStyle(current.recordType).dot}`} />
                                <span className="truncate">
                                    {[typeStyle(current.recordType).label, recordWhen(current), current.fromMobile ? 'From phone' : null, current.caseTitle && current.caseTitle !== current.patientName ? current.caseTitle : null].filter(Boolean).join(' \u00b7 ')}
                                </span>
                            </span>
                        </button>
                        <IconButton label="Newer case" onClick={() => chooseCase(newer)} className={`!w-7 !h-7 !text-[13px] ${newer ? '' : 'opacity-30 pointer-events-none'}`}>
                            <FiChevronLeft />
                        </IconButton>
                        <IconButton label="Older case" onClick={() => chooseCase(older)} className={`!w-7 !h-7 !text-[13px] ${older ? '' : 'opacity-30 pointer-events-none'}`}>
                            <FiChevronRight />
                        </IconButton>
                    </div>
                )}

                {current && tabs.length > 1 && <TypeTabs tabs={tabs} selectedId={selectedId} onChoose={choose} />}

                <div className={`relative min-h-0 flex-col gap-2 -mx-0.5 px-0.5 pb-0.5 ${current || following ? 'flex flex-1' : 'hidden'}`}>
                    {body()}
                    {ready && (
                        <Fill count={sections.length}>
                            {full && <SmartPasteSection section={full} variant="full" onOpenFull={setSheet} {...sectionProps} />}
                            {sections.map((s) => (
                                <SmartPasteSection key={s.key} section={s} onOpenFull={setSheet} {...sectionProps} />
                            ))}
                        </Fill>
                    )}
                </div>

                {selector}
                {sheet && <FullSheet section={sheet} onClose={() => setSheet(null)} targetWindow={pipWindow} onAnnounce={onAnnounce} />}
            </main>

            <footer className="pw-sp-hide-short shrink-0 flex items-center gap-1.5 h-8 px-3.5 text-[11px] text-[#1a2b4a]/45">
                <span aria-hidden className={`w-1.5 h-1.5 rounded-full ${syncDot}`} />
                <span className="truncate">{syncLabel}</span>
                {sp.fallbackNotice && <span className="pw-sp-hide-narrow truncate text-[#1a2b4a]/40">{'\u00b7'} This window may not stay on top.</span>}
                <span className="flex-1" />
                {sp.dev && (
                    <span className="flex items-center gap-1.5 shrink-0">
                        {devMsg && <span className="text-[10.5px] text-[#1a2b4a]/45">{devMsg}</span>}
                        <button type="button" title="Development only: add synthetic test records" onClick={async () => { setDevMsg('Seeding'); const { data, error } = await sp.dev.seed(); setDevMsg(error ? 'Seed failed' : `+${data?.created ?? 0}`); records.refresh(); }} className="h-5 px-1.5 rounded-md border border-dashed border-[#cbd5e1] bg-transparent text-[10px] font-semibold text-[#1a2b4a]/50 cursor-pointer hover:text-[#13233f]">
                            Seed
                        </button>
                        <button type="button" title="Development only: remove the synthetic test records" onClick={async () => { setDevMsg('Clearing'); const { data, error } = await sp.dev.clear(); setDevMsg(error ? 'Clear failed' : `-${data?.deletedRecords ?? 0}`); records.refresh(); }} className="h-5 px-1.5 rounded-md border border-dashed border-[#cbd5e1] bg-transparent text-[10px] font-semibold text-[#1a2b4a]/50 cursor-pointer hover:text-[#13233f]">
                            Clear
                        </button>
                    </span>
                )}
                {current && (
                    <button type="button" onClick={() => sp.openRecordInPetWise(current.id)} className="shrink-0 bg-transparent border-none p-0 cursor-pointer text-[11px] font-semibold text-[#2d5fb8] hover:underline">
                        Open in PetWise
                    </button>
                )}
            </footer>
        </div>
    );
}
