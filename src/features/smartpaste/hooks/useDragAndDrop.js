import { useCallback, useRef, useState } from 'react';

export const dragLabel = (label, text) => `${label} \u00b7 ${String(text || '').length.toLocaleString('en-US')} chars`;

// Small pill under the cursor while dragging. Built in the widget's own document; carries no patient details.
function attachDragImage(event, label, text, accent) {
    try {
        const doc = event.currentTarget.ownerDocument;
        const ghost = doc.createElement('div');
        ghost.className = 'pw-sp-ghost';
        const dot = doc.createElement('span');
        dot.className = 'pw-sp-ghost-dot';
        dot.style.background = accent || '#2d5fb8';
        const name = doc.createElement('span');
        name.textContent = dragLabel(label, text);
        ghost.append(dot, name);
        doc.body.appendChild(ghost);
        event.dataTransfer.setDragImage(ghost, 14, 16);
        setTimeout(() => ghost.remove(), 0);
    } catch {
        // Browser default drag image is fine.
    }
}

// Click copies, drag transfers plain text. A drag that ran must never turn into a copy on release.
// text is formatted before the vet can grab the row; dragstart only hands it over.
export function useDragAndDrop({ text, label, accent, onCopy }) {
    const [dragging, setDragging] = useState(false);
    const suppressClick = useRef(false);
    const timer = useRef(null);
    const enabled = !!text;

    const onDragStart = useCallback(
        (event) => {
            if (!enabled) {
                event.preventDefault();
                return;
            }
            clearTimeout(timer.current);
            suppressClick.current = true;
            event.dataTransfer.setData('text/plain', text);
            event.dataTransfer.effectAllowed = 'copy';
            attachDragImage(event, label, text, accent);
            setDragging(true);
        },
        [enabled, text, label, accent]
    );

    const onDragEnd = useCallback(() => {
        setDragging(false);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            suppressClick.current = false;
        }, 250);
    }, []);

    const onClick = useCallback(
        (event) => {
            if (suppressClick.current) {
                suppressClick.current = false;
                event.preventDefault();
                return;
            }
            if (enabled) onCopy?.(event);
        },
        [enabled, onCopy]
    );

    return { dragging, dragProps: { draggable: enabled, onDragStart, onDragEnd, onClick } };
}
