import React from 'react';
import { PiPictureInPicture } from 'react-icons/pi';
import { useSmartPaste } from './SmartPasteContext';
import { SHORTCUT_LABEL } from './utils/prefs';

// Opens the widget on whatever record or case the page is showing. Hidden when the vet has SmartPaste turned off.
export default function SmartPasteButton({ className = '', iconClassName = 'text-[15px] text-[#2d5fb8]' }) {
    const sp = useSmartPaste();
    if (!sp?.available || !sp.enabled) return null;
    return (
        <button type="button" onClick={sp.open} title={`Open SmartPaste for pasting into your PIMS (${SHORTCUT_LABEL})`} className={className}>
            <PiPictureInPicture className={iconClassName} />
            SmartPaste
        </button>
    );
}
