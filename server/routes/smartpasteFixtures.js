// Development-only synthetic records for testing the SmartPaste widget. Mounted only when fixturesAllowed()
// and only for accounts listed in SMARTPASTE_FIXTURE_USERS. The local API talks to the real database, so seeding
// is idempotent (stable keys in form_data.smartpaste_fixture) and clearing only ever touches tagged rows.
const express = require('express');

const TAG = 'v1:';
const CASE_TITLE = 'SmartPaste test';

const fixturesAllowed = (env = process.env) =>
    env.NODE_ENV !== 'production' && env.VERCEL !== '1' && env.SMARTPASTE_FIXTURES === '1';

const allowedUser = (sub, env = process.env) =>
    String(env.SMARTPASTE_FIXTURE_USERS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .includes(sub);

const SOAP_MAX_DOG = `Subjective
Max is a 7-year-old male neutered Labrador Retriever presented for vomiting x 3 days.
- Vomiting 2-3 times daily, food and bile, last episode this morning
- Appetite reduced to about 50% of normal; drinking normally
- No diarrhea; last bowel movement yesterday, normal
- Possible access to garbage on the weekend per owner (Jordan Lee)

Objective
Weight: 34.2 kg (previous 35.0 kg on 2026-09-14)
T: 39.1 °C, HR: 96 bpm, RR: 24 brpm
MM pink and moist, CRT < 2 s
Mild cranial abdominal discomfort on palpation, no masses palpated
**Diagnostics**
- CBC: WBC 14.8 x10^9/L (mild leukocytosis), HCT 48%
- Chemistry: lipase 1,240 U/L (ref 100-750), ALT 62 U/L, BUN 7.1 mmol/L
- Abdominal radiographs: no evidence of obstruction

Assessment
Acute vomiting, most consistent with dietary indiscretion.
Differentials: pancreatitis (elevated lipase), gastroenteritis, foreign body (less likely, radiographs clear).

Plan
- Maropitant 1 mg/kg SC once today (34 mg), then 2 mg/kg PO q24h x 4 days
- Bland diet (low fat) in small frequent meals x 5-7 days
- Recheck in 48 h, or sooner if vomiting continues, lethargy or abdominal pain
- Discussed signs of pancreatitis with owner; estimate provided for spec cPL if no improvement`;

const SUMMARY_MAX_DOG = `Visit Summary
Max came in today because he has been vomiting for three days. His exam and bloodwork suggest an upset stomach, most likely from eating something from the garbage.

Treatment Today
Max received an anti-nausea injection. We are sending home anti-nausea tablets for the next 4 days.

At Home
Feed small, low fat meals 4 times a day for 5 to 7 days. Make sure fresh water is always available.

When To Call Us
Call us if Max vomits more than twice in a day, stops eating, seems painful or very tired.`;

const CALLBACK_MAX_DOG = `Callback Notes
Spoke with Jordan Lee on 2026-12-17 at 4:10 PM.

Update
Max has not vomited since the injection. Eating about 75% of normal on the bland diet. Normal energy.

Plan
Continue maropitant 34 mg PO q24h for 2 more days. Transition back to regular food over 3 days.
Recheck only if signs return.`;

const SOAP_MAX_CAT = `Subjective
Max is a 12-year-old female spayed Domestic Shorthair (owner Priya Shah) presented for weight loss and increased thirst over 2 months.
Eating well, possibly more than usual. Urinating larger clumps.

Objective
Weight: 3.9 kg (previous 4.6 kg on 2026-06-02), BCS 4/9
T: 38.6 °C, HR: 220 bpm, RR: 32 brpm
Palpable left thyroid nodule, approx 5 mm
**Diagnostics**
- Total T4: 78 nmol/L (ref 10-55)
- USG: 1.018
- Systolic BP: 165 mmHg (Doppler, average of 5)

Assessment
Hyperthyroidism. Mild hypertension, likely secondary.
Monitor kidney values once euthyroid.

Plan
- Methimazole 2.5 mg PO q12h
- Recheck T4, chemistry and BP in 3 weeks
- Discussed radioiodine therapy as a curative option`;

const DENTAL_LUNA = `Dental Procedure Summary
Luna, 5-year-old female spayed Shih Tzu, presented for a COHAT under general anesthesia.

Anesthesia
Premedication: dexmedetomidine 5 mcg/kg IM, methadone 0.2 mg/kg IM
Induction: propofol 2 mg/kg IV to effect; maintained on isoflurane 1.5-2% in oxygen
Duration: 85 minutes. Recovery smooth, extubated at 11:42.

Tooth Findings
106: Class 2 periodontal disease, 4 mm pocket
108: Complicated crown fracture with pulp exposure, extracted
204: Grade 1 mobility, monitor
309: Missing (confirmed on radiograph)

Home Care
Soft food for 10 days. Meloxicam 0.1 mg/kg PO q24h x 4 days with food.
Daily tooth brushing once healed. Recheck in 14 days.`;

const SOAP_NO_OBJECTIVE = `Subjective
Bella is a 3-year-old female spayed Beagle presented for annual vaccines. Owner reports no concerns.

Assessment
Healthy adult dog.

Plan
- DA2PP and rabies vaccines administered SC
- Heartworm and fecal tests next visit
- Next wellness exam in 12 months`;

const SOAP_UNNAMED = `Subjective
Walk-in for a nail trim and ear check. History not available.

Objective
Bilateral ears mildly erythematous with brown waxy debris. Otic cytology: 3-5 yeast/hpf.

Assessment
Mild Malassezia otitis externa.

Plan
- Ear cleanser q24h x 7 days, then twice weekly
- Recheck cytology in 2 weeks`;

const FIXTURES = [
    { key: 'max-dog', petName: 'Max', records: [
        { key: 'max-dog-soap', type: 'soap', text: SOAP_MAX_DOG },
        { key: 'max-dog-summary', type: 'summary', text: SUMMARY_MAX_DOG },
        { key: 'max-dog-callback', type: 'callback', text: CALLBACK_MAX_DOG },
    ] },
    { key: 'max-cat', petName: 'Max', records: [{ key: 'max-cat-soap', type: 'soap', text: SOAP_MAX_CAT, fromMobile: true }] },
    { key: 'luna', petName: 'Luna', records: [{ key: 'luna-dental', type: 'dental', text: DENTAL_LUNA }] },
    { key: 'bella', petName: 'Bella', records: [{ key: 'bella-soap', type: 'soap', text: SOAP_NO_OBJECTIVE }] },
    { key: 'unnamed', petName: null, records: [{ key: 'unnamed-soap', type: 'soap', text: SOAP_UNNAMED }] },
    // A phone draft still "generating". record_type stays NULL so Dashboard's draft poller (which filters on
    // record_type) never tries to generate it; the widget reads form_data.record_type.
    { key: 'oscar', petName: 'Oscar', records: [{ key: 'oscar-draft', type: null, formType: 'soap', text: null, draft: true }] },
];

const NAME_LABELS = { soap: 'QuickSOAP', summary: 'Summary', callback: 'Callback', dental: 'Dental' };

async function userUuid(supabase, sub) {
    const { data, error } = await supabase.from('users').select('id').eq('auth0_user_id', sub).maybeSingle();
    if (error) throw error;
    return data?.id || null;
}

async function taggedRows(supabase, uid) {
    const { data, error } = await supabase
        .from('saved_reports')
        .select('id, case_id, tag:form_data->>smartpaste_fixture')
        .eq('user_id', uid)
        .like('form_data->>smartpaste_fixture', `${TAG}%`);
    if (error) throw error;
    return (data || []).filter((r) => typeof r.tag === 'string' && r.tag.startsWith(TAG));
}

async function seed(supabase, uid) {
    const existing = await taggedRows(supabase, uid);
    const have = new Map(existing.map((r) => [r.tag, r]));
    let created = 0;
    for (const fixture of FIXTURES) {
        const missing = fixture.records.filter((r) => !have.has(TAG + r.key));
        if (!missing.length) continue;
        let caseId = fixture.records.map((r) => have.get(TAG + r.key)?.case_id).find(Boolean) || null;
        if (!caseId) {
            const { data: c, error } = await supabase
                .from('cases')
                .insert([{ user_id: uid, pet_name: fixture.petName, title: CASE_TITLE }])
                .select('id')
                .single();
            if (error) throw error;
            caseId = c.id;
        }
        for (const r of missing) {
            const type = r.type || r.formType;
            const when = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
            const row = {
                user_id: uid,
                case_id: caseId,
                record_type: r.type,
                report_name: r.draft ? null : `${fixture.petName || `${NAME_LABELS[type]} Mobile`} - ${NAME_LABELS[type]} - ${when}`,
                report_text: r.text,
                form_data: {
                    smartpaste_fixture: TAG + r.key,
                    record_type: type,
                    petName: fixture.petName,
                    ...(r.fromMobile ? { from_mobile: true, generated_at: new Date().toISOString() } : {}),
                    ...(r.draft ? { sent_to_desktop: true, sent_to_desktop_at: new Date().toISOString() } : {}),
                },
            };
            const { error } = await supabase.from('saved_reports').insert([row]);
            if (error) throw error;
            created += 1;
        }
    }
    return { created, existing: existing.length };
}

async function clear(supabase, uid) {
    const rows = await taggedRows(supabase, uid);
    let deletedRecords = 0;
    for (const r of rows) {
        const { error } = await supabase.from('saved_reports').delete().eq('user_id', uid).eq('id', r.id);
        if (error) throw error;
        deletedRecords += 1;
    }
    let deletedCases = 0;
    const caseIds = [...new Set(rows.map((r) => r.case_id).filter(Boolean))];
    for (const id of caseIds) {
        const { data: c, error } = await supabase.from('cases').select('id, title').eq('user_id', uid).eq('id', id).maybeSingle();
        if (error) throw error;
        if (!c || c.title !== CASE_TITLE) continue;
        const { data: left, error: leftError } = await supabase.from('saved_reports').select('id').eq('user_id', uid).eq('case_id', id).limit(1);
        if (leftError) throw leftError;
        if (left && left.length) continue;
        const { error: delError } = await supabase.from('cases').delete().eq('user_id', uid).eq('id', id);
        if (delError) throw delError;
        deletedCases += 1;
    }
    return { deletedRecords, deletedCases };
}

function createRouter(requireUser) {
    const router = express.Router();
    const handle = (fn) => async (req, res) => {
        if (!fixturesAllowed() || !allowedUser(req.auth0Sub)) {
            return res.status(403).json({ data: null, error: { message: 'Fixtures are not enabled for this account', code: '403' } });
        }
        try {
            const supabase = req.app.locals.supabase;
            const uid = await userUuid(supabase, req.auth0Sub);
            if (!uid) return res.status(404).json({ data: null, error: { message: 'User not found', code: '404' } });
            return res.json({ data: await fn(supabase, uid), error: null });
        } catch (err) {
            console.error('[smartpaste fixtures]', err.message || err);
            return res.status(500).json({ data: null, error: { message: 'Fixture operation failed', code: '500' } });
        }
    };
    router.post('/seed', requireUser, handle(seed));
    router.post('/clear', requireUser, handle(clear));
    return router;
}

module.exports = { createRouter, fixturesAllowed, allowedUser, seed, clear, FIXTURES, TAG, CASE_TITLE };
