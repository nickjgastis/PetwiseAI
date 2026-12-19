import { FiFolder } from 'react-icons/fi';
import { PiPictureInPicture, PiTooth } from 'react-icons/pi';
import UpgradeAnnouncement from './components/UpgradeAnnouncement';
import SmartPasteAnnouncement from './features/smartpaste/help/SmartPasteAnnouncement';
import { SMARTPASTE_WIDGET } from './constants/features';
import { isSmartPasteDesktop } from './features/smartpaste/utils/prefs';
import { markAnnouncementSeen } from './supabaseClient';

// Oldest first. The newest active one shows once to every account created before its publishedAt.
// Accounts created after it get the app tour instead; "what's new" means nothing to them.
// To ship a new one: add an entry with a new id. Never reuse or rename an id.
// everyone: true shows it to new accounts as well (after their app tour). It is marked seen the moment it shows.
// To stop the popup for one: set active: false, or let it pass expiresAt. It stays on the Help page's What's new card.
export const ANNOUNCEMENTS = [
    {
        id: 'cases-dental-2026-10',
        active: true,
        publishedAt: '2026-10-24T16:40:00Z',
        expiresAt: '2026-11-11T08:00:00Z', // end of Nov 10, Pacific
        title: 'Cases and Dental Records',
        summary: 'Every visit is now a case, and you can dictate a full dental chart. See what changed.',
        icons: [FiFolder, PiTooth],
        Component: UpgradeAnnouncement,
    },
    {
        id: 'smartpaste-2026-12',
        active: true,
        publishedAt: '2026-12-18T16:00:00Z',
        expiresAt: '2027-01-18T08:00:00Z', // 30 days: end of Jan 17, Pacific
        everyone: true,
        title: 'SmartPaste',
        summary: 'A floating window with your record, ready to drag into your PIMS. See how it works.',
        icons: [PiPictureInPicture],
        Component: SmartPasteAnnouncement,
        eligible: () => SMARTPASTE_WIDGET && isSmartPasteDesktop(),
    },
];

const eligible = (a) => !a.eligible || a.eligible();

export const latestAnnouncement = ANNOUNCEMENTS.filter(eligible).pop();

const localKey = (id, sub) => `petwise_announcement:${id}:${sub || 'anon'}`;

const unseen = (userData, sub) => {
    if (!userData) return [];
    const seen = userData.seen_announcements || {};
    const live = (a) => a.active && (!a.expiresAt || Date.now() < Date.parse(a.expiresAt));
    // everyone: new accounts too, but only once they are past the app tour, so it never replaces it.
    const predates = (a) => {
        if (a.everyone) return userData.has_seen_app_tour !== false;
        return !a.publishedAt || !userData.created_at || Date.parse(userData.created_at) < Date.parse(a.publishedAt);
    };
    return ANNOUNCEMENTS.filter((a) => eligible(a) && live(a) && predates(a) && !seen[a.id] && !localStorage.getItem(localKey(a.id, sub)));
};

export const markSeen = (ids, sub) => {
    ids.forEach((id) => {
        localStorage.setItem(localKey(id, sub), new Date().toISOString());
        markAnnouncementSeen(id);
    });
};

// Someone back after missing several updates only gets the newest.
export const nextAnnouncement = (userData, sub) => {
    const list = unseen(userData, sub);
    return list[list.length - 1] || null;
};

export const dismissAnnouncements = (userData, sub) => markSeen(unseen(userData, sub).map((a) => a.id), sub);
