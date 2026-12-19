import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { FiCheck, FiPrinter, FiRotateCcw, FiSave, FiX } from 'react-icons/fi';
import { PiPictureInPicture } from 'react-icons/pi';
import { SHORTCUT_LABEL } from '../utils/prefs';

const EASE = [0.2, 0.7, 0.2, 1];
const KEYS = SHORTCUT_LABEL.split('+').map((k) => (k === 'Option' ? '\u2325' : k));

const SECTIONS = [
    { key: 'S', label: 'Subjective', text: 'Vomiting x 2 days, still eating. No diarrhea.' },
    { key: 'O', label: 'Objective', text: 'T 39.1 C, HR 110. Mild cranial abdominal pain.' },
    { key: 'A', label: 'Assessment', text: 'Acute gastroenteritis, likely dietary.' },
    { key: 'P', label: 'Plan', text: 'Maropitant 1 mg/kg SC, bland diet, recheck Fri.' },
];
const BY_KEY = Object.fromEntries(SECTIONS.map((s) => [s.key, s]));

export const DEMO_STEPS = [
    { title: 'Open it on the record', text: `In the editor or on a case, click SmartPaste or press ${SHORTCUT_LABEL}.` },
    { title: 'It opens on that record', text: 'Every section is ready to paste. No searching.' },
    { title: 'Switch to your PIMS', text: 'A tab or a desktop app. SmartPaste floats on top.' },
    { title: 'Drag or click to paste', text: 'Drag a section into a field, or click it to copy and paste.' },
    { title: 'Back to PetWise, it closes', text: 'Switch back to the PetWise tab and it gets out of your way.' },
];

// One loop. at: what the cursor heads to, move: seconds to get there, drag: section carried under the cursor.
const FRAMES = (() => {
    const f = [];
    const base = { tab: 'petwise', widget: false, fill: [] };
    const add = (d, patch) => {
        const prev = f[f.length - 1] || base;
        f.push({ ...prev, press: false, drag: null, move: 0.7, ...patch, d });
    };
    add(900, { cap: 0, at: 'rest' });
    add(850, { cap: 0, at: 'button' });
    add(220, { cap: 0, press: true });
    add(1000, { cap: 1, widget: true });
    add(750, { cap: 2, at: 'tabPims' });
    add(200, { cap: 2, press: true, tab: 'pims' });
    add(450, { cap: 2 });
    SECTIONS.forEach(({ key }) => {
        add(480, { cap: 3, at: `tile${key}`, move: 0.42 });
        add(110, { cap: 3, press: true, drag: key });
        add(560, { cap: 3, at: `field${key}`, move: 0.5, drag: key });
        add(160, { cap: 3, fill: [...f[f.length - 1].fill, key] });
    });
    add(900, { cap: 3 });
    add(750, { cap: 4, at: 'tabPetwise' });
    add(200, { cap: 4, press: true, tab: 'petwise', widget: false });
    add(1700, { cap: 4 });
    return f;
})();
const MANUAL = { cap: 3, tab: 'pims', widget: true, fill: [] };

const Cursor = ({ down }) => (
    <motion.svg width="18" height="22" viewBox="0 0 18 22" aria-hidden animate={{ scale: down ? 0.85 : 1 }} transition={{ duration: 0.1 }} style={{ originX: 0, originY: 0 }}>
        <path d="M1 1l15 11.5-6.6.9 3.8 7.4-2.7 1.3-3.8-7.5L1 19z" fill="#13233f" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
    </motion.svg>
);

const Tab = ({ active, label, dot, refFn }) => (
    <span
        ref={refFn}
        className={`relative flex items-center gap-1.5 h-[26px] px-2.5 min-w-0 w-[34%] rounded-t-[8px] text-[9.5px] font-semibold transition-colors duration-150 ${active ? 'bg-white text-[#13233f]' : 'bg-transparent text-[#1a2b4a]/55'}`}
    >
        <span className="w-2.5 h-2.5 rounded-[3px] shrink-0" style={{ background: dot }} />
        <span className="truncate">{label}</span>
        <FiX className="ml-auto shrink-0 text-[8px] opacity-50" />
    </span>
);

const PetWisePage = ({ refFn, press }) => (
    <div className="h-full flex">
        <div className="w-[13%] shrink-0 border-r border-[#eef2f7] bg-[#f6f9fd] pt-3 px-1.5 space-y-1.5">
            <div className="h-2.5 rounded bg-[#2d5fb8]/70 w-[70%] mb-3" />
            {[80, 60, 72, 55, 66].map((w, n) => (
                <div key={n} className={`h-1.5 rounded ${n === 0 ? 'bg-[#2d5fb8]/30' : 'bg-[#1a2b4a]/10'}`} style={{ width: `${w}%` }} />
            ))}
        </div>
        <div className="flex-1 min-w-0 p-3">
            <div className="flex items-center gap-2">
                <div className="min-w-0">
                    <p className="m-0 text-[12.5px] font-bold text-[#13233f] leading-tight">Bella</p>
                    <p className="m-0 text-[8.5px] text-[#1a2b4a]/50">Canine · 6y · 28 kg</p>
                </div>
                <div className="ml-auto flex items-center gap-1">
                    <span className="inline-flex items-center gap-1 h-5 px-2 rounded-full border border-[#e3e9f2] text-[8.5px] font-semibold text-[#13233f]">
                        <FiSave className="text-[8px]" /> Save
                    </span>
                    <span className="inline-flex items-center gap-1 h-5 px-2 rounded-full border border-[#e3e9f2] text-[8.5px] font-semibold text-[#13233f]">
                        <FiPrinter className="text-[8px]" /> Print
                    </span>
                    <motion.span
                        ref={refFn}
                        animate={{ scale: press ? 0.9 : 1 }}
                        transition={{ duration: 0.12 }}
                        className="inline-flex items-center gap-1 h-5 px-2 rounded-full bg-[#2d5fb8] text-white text-[8.5px] font-semibold shadow-[0_6px_14px_-8px_rgba(45,95,184,0.9)]"
                    >
                        <PiPictureInPicture className="text-[9px]" /> SmartPaste
                    </motion.span>
                </div>
            </div>
            <div className="mt-2.5 rounded-[10px] border border-[#eef2f7] p-2.5 space-y-2">
                <span className="inline-flex px-1.5 py-px rounded-full bg-[#e9f1fc] text-[#2d5fb8] text-[8px] font-bold">SOAP</span>
                {SECTIONS.map((s) => (
                    <div key={s.key}>
                        <p className="m-0 text-[8.5px] font-bold uppercase tracking-[0.08em] text-[#2d5fb8]/80">{s.label}</p>
                        <p className="m-0 mt-0.5 text-[9.5px] text-[#13233f]/80 leading-snug">{s.text}</p>
                    </div>
                ))}
            </div>
        </div>
    </div>
);

const PimsPage = ({ refs, fill, over, onDrop, onDragOver, onDragLeave, onField, clickable }) => (
    <div className="h-full flex">
        <div className="w-[15%] shrink-0 bg-[#2f3b4c] pt-3 px-1.5 space-y-2">
            <div className="h-2.5 rounded bg-[#f2a541] w-[60%] mb-3" />
            {[70, 55, 80, 50, 64, 58].map((w, n) => (
                <div key={n} className={`h-1.5 rounded ${n === 1 ? 'bg-white/50' : 'bg-white/15'}`} style={{ width: `${w}%` }} />
            ))}
        </div>
        <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 h-7 px-3 bg-[#f4f5f7] border-b border-[#e4e7ec]">
                <p className="m-0 text-[10px] font-bold text-[#2f3b4c]">Medical notes</p>
                <span className="text-[8.5px] text-[#2f3b4c]/55">Bella · #10482</span>
                <span className="ml-auto inline-flex items-center h-[18px] px-2 rounded-[4px] bg-[#3a8f5c] text-white text-[8px] font-semibold">Save to chart</span>
            </div>
            <div className="p-3 space-y-1.5">
                {SECTIONS.map((s) => {
                    const has = fill.includes(s.key);
                    return (
                        <div key={s.key} className="flex items-start gap-2">
                            <p className="m-0 w-[22%] shrink-0 pt-1 text-[8.5px] font-semibold text-[#2f3b4c]/70 text-right">{s.label}</p>
                            <div
                                ref={(el) => (refs.current[`field${s.key}`] = el)}
                                data-testid={`demo-field-${s.key}`}
                                onDragOver={(e) => onDragOver(e, s.key)}
                                onDragLeave={onDragLeave}
                                onDrop={(e) => onDrop(e)}
                                onClick={() => onField(s.key)}
                                className={`flex-1 min-h-[26px] rounded-[3px] border px-1.5 py-1 text-[9px] leading-snug transition-colors duration-150 ${over === s.key ? 'border-[#2d5fb8] bg-[#eef5fe]' : has ? 'border-[#9fd3b3] bg-[#f1faf4]' : 'border-[#cfd5de] bg-white'} ${clickable ? 'cursor-pointer' : ''}`}
                            >
                                {has && (
                                    <motion.span initial={{ opacity: 0, y: 2 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="block text-[#13233f]">
                                        {s.text}
                                    </motion.span>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    </div>
);

// Animated walkthrough: PetWise editor, SmartPaste opens, switch to a PIMS tab, drag every section in.
// Visitors can take over and drag the tiles themselves. Reduced motion starts in that hands-on state.
export default function SmartPasteDemo({ className = '', showSteps = true, stepsClassName = 'mt-5' }) {
    const reduce = useReducedMotion();
    const [i, setI] = useState(0);
    const [manual, setManual] = useState(!!reduce);
    const [filled, setFilled] = useState([]);
    const [copied, setCopied] = useState(null);
    const [over, setOver] = useState(null);
    const [cursor, setCursor] = useState({ x: 0, y: 0 });
    const box = useRef(null);
    const refs = useRef({});
    const ref = (k) => (el) => {
        refs.current[k] = el;
    };

    const frame = manual ? MANUAL : FRAMES[i];
    const shownFill = manual ? filled : frame.fill;
    const onPims = frame.tab === 'pims';

    const place = useCallback(() => {
        const c = box.current?.getBoundingClientRect();
        if (!c) return;
        if (frame.at === 'rest') return setCursor({ x: c.width * 0.3, y: c.height * 0.85 });
        const el = refs.current[frame.at];
        if (!el) return;
        const r = el.getBoundingClientRect();
        setCursor({ x: r.left - c.left + r.width / 2, y: r.top - c.top + r.height / 2 });
    }, [frame.at]);

    useLayoutEffect(() => {
        if (!manual) place();
    }, [manual, place, i]);

    useEffect(() => {
        if (manual) return undefined;
        const t = setTimeout(() => setI((n) => (n + 1) % FRAMES.length), FRAMES[i].d);
        return () => clearTimeout(t);
    }, [i, manual]);

    useEffect(() => {
        window.addEventListener('resize', place);
        return () => window.removeEventListener('resize', place);
    }, [place]);

    const takeOver = () => {
        if (manual) return;
        setManual(true);
        setFilled([]);
        setCopied(null);
    };
    const replay = () => {
        setFilled([]);
        setCopied(null);
        setI(0);
        setManual(false);
    };
    const fill = (k) => k && setFilled((f) => (f.includes(k) ? f : [...f, k]));

    return (
        <div className={className}>
            <div
                ref={box}
                className="relative w-full aspect-[16/10] rounded-[24px] overflow-hidden border border-[#e3ecf8] select-none"
                style={{ background: 'linear-gradient(160deg,#f3f8fe 0%,#e8f1fc 55%,#eef6fb 100%)', fontFamily: 'var(--font-sans)' }}
            >
                <div className="absolute z-10 rounded-[12px] overflow-hidden bg-[#dfe5ee] border border-[#d3dbe7] shadow-[0_24px_50px_-26px_rgba(19,35,63,0.55)]" style={{ left: '3%', top: '6%', width: '66%', height: '88%' }}>
                    <div className="flex items-end gap-1 h-[34px] px-2">
                        <span className="flex items-center gap-1 self-center mr-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#ff6159]" />
                            <span className="w-2 h-2 rounded-full bg-[#ffbd2e]" />
                            <span className="w-2 h-2 rounded-full bg-[#28c941]" />
                        </span>
                        <Tab active={!onPims} label="PetWise · Bella" dot="#2d5fb8" refFn={ref('tabPetwise')} />
                        <Tab active={onPims} label="Clinic PIMS" dot="#f2a541" refFn={ref('tabPims')} />
                    </div>
                    <div className="flex items-center h-6 px-2 bg-white border-b border-[#eef2f7]">
                        <span className="flex-1 h-[15px] rounded-full bg-[#f1f4f8] px-2 flex items-center text-[8px] text-[#1a2b4a]/45">{onPims ? 'pims.yourclinic.com/patients/10482' : 'petwise.vet/dashboard/quicksoap'}</span>
                    </div>
                    <div className="relative bg-white" style={{ height: 'calc(100% - 58px)' }}>
                        <motion.div className="absolute inset-0" initial={false} animate={{ opacity: onPims ? 0 : 1 }} transition={{ duration: 0.15 }} style={{ pointerEvents: onPims ? 'none' : 'auto' }}>
                            <PetWisePage refFn={ref('button')} press={frame.press && frame.at === 'button'} />
                        </motion.div>
                        <motion.div className="absolute inset-0" initial={false} animate={{ opacity: onPims ? 1 : 0 }} transition={{ duration: 0.15 }} style={{ pointerEvents: onPims ? 'auto' : 'none' }}>
                            <PimsPage
                                refs={refs}
                                fill={shownFill}
                                over={over}
                                clickable={manual && !!copied}
                                onDragOver={(e, k) => {
                                    e.preventDefault();
                                    setOver(k);
                                }}
                                onDragLeave={() => setOver(null)}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    setOver(null);
                                    fill(e.dataTransfer.getData('text/plain'));
                                }}
                                onField={() => manual && copied && fill(copied)}
                            />
                        </motion.div>
                    </div>
                </div>

                <motion.div
                    initial={false}
                    animate={frame.widget ? { opacity: 1, scale: 1, y: 0 } : { opacity: 0, scale: 0.85, y: 10 }}
                    transition={{ duration: frame.widget ? 0.4 : 0.25, ease: EASE }}
                    className="absolute z-30 rounded-[12px] bg-white border border-[#d6e3f5] overflow-hidden shadow-[0_26px_50px_-20px_rgba(19,35,63,0.6)]"
                    style={{ right: '2.5%', top: '14%', width: '27%', pointerEvents: frame.widget ? 'auto' : 'none', originX: 0.2, originY: 0 }}
                >
                    <div className="flex items-center gap-1 h-[22px] px-2 bg-[#13233f] text-white text-[8.5px] font-semibold">
                        <PiPictureInPicture className="text-[10px]" /> SmartPaste
                        <span className="ml-auto text-white/50">petwise.vet</span>
                    </div>
                    <div className="p-2">
                        <p className="m-0 text-[11px] font-bold text-[#13233f] leading-tight">Bella</p>
                        <p className="m-0 mb-1.5 text-[8px] text-[#1a2b4a]/50">SOAP · today</p>
                        <div className="space-y-1">
                            {SECTIONS.map((s) => {
                                const isCopied = manual && copied === s.key;
                                const lifted = !manual && frame.drag === s.key;
                                return (
                                    <div
                                        key={s.key}
                                        ref={ref(`tile${s.key}`)}
                                        data-testid={`demo-tile-${s.key}`}
                                        draggable
                                        onDragStart={(e) => {
                                            takeOver();
                                            e.dataTransfer.setData('text/plain', s.key);
                                            e.dataTransfer.effectAllowed = 'copy';
                                        }}
                                        onClick={() => {
                                            takeOver();
                                            setCopied(s.key);
                                        }}
                                        className={`rounded-[7px] px-1.5 py-1 cursor-grab active:cursor-grabbing transition-colors duration-150 ${isCopied ? 'bg-emerald-50 ring-1 ring-emerald-200' : lifted ? 'bg-[#e3edfb] ring-1 ring-[#2d5fb8]/30' : 'bg-[#f3f7fd] hover:bg-[#e9f1fc]'}`}
                                    >
                                        <span className="flex items-center gap-1 text-[8.5px] font-bold text-[#2d5fb8]">
                                            {isCopied && <FiCheck className="text-emerald-600" />}
                                            {isCopied ? 'Copied' : s.label}
                                            {shownFill.includes(s.key) && !isCopied && <FiCheck className="ml-auto text-emerald-500" />}
                                        </span>
                                        <span className="block text-[8px] text-[#13233f]/60 truncate">{s.text}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </motion.div>

                {!manual && (
                    <motion.div
                        className="absolute z-40 left-0 top-0 pointer-events-none"
                        initial={false}
                        animate={{ x: cursor.x, y: cursor.y }}
                        transition={{ duration: frame.move, ease: EASE }}
                    >
                        {frame.drag && (
                            <motion.span
                                initial={{ opacity: 0, scale: 0.8 }}
                                animate={{ opacity: 1, scale: 1 }}
                                className="absolute left-3 top-4 w-[120px] px-2 py-1 rounded-[7px] bg-white border border-[#2d5fb8]/30 shadow-[0_12px_24px_-12px_rgba(19,35,63,0.7)] rotate-[-2deg]"
                            >
                                <span className="block text-[8.5px] font-bold text-[#2d5fb8]">{BY_KEY[frame.drag].label}</span>
                                <span className="block text-[8px] text-[#13233f]/60 truncate">{BY_KEY[frame.drag].text}</span>
                            </motion.span>
                        )}
                        <Cursor down={frame.press || !!frame.drag} />
                    </motion.div>
                )}

                {!manual && frame.cap === 0 && (
                    <span className="absolute z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-white/90 shadow-sm text-[9.5px] font-semibold text-[#13233f]" style={{ right: '4%', top: '6%' }}>
                        or press
                        {KEYS.map((k) => (
                            <kbd key={k} className="min-w-[16px] h-4 px-1 inline-flex items-center justify-center rounded-[4px] border border-[#d8e2ef] bg-white text-[8.5px] font-semibold text-[#1a2b4a]/70 font-sans">
                                {k}
                            </kbd>
                        ))}
                    </span>
                )}

                <div className="absolute z-40 right-3 bottom-3 flex items-center gap-2">
                    {manual ? (
                        <>
                            <span className="px-2.5 py-1 rounded-full bg-white/90 text-[10.5px] font-semibold text-[#13233f] shadow-sm">Your turn: drag a section into a field</span>
                            {!reduce && (
                                <button type="button" onClick={replay} className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#2d5fb8] text-white text-[10.5px] font-semibold border-none cursor-pointer">
                                    <FiRotateCcw className="text-[10px]" /> Replay
                                </button>
                            )}
                        </>
                    ) : (
                        <span className="px-2.5 py-1 rounded-full bg-white/90 text-[10.5px] font-semibold text-[#13233f] shadow-sm">Try it: drag a section yourself</span>
                    )}
                </div>
            </div>

            {showSteps && (
                <ol className={`m-0 p-0 list-none grid gap-2.5 ${stepsClassName}`}>
                    {DEMO_STEPS.map((s, n) => {
                        const on = frame.cap === n;
                        return (
                            <li key={s.title} className={`flex items-start gap-3 rounded-[16px] px-3.5 py-2.5 transition-colors ${on ? 'bg-[#eef5fe]' : ''}`}>
                                <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[12px] font-bold transition-colors ${on ? 'bg-[#2d5fb8] text-white' : 'bg-[#e9f1fc] text-[#2d5fb8]'}`}>{n + 1}</span>
                                <div>
                                    <p className="m-0 text-[14.5px] font-semibold text-[#13233f]">{s.title}</p>
                                    <p className="m-0 text-[13.5px] text-[#1a2b4a]/60 leading-relaxed">{s.text}</p>
                                </div>
                            </li>
                        );
                    })}
                </ol>
            )}
        </div>
    );
}
