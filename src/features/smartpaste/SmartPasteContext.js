import { createContext, useContext } from 'react';

// Shape provided by SmartPasteProvider. The widget only reads this; it never fetches or touches the window itself.
//
// {
//     available: boolean,              feature flag on, desktop, signed in
//     support: 'pip' | 'popup' | 'none',
//     isOpen: boolean,                 a widget window exists in this tab
//     enabled: boolean,                SmartPaste switched on (saved preference; missing = true)
//     prefsStatus: 'loading' | 'loaded' | 'error',
//     open(event): void,               open or focus; must be called from a trusted click or key press
//     close(): void,                   programmatic close
//     setEnabled(next): void           settings switch; false also closes the window
//     closeOnReturn: boolean,          close the window when the vet comes back to PetWise (per browser; default true)
//     setCloseOnReturn(next): void
//     returnToPetWise(): void          focuses the main PetWise tab
//     openRecordInPetWise(id): void    opens the record in the editor (deliberate action only)
//     mode: 'expanded' | 'minimized',
//     setMode(mode, event): void       resizes the window inside the click when the browser allows it
//     pipWindow: Window | null,        the widget window (drag images, focus listeners)
//     fallbackNotice: boolean,         popup fallback: may not stay on top
//     records: {
//         recent: RecentRecord[],
//         listStatus: 'idle' | 'loading' | 'ready' | 'error',
//         syncState: 'ok' | 'syncing' | 'offline' | 'error',
//         lastSyncedAt: number | null,
//         selectedId: string | null,
//         selected: FullRecord | null,     only ever the record for selectedId
//         selectedStatus: 'idle' | 'loading' | 'ready' | 'generating' | 'empty' | 'deleted' | 'error',
//         formatted: FormattedRecord | null,
//         select(id): void,
//         refresh(): void,
//     },
//     dev: { seed(): Promise, clear(): Promise } | null,   development only
// }
//
// RecentRecord: { id, caseId, recordType, reportName, patientName, caseTitle, createdAt, updatedAt, hasText, generating, fromMobile }
// FullRecord: RecentRecord + { reportText }
// FormattedRecord: { recordType, sections: [{ key, label, short, text, accent }], full: { key: 'full', label, text } }
export const SmartPasteContext = createContext(null);

// Sidebar, nav clicks, and logout read this. It changes when the window opens or a preference
// changes, not when the record list polls. The widget renders under SmartPasteContext (below),
// which carries the live `records` object. useSmartPaste() prefers that inner value so the widget
// still sees the full documented shape; outside the window the shell's `records` is a stable empty
// placeholder and must not be treated as the polled list.
export const SmartPasteChromeContext = createContext(null);

export const useSmartPaste = () => {
    const widget = useContext(SmartPasteContext);
    const chrome = useContext(SmartPasteChromeContext);
    return widget || chrome;
};
