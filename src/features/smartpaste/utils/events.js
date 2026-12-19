export const RECORD_OPENED_EVENT = 'petwise:widget-record-opened';
export const RECORD_SAVED_EVENT = 'petwise:widget-record-saved';
export const CASE_OPENED_EVENT = 'petwise:widget-case-opened';
// Dispatched by Dashboard when a phone dictation finishes generating in this tab.
const MOBILE_GENERATED_EVENT = 'newMobileSOAPGenerated';

const emit = (type, id) => {
    if (!id || typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(type, { detail: { id: String(id) } }));
};

// In memory only, so a widget opened later starts on whatever the vet is looking at in PetWise.
// { type: 'opened' | 'case', id, seq } or null; seq lets the widget tell a new visit from one it already followed.
let lastOpened = null;
let seq = 0;
export const getLastOpened = () => lastOpened;
export const resetLastOpened = () => {
    lastOpened = null;
};
const remember = (type, id) => {
    if (id) lastOpened = { type, id: String(id), seq: ++seq };
};

// The vet is on this record (opened, generated or saved it in the editor): the widget follows.
export const emitRecordOpened = (id) => {
    remember('opened', id);
    emit(RECORD_OPENED_EVENT, id);
};

// The vet is on this case's page: the widget follows to its newest record.
export const emitCaseOpened = (id) => {
    remember('case', id);
    emit(CASE_OPENED_EVENT, id);
};

// Refreshes only, for records saved somewhere the vet isn't looking.
export const emitRecordSaved = (id) => emit(RECORD_SAVED_EVENT, id);

// handler({ type: 'opened' | 'case' | 'saved', id }). Returns an unsubscribe function.
export function onWidgetRecordEvent(handler) {
    const opened = (e) => e.detail?.id && handler({ type: 'opened', id: String(e.detail.id) });
    const kase = (e) => e.detail?.id && handler({ type: 'case', id: String(e.detail.id) });
    const saved = (e) => e.detail?.id && handler({ type: 'saved', id: String(e.detail.id) });
    const mobile = (e) => e.detail?.reportId && handler({ type: 'saved', id: String(e.detail.reportId) });
    window.addEventListener(RECORD_OPENED_EVENT, opened);
    window.addEventListener(CASE_OPENED_EVENT, kase);
    window.addEventListener(RECORD_SAVED_EVENT, saved);
    window.addEventListener(MOBILE_GENERATED_EVENT, mobile);
    return () => {
        window.removeEventListener(RECORD_OPENED_EVENT, opened);
        window.removeEventListener(CASE_OPENED_EVENT, kase);
        window.removeEventListener(RECORD_SAVED_EVENT, saved);
        window.removeEventListener(MOBILE_GENERATED_EVENT, mobile);
    };
}
