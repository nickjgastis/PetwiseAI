import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SmartPasteSection from '../SmartPasteSection';
import { dragLabel } from '../hooks/useDragAndDrop';
import { copyText } from '../utils/clipboard';

const section = { key: 'subjective', label: 'Subjective', short: 'S', accent: '#3b82f6', text: 'Max is vomiting x 3 days.\n- Appetite reduced' };

const dataTransfer = () => {
    const data = {};
    return {
        data,
        setData: jest.fn((type, value) => {
            data[type] = value;
        }),
        setDragImage: jest.fn(),
        effectAllowed: 'all',
    };
};

const targetWindow = (writeText = jest.fn(() => Promise.resolve())) => ({ navigator: { clipboard: { writeText } } });

describe('drag payload', () => {
    it('carries only text/plain with the pre-formatted text', () => {
        render(<SmartPasteSection section={section} targetWindow={targetWindow()} />);
        const dt = dataTransfer();
        fireEvent.dragStart(screen.getByRole('button', { name: /Copy Subjective/ }), { dataTransfer: dt });
        expect(dt.setData).toHaveBeenCalledTimes(1);
        expect(dt.setData).toHaveBeenCalledWith('text/plain', section.text);
        expect(Object.keys(dt.data)).toEqual(['text/plain']);
        expect(dt.effectAllowed).toBe('copy');
    });

    it('uses a drag preview with the section and length, never the patient', () => {
        expect(dragLabel('Plan', 'x'.repeat(1240))).toBe('Plan \u00b7 1,240 chars');
        render(<SmartPasteSection section={section} targetWindow={targetWindow()} />);
        const dt = dataTransfer();
        fireEvent.dragStart(screen.getByRole('button', { name: /Copy Subjective/ }), { dataTransfer: dt });
        const ghost = dt.setDragImage.mock.calls[0][0];
        expect(ghost.textContent).toBe(dragLabel('Subjective', section.text));
        expect(ghost.textContent).not.toMatch(/Max/);
    });

    it('does not copy when a drag ends with the click that follows it', async () => {
        const writeText = jest.fn(() => Promise.resolve());
        render(<SmartPasteSection section={section} targetWindow={targetWindow(writeText)} />);
        const row = screen.getByRole('button', { name: /Copy Subjective/ });
        fireEvent.dragStart(row, { dataTransfer: dataTransfer() });
        fireEvent.dragEnd(row);
        fireEvent.click(row);
        await act(async () => {});
        expect(writeText).not.toHaveBeenCalled();
    });

    it('is not draggable or copyable when the section is empty', () => {
        const writeText = jest.fn();
        render(<SmartPasteSection section={{ ...section, text: '' }} targetWindow={targetWindow(writeText)} />);
        const row = screen.getByRole('button', { name: 'Subjective is empty' });
        expect(row).toHaveAttribute('draggable', 'false');
        expect(row).toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(row);
        expect(writeText).not.toHaveBeenCalled();
    });
});

describe('click to copy', () => {
    it('copies through the widget window clipboard and shows Copied', async () => {
        const writeText = jest.fn(() => Promise.resolve());
        const announce = jest.fn();
        render(<SmartPasteSection section={section} targetWindow={targetWindow(writeText)} onAnnounce={announce} />);
        const row = screen.getByRole('button', { name: /Copy Subjective/ });
        await act(async () => {
            fireEvent.click(row);
        });
        expect(writeText).toHaveBeenCalledWith(section.text);
        expect(row).toHaveAttribute('data-state', 'copied');
        expect(screen.getByText('Copied')).toBeInTheDocument();
        expect(announce).toHaveBeenCalledWith('Subjective copied');
    });
});

describe('copyText', () => {
    it('falls back to execCommand when the Clipboard API rejects', async () => {
        document.execCommand = jest.fn(() => true);
        const ok = await copyText('hello', { ...targetWindow(jest.fn(() => Promise.reject(new Error('denied')))), document });
        expect(ok).toBe(true);
        expect(document.execCommand).toHaveBeenCalledWith('copy');
        expect(document.querySelector('textarea')).toBeNull();
    });

    it('reports failure instead of throwing', async () => {
        document.execCommand = jest.fn(() => false);
        await expect(copyText('hello', {})).resolves.toBe(false);
    });
});
