import { formatRecord } from '../utils/recordFormatter';
import { toPlainText } from '../../../utils/recordText';

const SOAP = `Subjective
Max is vomiting x 3 days.
- Appetite reduced

Objective
**Weight:** 34.2 kg
T: 39.1 °C

Assessment
Acute gastroenteritis.

Plan
- Maropitant 2 mg/kg PO q24h
- Recheck 48 h`;

describe('formatRecord', () => {
    it('splits SOAP into four sections without headings, in order', () => {
        const f = formatRecord({ recordType: 'quicksoap', reportText: SOAP });
        expect(f.recordType).toBe('soap');
        expect(f.sections.map((s) => s.short)).toEqual(['S', 'O', 'A', 'P']);
        f.sections.forEach((s) => {
            expect(s.text).not.toMatch(/^(Subjective|Objective|Assessment|Plan)\b/);
            expect(s.text.length).toBeGreaterThan(0);
        });
        expect(f.sections[0].text).toContain('Max is vomiting x 3 days.');
        expect(f.sections[3].text).toContain('Recheck 48 h');
    });

    it('cleans markdown the same way the editor Copy all does', () => {
        const f = formatRecord({ recordType: 'soap', reportText: SOAP });
        expect(f.sections[1].text).not.toContain('**');
        expect(f.full.text).toBe(toPlainText(SOAP, 'soap'));
        expect(f.full.label).toBe('Full SOAP');
    });

    it('keeps a missing section as empty so the UI can disable it', () => {
        const f = formatRecord({ recordType: 'soap', reportText: 'Subjective\nVaccines.\n\nPlan\n- DA2PP' });
        const objective = f.sections.find((s) => s.key === 'objective');
        expect(objective.text).toBe('');
        expect(f.sections.find((s) => s.key === 'plan').text).toContain('DA2PP');
    });

    it('formats dental by heading and copies the raw record as Full', () => {
        const text = 'Dental Procedure Summary\nCOHAT under GA.\n\nHome Care\nSoft food for 10 days.';
        const f = formatRecord({ recordType: 'dental', reportText: text });
        expect(f.recordType).toBe('dental');
        expect(f.full.text).toBe(text);
        expect(f.full.label).toBe('Full dental record');
        expect(f.sections.length).toBeGreaterThanOrEqual(1);
        expect(f.sections.every((s) => s.text.trim())).toBe(true);
    });

    it('offers summary sections only when there are at least two headings', () => {
        const one = formatRecord({ recordType: 'summary', reportText: 'Visit Summary\nMax came in today.' });
        expect(one.sections).toEqual([]);
        expect(one.full.text).toContain('Max came in today.');
    });

    it('never throws on empty or missing input', () => {
        expect(() => formatRecord(null)).not.toThrow();
        const f = formatRecord({ recordType: 'soap', reportText: '' });
        expect(f.sections.every((s) => s.text === '')).toBe(true);
    });
});
