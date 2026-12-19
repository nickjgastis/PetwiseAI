// SmartPaste widget routes, mounted on the /api/db router (requireUser already ran: req.auth0Sub is the caller).
// Handlers take (supabase, sub, body) and return { status, body } so they can be tested without Express.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const MODES = new Set(['expanded', 'compact', 'minimized']);
const PREF_TYPES = {
    smartpaste_auto_launch: (v) => typeof v === 'boolean',
    smartpaste_mode: (v) => MODES.has(v),
};
// Postgres undefined column / function, and PostgREST's "function not found": migration 021 not applied yet.
const MISSING = new Set(['42703', '42883', 'PGRST202', 'PGRST204']);
const MAX_RECENT = 60;
const MAX_CASE = 30;
const TYPES = new Set(['soap', 'summary', 'callback', 'dental']);
const TYPE_ONLY = /^(quicksoap|soap|summary|callback|dental)( mobile)?$/i;

const ok = (data) => ({ status: 200, body: { data, error: null } });
const bad = (status, message, code = String(status)) => ({ status, body: { data: null, error: { message, code } } });
const unavailable = () => bad(503, 'Preferences are not available yet', 'PREFS_UNAVAILABLE');

async function userUuid(supabase, sub) {
    const { data, error } = await supabase.from('users').select('id').eq('auth0_user_id', sub).maybeSingle();
    if (error) throw error;
    return data?.id || null;
}

function validatePatch(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return 'patch must be an object';
    const keys = Object.keys(patch);
    if (!keys.length) return 'patch is empty';
    for (const k of keys) {
        if (!PREF_TYPES[k]) return `Unknown preference ${k}`;
        if (!PREF_TYPES[k](patch[k])) return `Invalid value for ${k}`;
    }
    return null;
}

async function preferences(supabase, sub, body = {}) {
    if (body.patch === undefined) {
        const { data, error } = await supabase.from('users').select('preferences').eq('auth0_user_id', sub).maybeSingle();
        if (error) return MISSING.has(error.code) ? unavailable() : bad(500, 'Query failed');
        return ok(data?.preferences || {});
    }
    const invalid = validatePatch(body.patch);
    if (invalid) return bad(400, invalid);
    const { data, error } = await supabase.rpc('set_user_preferences', { p_auth0_user_id: sub, p_patch: body.patch });
    if (error) return MISSING.has(error.code) ? unavailable() : bad(500, 'Update failed');
    return ok(data || {});
}

const nameFromReportName = (name) => {
    const first = String(name || '').split(' - ')[0].trim();
    return first && !TYPE_ONLY.test(first) ? first : '';
};

// saved_reports.created_at has no zone but is UTC.
const utc = (d) => (typeof d === 'string' && !/(Z|[+-]\d{2}(:?\d{2})?)$/.test(d) ? `${d}Z` : d);

const COLUMNS = [
    'id',
    'case_id',
    'record_type',
    'report_name',
    'report_text',
    'created_at',
    'updated_at',
    'pet_name:form_data->>petName',
    'form_type:form_data->>record_type',
    'sent_to_desktop:form_data->>sent_to_desktop',
    'from_mobile:form_data->>from_mobile',
].join(',');

const recordType = (row) => {
    const t = row.record_type || row.form_type || 'soap';
    return t === 'quicksoap' ? 'soap' : t;
};

const shape = (row, cases, withText) => {
    const c = (row.case_id && cases.get(row.case_id)) || null;
    const hasText = !!(row.report_text && row.report_text.trim());
    const out = {
        id: row.id,
        caseId: row.case_id || null,
        recordType: recordType(row),
        reportName: row.report_name || '',
        patientName: c?.pet_name || row.pet_name || nameFromReportName(row.report_name) || '',
        caseTitle: c?.title || '',
        createdAt: utc(row.created_at),
        updatedAt: row.updated_at || row.created_at,
        hasText,
        generating: !hasText && row.sent_to_desktop === 'true',
        fromMobile: row.from_mobile === 'true',
    };
    if (withText) out.reportText = row.report_text || '';
    return out;
};

// Phone drafts waiting for a desktop are shown as generating; local phone drafts and PetSOAP never are.
const visible = (row) => TYPES.has(recordType(row)) && (!!(row.report_text && row.report_text.trim()) || row.sent_to_desktop === 'true');

async function casesFor(supabase, uid, rows) {
    const ids = [...new Set(rows.map((r) => r.case_id).filter(Boolean))];
    if (!ids.length) return new Map();
    const { data, error } = await supabase.from('cases').select('id, pet_name, title').eq('user_id', uid).in('id', ids);
    if (error) throw error;
    return new Map((data || []).map((c) => [c.id, c]));
}

async function recent(supabase, sub, body = {}) {
    const { since } = body;
    if (since != null && (typeof since !== 'string' || !TIMESTAMP.test(since))) return bad(400, 'Invalid since');
    const uid = await userUuid(supabase, sub);
    if (!uid) return ok([]);
    let q = supabase.from('saved_reports').select(COLUMNS).eq('user_id', uid);
    if (since) q = q.gt('updated_at', since);
    const { data, error } = await q.order('updated_at', { ascending: false }).order('id', { ascending: false }).limit(MAX_RECENT + 30);
    if (error) throw error;
    const rows = (data || []).filter(visible).slice(0, MAX_RECENT);
    const cases = await casesFor(supabase, uid, rows);
    return ok(rows.map((r) => shape(r, cases, false)));
}

async function record(supabase, sub, body = {}) {
    if (typeof body.id !== 'string' || !UUID.test(body.id)) return bad(400, 'Invalid id');
    const uid = await userUuid(supabase, sub);
    if (!uid) return ok(null);
    const { data, error } = await supabase.from('saved_reports').select(COLUMNS).eq('user_id', uid).eq('id', body.id).maybeSingle();
    if (error) throw error;
    if (!data || !visible(data)) return ok(null);
    const cases = await casesFor(supabase, uid, [data]);
    return ok(shape(data, cases, true));
}

// Every widget-visible record in one case, metadata only, so the type tabs cover records older than the recent list.
async function caseRecords(supabase, sub, body = {}) {
    if (typeof body.caseId !== 'string' || !UUID.test(body.caseId)) return bad(400, 'Invalid caseId');
    const uid = await userUuid(supabase, sub);
    if (!uid) return ok([]);
    const { data, error } = await supabase
        .from('saved_reports')
        .select(COLUMNS)
        .eq('user_id', uid)
        .eq('case_id', body.caseId)
        .order('updated_at', { ascending: false })
        .limit(MAX_CASE);
    if (error) throw error;
    const rows = (data || []).filter(visible);
    const cases = await casesFor(supabase, uid, rows);
    return ok(rows.map((r) => shape(r, cases, false)));
}

const route = (handler) => async (req, res) => {
    try {
        const { status, body } = await handler(req.app.locals.supabase, req.auth0Sub, req.body || {});
        res.status(status).json(body);
    } catch (err) {
        console.error('[api/db smartpaste]', err.message || err);
        res.status(500).json({ data: null, error: { message: 'Query failed', code: '500' } });
    }
};

function register(router, requireUser) {
    router.post('/preferences', requireUser, route(preferences));
    router.post('/smartpaste/recent', requireUser, route(recent));
    router.post('/smartpaste/record', requireUser, route(record));
    router.post('/smartpaste/case', requireUser, route(caseRecords));
}

module.exports = { register, preferences, recent, record, caseRecords, validatePatch };
