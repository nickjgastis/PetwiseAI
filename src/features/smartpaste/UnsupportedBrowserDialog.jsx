import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiAlertCircle, FiCheck, FiCopy } from 'react-icons/fi';
import { BEST_BROWSERS, detectBrowser } from './utils/browsers';

// Shown instead of opening SmartPaste in a browser that can't float it above the PIMS.
export default function UnsupportedBrowserDialog({ onClose, onOpenAnyway }) {
    const [copied, setCopied] = useState(false);
    const primary = useRef(null);
    const { name, chromium } = detectBrowser();

    useEffect(() => {
        primary.current?.focus();
        const onKey = (e) => e.key === 'Escape' && onClose();
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    const title = chromium ? `Update ${name} to use SmartPaste` : `SmartPaste needs ${BEST_BROWSERS}`;
    const body = chromium
        ? `Your version of ${name} is too old to keep SmartPaste on top of your PIMS. Update it, restart the browser, and try again.`
        : `${name ? `We see you’re on ${name}, which` : 'This browser'} can’t keep SmartPaste on top of your PIMS. Open PetWise in ${BEST_BROWSERS} to use it.`;

    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(window.location.href);
            setCopied(true);
        } catch {
            setCopied(false);
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[9998] flex items-center justify-center p-6 bg-[#13233f]/40 backdrop-blur-sm" style={{ fontFamily: 'var(--font-sans)' }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-labelledby="sp-browser-title" className="w-full max-w-[420px] rounded-[24px] bg-white p-6 shadow-[0_40px_100px_-40px_rgba(19,35,63,0.6)]">
                <span className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center text-[20px] mb-4">
                    <FiAlertCircle />
                </span>
                <h2 id="sp-browser-title" className="m-0 text-[20px] font-bold tracking-[-0.02em] text-[#13233f]">
                    {title}
                </h2>
                <p className="m-0 mt-2 text-[15px] text-[#1a2b4a]/70 leading-relaxed">{body}</p>
                <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
                    {!chromium && (
                        <button type="button" onClick={copyLink} className="inline-flex items-center gap-1.5 h-11 px-4 rounded-full text-[14px] font-semibold text-[#13233f] bg-white border border-[#e7ecf3] hover:bg-[#f6f8fb] cursor-pointer transition-colors">
                            {copied ? <FiCheck className="text-emerald-600" /> : <FiCopy />} {copied ? 'Link copied' : 'Copy PetWise link'}
                        </button>
                    )}
                    <button ref={primary} type="button" onClick={onClose} className="inline-flex items-center h-11 px-5 rounded-full text-[14px] font-semibold text-white bg-[#2d5fb8] hover:bg-[#2350a3] border-none cursor-pointer transition-colors">
                        Got it
                    </button>
                </div>
                <button type="button" onClick={onOpenAnyway} className="mt-4 block mx-auto bg-transparent border-none p-0 cursor-pointer text-[12.5px] text-[#1a2b4a]/45 hover:text-[#2d5fb8] underline underline-offset-2">
                    Open anyway, as a normal window
                </button>
            </div>
        </div>,
        document.body
    );
}
