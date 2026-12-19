import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SmartPasteDemo, { DEMO_STEPS } from '../help/SmartPasteDemo';
import { detectBrowser } from '../utils/browsers';

const drop = (tile, field) => {
    const data = {};
    const dataTransfer = { setData: (k, v) => (data[k] = v), getData: (k) => data[k], effectAllowed: '' };
    fireEvent.dragStart(tile, { dataTransfer });
    fireEvent.dragOver(field, { dataTransfer });
    fireEvent.drop(field, { dataTransfer });
};
const tile = (key) => screen.getByTestId(`demo-tile-${key}`);
const fields = () => screen.getAllByTestId(/^demo-field-/);

describe('SmartPasteDemo', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('shows every step and loops through the walkthrough', () => {
        render(<SmartPasteDemo />);
        DEMO_STEPS.forEach((s) => expect(screen.getByText(s.title)).toBeInTheDocument());
        const run = (ms) => {
            for (let t = 0; t < ms; t += 100) act(() => jest.advanceTimersByTime(100));
        };
        run(7000);
        expect(fields()[0]).toHaveTextContent('Vomiting');
        expect(fields()[3]).not.toHaveTextContent('Maropitant');
        run(4000);
        expect(fields()[3]).toHaveTextContent('Maropitant');
        expect(screen.getByText('Try it: drag a section yourself')).toBeInTheDocument();
    });

    it('lets you drag a tile into a field, then replay', () => {
        render(<SmartPasteDemo />);
        drop(tile('P'), fields()[3]);
        expect(fields()[3]).toHaveTextContent('Maropitant');
        expect(screen.getByText(/Your turn/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Replay/ }));
        expect(fields()[3]).not.toHaveTextContent('Maropitant');
    });

    it('click a tile then a field pastes it', () => {
        render(<SmartPasteDemo />);
        fireEvent.click(tile('A'));
        expect(screen.getByText('Copied')).toBeInTheDocument();
        fireEvent.click(fields()[2]);
        expect(fields()[2]).toHaveTextContent('Acute gastroenteritis');
    });
});

describe('detectBrowser', () => {
    it.each([
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', 'Safari', false],
        ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox', false],
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'Edge', true],
        ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36', 'Chrome', true],
    ])('%s', (ua, name, chromium) => expect(detectBrowser(ua)).toEqual({ name, chromium }));
});

describe('SmartPaste announcement', () => {
    afterEach(() => jest.resetModules());

    const load = (desktop) => {
        jest.resetModules();
        jest.doMock('../../../constants/features', () => ({ SMARTPASTE_WIDGET: true }));
        jest.doMock('../utils/prefs', () => ({ ...jest.requireActual('../utils/prefs'), isSmartPasteDesktop: () => desktop }));
        return require('../../../announcements');
    };
    const user = { created_at: '2026-01-01T00:00:00Z', seen_announcements: {} };

    it('offers SmartPaste on desktop', () => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T00:00:00Z'));
        const { nextAnnouncement, latestAnnouncement } = load(true);
        expect(nextAnnouncement(user, 'u1')?.id).toBe('smartpaste-2026-12');
        expect(latestAnnouncement.id).toBe('smartpaste-2026-12');
        Date.now.mockRestore();
    });

    it('shows to new accounts too, once they are past the app tour, and only once', () => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-28T00:00:00Z'));
        const { nextAnnouncement, markSeen } = load(true);
        const fresh = { created_at: '2026-12-27T00:00:00Z', seen_announcements: {} };
        expect(nextAnnouncement({ ...fresh, has_seen_app_tour: false }, 'u2')).toBeNull();
        expect(nextAnnouncement({ ...fresh, has_seen_app_tour: true }, 'u2')?.id).toBe('smartpaste-2026-12');
        markSeen(['smartpaste-2026-12'], 'u2');
        expect(nextAnnouncement({ ...fresh, has_seen_app_tour: true }, 'u2')).toBeNull();
        expect(nextAnnouncement({ ...user, seen_announcements: { 'smartpaste-2026-12': '2026-12-19' } }, 'u3')).toBeNull();
        Date.now.mockRestore();
    });

    it('stops after 30 days', () => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-18T09:00:00Z'));
        expect(load(true).nextAnnouncement(user, 'u4')).toBeNull();
        Date.now.mockRestore();
    });

    it('never offers it on a phone', () => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T00:00:00Z'));
        const { nextAnnouncement, latestAnnouncement } = load(false);
        expect(nextAnnouncement(user, 'u1')).toBeNull();
        expect(latestAnnouncement.id).toBe('cases-dental-2026-10');
        Date.now.mockRestore();
    });
});
