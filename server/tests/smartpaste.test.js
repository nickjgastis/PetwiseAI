// Run: node --test server/tests
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeSupabase } = require('./fakeSupabase');
const { preferences, recent, record, caseRecords, validatePatch } = require('../routes/smartpaste');
const fixtures = require('../routes/smartpasteFixtures');

const ME = 'auth0|me';
const OTHER = 'auth0|other';
const UID = '11111111-1111-4111-8111-111111111111';
const OTHER_UID = '22222222-2222-4222-8222-222222222222';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const users = [
    { id: UID, auth0_user_id: ME, preferences: { smartpaste_auto_launch: false, unrelated: 1 } },
    { id: OTHER_UID, auth0_user_id: OTHER, preferences: {} },
];

const report = (n, over = {}) => ({
    id: id(n),
    user_id: UID,
    case_id: null,
    record_type: 'quicksoap',
    report_name: 'Max - QuickSOAP - Dec 18, 10:00 AM',
    report_text: 'Subjective\nVomiting.',
    created_at: `2026-12-18T10:0${n}:00`,
    updated_at: `2026-12-18T10:0${n}:00+00:00`,
    form_data: {},
    ...over,
});

test('validatePatch only accepts whitelisted keys with valid values', () => {
    assert.equal(validatePatch({ smartpaste_auto_launch: true }), null);
    assert.equal(validatePatch({ smartpaste_mode: 'compact' }), null);
    assert.match(validatePatch({ is_admin: true }), /Unknown/);
    assert.match(validatePatch({ smartpaste_auto_launch: 'yes' }), /Invalid/);
    assert.match(validatePatch({ smartpaste_mode: 'huge' }), /Invalid/);
    assert.ok(validatePatch({}));
    assert.ok(validatePatch([]));
    assert.ok(validatePatch(null));
});

test('preferences read only the caller row', async () => {
    const sb = fakeSupabase({ users });
    const res = await preferences(sb, ME, {});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, { smartpaste_auto_launch: false, unrelated: 1 });
});

test('preferences write through the atomic RPC, scoped to the caller', async () => {
    const sb = fakeSupabase({ users }, { rpc: { set_user_preferences: ({ p_patch }) => ({ data: { ...users[0].preferences, ...p_patch }, error: null }) } });
    const res = await preferences(sb, ME, { patch: { smartpaste_auto_launch: true } });
    assert.equal(res.status, 200);
    assert.deepEqual(sb.rpcCalls, [{ name: 'set_user_preferences', args: { p_auth0_user_id: ME, p_patch: { smartpaste_auto_launch: true } } }]);
    assert.equal(res.body.data.unrelated, 1);
});

test('preferences reject bad patches without touching the database', async () => {
    const sb = fakeSupabase({ users });
    const res = await preferences(sb, ME, { patch: { role: 'admin' } });
    assert.equal(res.status, 400);
    assert.equal(sb.rpcCalls.length, 0);
});

test('preferences report PREFS_UNAVAILABLE before migration 021', async () => {
    const read = await preferences(fakeSupabase({ users }, { errors: { 'users.select': { code: '42703' } } }), ME, {});
    assert.equal(read.status, 503);
    assert.equal(read.body.error.code, 'PREFS_UNAVAILABLE');
    const write = await preferences(fakeSupabase({ users }), ME, { patch: { smartpaste_mode: 'compact' } });
    assert.equal(write.status, 503);
    assert.equal(write.body.error.code, 'PREFS_UNAVAILABLE');
});

test('recent returns only the caller records, newest metadata only', async () => {
    const sb = fakeSupabase({
        users,
        cases: [{ id: 'c1', user_id: UID, pet_name: 'Max', title: 'Jordan Lee' }],
        saved_reports: [
            report(1, { case_id: 'c1' }),
            report(2, { user_id: OTHER_UID, report_name: 'Secret - QuickSOAP' }),
            report(3, { record_type: 'generator' }),
            report(4, { report_text: null, form_data: { record_type: 'soap' } }),
            report(5, { record_type: null, report_text: null, form_data: { record_type: 'soap', sent_to_desktop: true, petName: 'Oscar' } }),
            report(6, { record_type: 'dental', report_name: 'Dental - Dec 18' }),
        ],
    });
    const res = await recent(sb, ME, {});
    assert.equal(res.status, 200);
    const rows = res.body.data;
    assert.deepEqual(rows.map((r) => r.id).sort(), [id(1), id(5), id(6)]);
    const max = rows.find((r) => r.id === id(1));
    assert.equal(max.patientName, 'Max');
    assert.equal(max.caseTitle, 'Jordan Lee');
    assert.equal(max.recordType, 'soap');
    assert.equal(max.createdAt, '2026-12-18T10:01:00Z');
    assert.equal('reportText' in max, false);
    const oscar = rows.find((r) => r.id === id(5));
    assert.equal(oscar.generating, true);
    assert.equal(oscar.patientName, 'Oscar');
    assert.equal(rows.find((r) => r.id === id(6)).patientName, '');
    assert.ok(sb.log.every((q) => q.table !== 'saved_reports' || q.filters.some(([k, c, v]) => k === 'eq' && c === 'user_id' && v === UID)));
});

test('recent validates and applies the since cursor', async () => {
    const sb = fakeSupabase({ users, saved_reports: [report(1), report(2)] });
    assert.equal((await recent(sb, ME, { since: "1; drop table users" })).status, 400);
    const res = await recent(sb, ME, { since: '2026-12-18T10:01:00+00:00' });
    assert.deepEqual(res.body.data.map((r) => r.id), [id(2)]);
});

test('case returns the caller records in that case, metadata only', async () => {
    const CASE = '33333333-3333-4333-8333-333333333333';
    const sb = fakeSupabase({
        users,
        cases: [{ id: CASE, user_id: UID, pet_name: 'Max', title: 'Jordan Lee' }],
        saved_reports: [report(1, { case_id: CASE }), report(2, { case_id: CASE, record_type: 'callback' }), report(3), report(4, { case_id: CASE, user_id: OTHER_UID })],
    });
    assert.equal((await caseRecords(sb, ME, { caseId: 'c1; drop' })).status, 400);
    const res = await caseRecords(sb, ME, { caseId: CASE });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((r) => r.id).sort(), [id(1), id(2)]);
    assert.ok(res.body.data.every((r) => !('reportText' in r) && r.caseId === CASE));
});

test('record returns text for the caller and nothing for anyone else', async () => {
    const sb = fakeSupabase({ users, saved_reports: [report(1), report(2, { user_id: OTHER_UID })] });
    assert.equal((await record(sb, ME, { id: 'not-a-uuid' })).status, 400);
    const mine = await record(sb, ME, { id: id(1) });
    assert.equal(mine.body.data.reportText, 'Subjective\nVomiting.');
    const theirs = await record(sb, ME, { id: id(2) });
    assert.equal(theirs.body.data, null);
    const gone = await record(sb, ME, { id: id(9) });
    assert.equal(gone.body.data, null);
});

test('fixtures are off unless explicitly enabled outside production', () => {
    assert.equal(fixtures.fixturesAllowed({}), false);
    assert.equal(fixtures.fixturesAllowed({ SMARTPASTE_FIXTURES: '1' }), true);
    assert.equal(fixtures.fixturesAllowed({ SMARTPASTE_FIXTURES: '1', NODE_ENV: 'production' }), false);
    assert.equal(fixtures.fixturesAllowed({ SMARTPASTE_FIXTURES: '1', VERCEL: '1' }), false);
    assert.equal(fixtures.allowedUser(ME, { SMARTPASTE_FIXTURE_USERS: `${OTHER}, ${ME}` }), true);
    assert.equal(fixtures.allowedUser(ME, { SMARTPASTE_FIXTURE_USERS: '' }), false);
});

test('seeding is idempotent and never touches real records', async () => {
    const real = report(1, { case_id: 'real-case' });
    const sb = fakeSupabase({ users, cases: [{ id: 'real-case', user_id: UID, pet_name: 'Max', title: 'SmartPaste test' }], saved_reports: [real] });
    const first = await fixtures.seed(sb, UID);
    const total = fixtures.FIXTURES.reduce((n, f) => n + f.records.length, 0);
    assert.equal(first.created, total);
    const second = await fixtures.seed(sb, UID);
    assert.equal(second.created, 0);
    assert.equal(sb.db.saved_reports.length, total + 1);
    const draft = sb.db.saved_reports.find((r) => r.form_data?.smartpaste_fixture === `${fixtures.TAG}oscar-draft`);
    assert.equal(draft.record_type, null);

    const cleared = await fixtures.clear(sb, UID);
    assert.equal(cleared.deletedRecords, total);
    assert.deepEqual(sb.db.saved_reports.map((r) => r.id), [real.id]);
    assert.ok(sb.db.cases.some((c) => c.id === 'real-case'), 'a real case with the same title and records left survives');
    assert.equal(sb.db.cases.length, 1);
});

test('clearing only affects the caller', async () => {
    const sb = fakeSupabase({ users, cases: [], saved_reports: [] });
    await fixtures.seed(sb, OTHER_UID);
    const res = await fixtures.clear(sb, UID);
    assert.equal(res.deletedRecords, 0);
    assert.ok(sb.db.saved_reports.length > 0);
});
