import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { FiArrowRight, FiMousePointer, FiSettings, FiX, FiZap } from 'react-icons/fi';
import { PiPictureInPicture } from 'react-icons/pi';
import SmartPasteDemo, { DEMO_STEPS } from './SmartPasteDemo';
import { BRAND_WASH, GRADIENT_TEXT } from '../../../components/caseStyles';
import { SHORTCUT_LABEL } from '../utils/prefs';

const EASE = [0.2, 0.7, 0.2, 1];

const SLIDES = [
    {
        eyebrow: 'What’s new',
        title: 'Meet SmartPaste',
        body: 'A small floating window with your finished record, ready to drop into your PIMS. No more copying section by section between tabs.',
    },
    { eyebrow: 'How it works', title: 'From your record to your PIMS', steps: true },
    {
        eyebrow: 'Make it yours',
        title: 'Open it however you like',
        features: [
            { icon: FiZap, title: SHORTCUT_LABEL, text: 'Opens SmartPaste on the case or record you are on.' },
            { icon: PiPictureInPicture, title: 'SmartPaste buttons', text: 'On every case, in the record editor, and in the sidebar.' },
            { icon: FiSettings, title: 'Settings', text: 'The gear next to SmartPaste in the sidebar. Turn it off, or keep it open when you come back.' },
            { icon: FiMousePointer, title: 'Leave it open', text: 'Minimize it instead of closing it. It closes on its own when you switch back to PetWise.' },
        ],
    },
];

const Feature = ({ icon: Icon, title, text }) => (
    <div className="flex items-start gap-3.5">
        <span className="w-10 h-10 shrink-0 rounded-2xl bg-[#2d5fb8]/10 text-[#2d5fb8] flex items-center justify-center text-[17px]">
            <Icon />
        </span>
        <div>
            <p className="m-0 text-[16px] font-semibold text-[#13233f]">{title}</p>
            <p className="m-0 mt-0.5 text-[14.5px] text-[#1a2b4a]/65 leading-relaxed">{text}</p>
        </div>
    </div>
);

// Desktop only: SmartPaste does not exist on phones, so announcements.js never offers this one there.
const SmartPasteAnnouncement = ({ onClose }) => {
    const navigate = useNavigate();
    const [i, setI] = useState(0);
    const slide = SLIDES[i];
    const last = i === SLIDES.length - 1;

    const close = (after) => {
        onClose();
        if (after) after();
    };

    const primary = 'inline-flex items-center justify-center gap-1.5 h-12 px-6 rounded-full text-[15px] font-semibold text-white bg-[#2d5fb8] hover:bg-[#2350a3] border-none cursor-pointer shadow-[0_10px_30px_-12px_rgba(45,95,184,0.7)] transition-colors';
    const secondary = 'inline-flex items-center justify-center gap-1.5 h-12 px-5 rounded-full text-[15px] font-semibold text-[#13233f] bg-white border border-[#e7ecf3] hover:bg-[#f6f8fb] cursor-pointer transition-colors';

    return createPortal(
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9997] flex items-center justify-center p-6 bg-[#13233f]/45 backdrop-blur-md"
            style={{ fontFamily: 'var(--font-sans)' }}
        >
            <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.4, ease: EASE }}
                className="w-full max-w-[1100px] h-[min(680px,calc(100vh-48px))] rounded-[32px] bg-white overflow-hidden flex shadow-[0_40px_120px_-40px_rgba(19,35,63,0.6)]"
            >
                <div className={`w-[52%] shrink-0 relative ${BRAND_WASH} flex flex-col justify-center p-8 overflow-hidden`}>
                    <div className="absolute -top-20 -left-16 w-72 h-72 rounded-full bg-[#5cccf0]/25 blur-3xl" />
                    <div className="absolute -bottom-24 -right-10 w-80 h-80 rounded-full bg-[#2d5fb8]/20 blur-3xl" />
                    <h3 className={`relative m-0 mb-5 pb-1 text-[38px] font-bold tracking-[-0.03em] leading-none ${GRADIENT_TEXT}`}>SmartPaste</h3>
                    <SmartPasteDemo className="relative" showSteps={false} />
                </div>
                <div className="flex-1 min-w-0 min-h-0 flex flex-col">
                    <div className="flex justify-end px-6 pt-5">
                        <button type="button" onClick={() => close()} title="Close" className="w-10 h-10 rounded-full flex items-center justify-center text-[#1a2b4a]/50 hover:bg-[#f6f8fb] bg-transparent border-none cursor-pointer text-[20px]">
                            <FiX />
                        </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto px-10 pb-6 flex flex-col justify-center">
                        <div className="max-w-[460px]">
                            <AnimatePresence mode="wait" initial={false}>
                                <motion.div key={i} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.22, ease: EASE }}>
                                    <p className="m-0 mb-2 text-[12px] font-bold uppercase tracking-[0.12em] text-[#2d5fb8]">{slide.eyebrow}</p>
                                    <h2 className={`m-0 mb-4 pb-1 font-bold tracking-[-0.03em] leading-tight ${i === 0 ? `${GRADIENT_TEXT} text-[36px]` : 'font-display text-[#13233f] text-[28px]'}`}>{slide.title}</h2>
                                    {slide.body && <p className="m-0 mb-6 text-[17px] text-[#1a2b4a]/70 leading-relaxed">{slide.body}</p>}
                                    {slide.steps && (
                                        <ol className="m-0 p-0 list-none space-y-3.5">
                                            {DEMO_STEPS.map((s, n) => (
                                                <li key={s.title} className="flex items-start gap-3">
                                                    <span className="w-6 h-6 shrink-0 rounded-full bg-[#e9f1fc] text-[#2d5fb8] flex items-center justify-center text-[12px] font-bold">{n + 1}</span>
                                                    <div>
                                                        <p className="m-0 text-[15.5px] font-semibold text-[#13233f]">{s.title}</p>
                                                        <p className="m-0 text-[14px] text-[#1a2b4a]/60 leading-relaxed">{s.text}</p>
                                                    </div>
                                                </li>
                                            ))}
                                        </ol>
                                    )}
                                    {slide.features && (
                                        <div className="space-y-5 mt-2">
                                            {slide.features.map((f) => <Feature key={f.title} {...f} />)}
                                        </div>
                                    )}
                                </motion.div>
                            </AnimatePresence>
                        </div>
                    </div>
                    <div className="px-10 py-6 flex items-center justify-between border-t border-[#eef2f7]">
                        <div className="flex items-center gap-1.5">
                            {SLIDES.map((s, n) => (
                                <button
                                    key={s.title}
                                    type="button"
                                    onClick={() => setI(n)}
                                    aria-label={`Slide ${n + 1}`}
                                    className={`h-1.5 rounded-full border-none p-0 cursor-pointer transition-all ${n === i ? 'w-6 bg-[#2d5fb8]' : 'w-1.5 bg-[#1a2b4a]/15'}`}
                                />
                            ))}
                        </div>
                        <div className="flex items-center gap-2">
                            {last ? (
                                <>
                                    <button type="button" className={secondary} onClick={() => close(() => navigate('/dashboard/help#smartpaste'))}>
                                        Full guide
                                    </button>
                                    <button type="button" className={primary} onClick={() => close()}>
                                        Got it <FiArrowRight />
                                    </button>
                                </>
                            ) : (
                                <button type="button" className={primary} onClick={() => setI(i + 1)}>
                                    {i === 0 ? 'Show me how' : 'Next'} <FiArrowRight />
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </motion.div>
        </motion.div>,
        document.body
    );
};

export default SmartPasteAnnouncement;
