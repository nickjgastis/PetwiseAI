// Vet student program (free access codes). Paused: hides every way to join it.
// Existing student plans keep working until they expire.
export const STUDENT_PROGRAM = false;

// On everywhere. Set REACT_APP_SMARTPASTE_WIDGET=false to switch it off (needs a rebuild).
export function smartPasteWidgetEnabled(env = process.env) {
    return env.REACT_APP_SMARTPASTE_WIDGET !== 'false';
}

export const SMARTPASTE_WIDGET = smartPasteWidgetEnabled();
