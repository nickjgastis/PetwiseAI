import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FiCheck, FiCopy, FiEye } from 'react-icons/fi';
import { PiDotsSixVertical } from 'react-icons/pi';
import { useDragAndDrop } from './hooks/useDragAndDrop';
import { copyText } from './utils/clipboard';

const COPIED_MS = 1200;

const firstLine = (text) => String(text || '').split('\n').find((l) => l.trim()) || '';

// Nested inside the draggable section button, so it can't be a <button> itself.
const ReadButton = ({ section, onOpenFull, className }) => (
    <span
        role="button"
        tabIndex={0}
        aria-label={`Read ${section.label}`}
        title="Read the full text"
        onClick={(e) => {
            e.stopPropagation();
            onOpenFull(section);
        }}
        onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onOpenFull(section);
            }
        }}
        className={`shrink-0 rounded-[9px] flex items-center justify-center cursor-pointer transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[#2d5fb8]/30 ${className}`}
    >
        <FiEye />
    </span>
);

// One transferable piece of a record. variant: 'row' (a section) | 'full' (the whole record, shown first).
export default function SmartPasteSection({ section, variant = 'row', targetWindow, onAnnounce, onOpenFull, label: labelOverride }) {
    const { text = '', accent = '#2d5fb8' } = section;
    const label = labelOverride || section.label;
    const [state, setState] = useState('idle');
    const resetTimer = useRef(null);
    const empty = !text.trim();

    useEffect(() => () => clearTimeout(resetTimer.current), []);

    const flash = (next) => {
        clearTimeout(resetTimer.current);
        setState(next);
        resetTimer.current = setTimeout(() => setState('idle'), COPIED_MS);
    };

    const onCopy = useCallback(async () => {
        const ok = await copyText(text, targetWindow);
        flash(ok ? 'copied' : 'failed');
        onAnnounce?.(ok ? `${section.label} copied` : 'Copy failed. Try again, or drag it instead');
    }, [text, targetWindow, onAnnounce, section.label]);

    const { dragging, dragProps } = useDragAndDrop({ text: empty ? '' : text, label: section.label, accent, onCopy });

    const copied = state === 'copied';
    const failed = state === 'failed';
    const aria = empty ? `${section.label} is empty` : `Copy ${section.label}. Drag to transfer it`;
    const common = {
        ...dragProps,
        type: 'button',
        'aria-label': aria,
        'aria-disabled': empty || undefined,
        tabIndex: empty ? -1 : 0,
        'data-dragging': dragging || undefined,
        'data-state': state,
    };
    const status = copied ? <FiCheck strokeWidth={3} /> : <FiCopy />;

    if (variant === 'full') {
        return (
            <button
                {...common}
                className={`pw-sp-pressable pw-sp-fit-full relative w-full shrink-0 h-12 rounded-[12px] flex items-center gap-2.5 pl-1.5 pr-1 text-white text-left border-none bg-gradient-to-r from-[#6aa5ef] via-[#4f8ce2] to-[#3d78d2] shadow-[0_10px_24px_-14px_rgba(61,120,210,0.75),inset_0_1px_0_rgba(255,255,255,0.3)] ${empty ? 'opacity-45 cursor-not-allowed' : 'cursor-grab'} ${copied ? '!from-emerald-500 !via-emerald-500 !to-emerald-500' : ''}`}
            >
                <span aria-hidden className="shrink-0 h-[calc(100%-12px)] max-h-8 aspect-square rounded-[8px] bg-white/[0.16] flex items-center justify-center text-[14px] text-white/90">
                    <PiDotsSixVertical />
                </span>
                <span className="flex-1 min-w-0 flex flex-col justify-center">
                    <span className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] leading-tight">{copied ? 'Copied' : failed ? 'Copy failed' : label}</span>
                    <span className="pw-sp-hide-narrow pw-sp-row-sub truncate text-[11px] text-white/75 leading-tight">Drag the whole record, or click to copy</span>
                </span>
                {onOpenFull && !empty && <ReadButton section={section} onOpenFull={onOpenFull} className="w-7 h-7 text-[13px] text-white/85 hover:text-white hover:bg-white/15" />}
                <span aria-hidden className="shrink-0 w-7 h-7 rounded-[9px] flex items-center justify-center text-[12px] bg-white/[0.18]">
                    {status}
                </span>
            </button>
        );
    }

    return (
        <button
            {...common}
            className={`pw-sp-pressable pw-sp-row pw-sp-fit-row relative w-full shrink-0 h-12 rounded-[12px] bg-white flex items-center gap-2.5 pl-1.5 pr-1 text-left overflow-hidden ${empty ? 'opacity-45 cursor-not-allowed' : 'cursor-grab'}`}
            style={{ '--pw-accent': accent }}
        >
            <span aria-hidden className="shrink-0 h-[calc(100%-12px)] max-h-8 aspect-square rounded-[8px] flex items-center justify-center font-display text-[12px] font-bold" style={{ background: `${accent}14`, color: accent }}>
                {section.short}
            </span>
            <span className="flex-1 min-w-0 flex flex-col justify-center">
                <span className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-[#13233f] leading-tight">{label}</span>
                <span className="pw-sp-hide-narrow pw-sp-row-sub truncate text-[11px] text-[#1a2b4a]/45 leading-tight">{empty ? 'Empty' : firstLine(text)}</span>
            </span>
            {onOpenFull && !empty && !copied && !failed && <ReadButton section={section} onOpenFull={onOpenFull} className="w-7 h-7 text-[13px] text-[#1a2b4a]/35 hover:text-[#2d5fb8] hover:bg-[#2d5fb8]/[0.07]" />}
            <span
                aria-hidden
                className={`shrink-0 h-7 rounded-[9px] flex items-center justify-center gap-1 text-[12px] ${copied ? 'px-2.5 bg-emerald-50 text-emerald-700 font-semibold' : failed ? 'px-2.5 bg-red-50 text-red-600 font-semibold' : 'w-7 text-[#1a2b4a]/35'}`}
            >
                {status}
                {copied && <span className="text-[11px]">Copied</span>}
                {failed && <span className="text-[11px]">Failed</span>}
            </span>
        </button>
    );
}
