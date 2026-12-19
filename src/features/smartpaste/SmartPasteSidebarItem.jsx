import React, { useEffect, useRef, useState } from 'react';
import { PiPictureInPicture, PiPictureInPictureFill } from 'react-icons/pi';
import { FiArrowRight, FiCheckCircle, FiHelpCircle, FiSettings } from 'react-icons/fi';
import { BEST_BROWSERS, NO_FLOAT_NOTE } from './utils/browsers';
import { useNavigate } from 'react-router-dom';
import { useSmartPaste } from './SmartPasteContext';
import { SHORTCUT_LABEL } from './utils/prefs';

const TOOLTIP = `SmartPaste: paste records into your PIMS (${SHORTCUT_LABEL})`;

const Switch = ({ on, onToggle, label, disabled = false }) => (
    <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={disabled}
        onClick={(e) => {
            e.stopPropagation();
            onToggle(!on, e);
        }}
        className={`relative shrink-0 w-7 h-4 rounded-full border-none cursor-pointer p-0 outline-none focus-visible:ring-2 focus-visible:ring-[#2d5fb8]/30 transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${on ? 'bg-[#2d5fb8]' : 'bg-[#cbd5e1]'}`}
    >
        <span className={`absolute top-[2px] left-[2px] w-3 h-3 rounded-full bg-white shadow-[0_1px_2px_rgba(19,35,63,0.25)] transition-transform duration-150 ${on ? 'translate-x-3' : 'translate-x-0'}`} />
    </button>
);

const Row = ({ title, hint, children }) => (
    <div className="flex items-start gap-3 py-2">
        <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold text-[#13233f]">{title}</div>
            {hint && <div className="mt-0.5 text-[11.5px] leading-snug text-[#1a2b4a]/55">{hint}</div>}
        </div>
        <div className="pt-0.5">{children}</div>
    </div>
);

function Settings({ sp, collapsed, onClose, onNavigate }) {
    const ref = useRef(null);
    const navigate = useNavigate();
    useEffect(() => {
        const onDown = (e) => !ref.current?.contains(e.target) && !e.target.closest?.('[data-sp-settings-toggle]') && onClose();
        const onKey = (e) => e.key === 'Escape' && onClose();
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [onClose]);
    return (
        <div
            ref={ref}
            role="dialog"
            aria-label="SmartPaste settings"
            className={`absolute z-50 w-[260px] rounded-[14px] bg-white px-3.5 py-2 border border-[#e7ecf3] shadow-[0_18px_40px_-18px_rgba(19,35,63,0.35)] ${collapsed ? 'left-full bottom-0 ml-2' : 'left-0 bottom-full mb-1'}`}
        >
            <Row title="SmartPaste" hint={`Buttons on cases and records, and ${SHORTCUT_LABEL} anywhere in PetWise.`}>
                <Switch on={sp.enabled} onToggle={sp.setEnabled} label="SmartPaste on" />
            </Row>
            <div className="h-px bg-[#e7ecf3]" />
            <Row title="Close when I switch back to the PetWise tab" hint="Clicking into PetWise beside your PIMS keeps it open.">
                <Switch on={sp.closeOnReturn} onToggle={sp.setCloseOnReturn} label="Close when I switch back to the PetWise tab" disabled={!sp.enabled} />
            </Row>
            <div className="h-px bg-[#e7ecf3]" />
            {sp.support === 'pip' ? (
                <p className="m-0 py-2 flex items-center gap-1.5 text-[11.5px] text-[#1a2b4a]/55">
                    <FiCheckCircle className="shrink-0 text-emerald-500 text-[12px]" /> Works best in {BEST_BROWSERS}.
                </p>
            ) : (
                <p className="m-0 my-2 px-2.5 py-2 rounded-[10px] bg-amber-50 text-[11.5px] leading-snug text-amber-900">
                    <span className="font-semibold">This browser can’t keep SmartPaste on top.</span> {NO_FLOAT_NOTE} Use {BEST_BROWSERS} for the floating window.
                </p>
            )}
            <div className="h-px bg-[#e7ecf3]" />
            <button
                type="button"
                onClick={() => {
                    onClose();
                    onNavigate?.();
                    navigate('/dashboard/help#smartpaste');
                }}
                className="w-full flex items-center gap-2 py-2.5 bg-transparent border-none cursor-pointer p-0 text-left text-[13px] font-semibold text-[#2d5fb8] hover:text-[#2350a3] outline-none focus-visible:underline"
            >
                <FiHelpCircle className="text-[14px]" /> How SmartPaste works
                <FiArrowRight className="ml-auto text-[12px]" />
            </button>
        </div>
    );
}

// Sidebar row: the label opens or focuses the widget (turning SmartPaste on if it was off); the gear holds settings.
export default function SmartPasteSidebarItem({ collapsed, onNavigate }) {
    const sp = useSmartPaste();
    const [settingsOpen, setSettingsOpen] = useState(false);
    if (!sp?.available) return null;
    const Icon = sp.isOpen ? PiPictureInPictureFill : PiPictureInPicture;
    const openIt = (e) => {
        if (!sp.enabled) sp.setEnabled(true);
        sp.open(e);
        onNavigate?.();
    };
    const icon = (
        <span className={`relative flex items-center justify-center shrink-0 w-5 text-[15px] transition-colors ${sp.isOpen ? 'text-[#2d5fb8]' : 'text-[#1a2b4a]/45 group-hover:text-[#2d5fb8]'}`}>
            <Icon />
            {sp.isOpen && <span aria-hidden className="absolute -top-[3px] -right-[5px] w-[7px] h-[7px] rounded-full bg-emerald-500 ring-2 ring-[#eef4fc]" />}
        </span>
    );
    const gear = (
        <button
            type="button"
            data-sp-settings-toggle
            aria-label="SmartPaste settings"
            aria-expanded={settingsOpen}
            title="SmartPaste settings"
            onClick={(e) => {
                e.stopPropagation();
                setSettingsOpen((v) => !v);
            }}
            className={`flex items-center justify-center shrink-0 w-6 h-6 rounded-[8px] border-none cursor-pointer p-0 outline-none focus-visible:ring-2 focus-visible:ring-[#2d5fb8]/30 transition-colors ${settingsOpen ? 'bg-[#2d5fb8]/10 text-[#2d5fb8]' : 'bg-transparent text-[#1a2b4a]/40 hover:text-[#2d5fb8] hover:bg-[#2d5fb8]/[0.06]'}`}
        >
            <FiSettings className="text-[13px]" />
        </button>
    );

    return (
        <>
            <li className="mx-3 mt-2 mb-1" aria-hidden style={{ borderTop: '1px solid rgba(45,95,184,0.10)' }} />
            <li className="mx-3 my-[3px] relative" onMouseEnter={sp.prefetch}>
                {collapsed ? (
                    <div className="flex flex-col items-center gap-1 py-0.5">
                        <button
                            type="button"
                            onClick={openIt}
                            data-tooltip={TOOLTIP}
                            aria-label={sp.isOpen ? 'SmartPaste is open. Focus it' : 'Open SmartPaste'}
                            className="group relative flex items-center justify-center w-full h-9 rounded-[12px] bg-transparent border-none cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#2d5fb8]/30 hover:bg-[#2d5fb8]/[0.06] transition-colors duration-200"
                        >
                            {icon}
                        </button>
                        {gear}
                    </div>
                ) : (
                    <div className={`group flex items-center h-9 pl-3 pr-1.5 rounded-[12px] transition-colors duration-200 hover:bg-[#2d5fb8]/[0.06] ${sp.isOpen ? 'bg-[#2d5fb8]/[0.05]' : ''}`}>
                        <button
                            type="button"
                            onClick={openIt}
                            title={sp.isOpen ? 'SmartPaste is open. Click to bring it forward' : `Open SmartPaste (${SHORTCUT_LABEL})`}
                            className="flex items-center flex-1 min-w-0 h-full bg-transparent border-none cursor-pointer p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-[#2d5fb8]/30 rounded-[8px]"
                        >
                            {icon}
                            <span className={`ml-3 font-display tracking-[-0.01em] text-[13px] truncate ${sp.isOpen ? 'text-[#2d5fb8] font-semibold' : sp.enabled ? 'text-[#1a2b4a]/60 font-medium group-hover:text-[#13233f]' : 'text-[#1a2b4a]/35 font-medium group-hover:text-[#13233f]'}`}>SmartPaste</span>
                            <span className="ml-1.5 shrink-0 text-[8px] font-bold px-1 py-[1px] rounded-md tracking-[0.06em]" style={{ background: 'rgba(92,204,240,0.18)', color: '#1e86b8' }}>
                                BETA
                            </span>
                        </button>
                        {gear}
                    </div>
                )}
                {settingsOpen && <Settings sp={sp} collapsed={collapsed} onClose={() => setSettingsOpen(false)} onNavigate={onNavigate} />}
            </li>
        </>
    );
}
