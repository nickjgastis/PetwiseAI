import { toBlocks, toPlainText } from '../../../utils/recordText';
import { parseSections } from '../../../dental/sections';
import { normalizeType } from '../../../utils/cases';
import { SECTION_KEYS, splitSoap } from './soapSections';

// Same colours as the editor's SOAP blocks (getSectionColor in QuickSOAP) and the record type colours.
export const SOAP_SECTIONS = {
    subjective: { label: 'Subjective', short: 'S', accent: '#3b82f6' },
    objective: { label: 'Objective', short: 'O', accent: '#10b981' },
    assessment: { label: 'Assessment', short: 'A', accent: '#f59e0b' },
    plan: { label: 'Plan', short: 'P', accent: '#ef4444' },
};

export const TYPE_ACCENTS = { soap: '#3b82f6', summary: '#10b981', callback: '#f59e0b', dental: '#8b5cf6' };

const FULL_LABELS = { soap: 'Full SOAP', summary: 'Full summary', callback: 'Full callback', dental: 'Full dental record' };

const slug = (s, i) => `${String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section'}-${i}`;

// Summary and callback: one section per heading the record already has, body only, same cleanup as Copy all.
const headedSections = (text, type) => {
    const groups = [];
    toBlocks(text, type).forEach((b) => {
        if (b.kind === 'heading' || b.kind === 'section') groups.push({ heading: b.text, parts: [] });
        else if (b.kind === 'text' && groups.length) groups[groups.length - 1].parts.push(b.text);
    });
    const accent = TYPE_ACCENTS[type];
    return groups
        .filter((g) => g.parts.length)
        .map((g, i) => ({
            key: slug(g.heading, i),
            label: g.heading,
            short: g.heading.charAt(0).toUpperCase(),
            accent,
            text: toPlainText(g.parts.join('\n\n'), type),
        }));
};

// { recordType, sections: [{ key, label, short, text, accent }], full: { key: 'full', label, text } }
// Text is exactly what the PetWise editor and Cases page copy; nothing clinical is rewritten.
export function formatRecord(record) {
    const type = normalizeType(record?.recordType);
    const text = record?.reportText || '';
    if (type === 'dental') {
        const sections = parseSections(text)
            .filter((s) => s.heading && s.body.trim())
            .map((s, i) => ({ key: slug(s.heading, i), label: s.heading, short: s.heading.charAt(0).toUpperCase(), accent: TYPE_ACCENTS.dental, text: s.body }));
        return { recordType: type, sections, full: { key: 'full', label: FULL_LABELS.dental, text } };
    }
    if (type === 'soap') {
        const { sections: bodies } = splitSoap(text);
        const sections = SECTION_KEYS.map((key) => ({
            key,
            ...SOAP_SECTIONS[key],
            text: bodies[key] ? toPlainText(bodies[key], 'soap') : '',
        }));
        return { recordType: type, sections, full: { key: 'full', label: FULL_LABELS.soap, text: toPlainText(text, 'soap') } };
    }
    const sections = headedSections(text, type);
    return {
        recordType: type,
        sections: sections.length >= 2 ? sections : [],
        full: { key: 'full', label: FULL_LABELS[type] || 'Full record', text: toPlainText(text, type) },
    };
}
