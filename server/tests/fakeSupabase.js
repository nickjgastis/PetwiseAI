// Minimal in-memory stand-in for the supabase-js query builder, covering what the SmartPaste routes use.
const crypto = require('crypto');

const field = (row, path) => {
    const m = /^(\w+)->>(\w+)$/.exec(path);
    if (!m) return row[path];
    const v = row[m[1]]?.[m[2]];
    return v == null ? null : String(v);
};

const project = (row, select) => {
    if (!select || select === '*') return { ...row };
    const out = {};
    select.split(',').map((s) => s.trim()).forEach((part) => {
        const [alias, path] = part.includes(':') ? part.split(':') : [part, part];
        out[alias] = field(row, path) ?? null;
    });
    return out;
};

function fakeSupabase(tables = {}, { rpc = {}, errors = {} } = {}) {
    const db = Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, rows.map((r) => ({ ...r }))]));
    const log = [];

    const from = (table) => {
        db[table] = db[table] || [];
        const q = { table, op: 'select', filters: [], select: '*', limit: null, values: null };
        const match = (row) =>
            q.filters.every(([kind, col, val]) => {
                const v = field(row, col);
                if (kind === 'eq') return v === val || String(v) === String(val);
                if (kind === 'gt') return v != null && v > val;
                if (kind === 'in') return val.includes(v);
                if (kind === 'like') return typeof v === 'string' && v.startsWith(val.replace(/%$/, ''));
                return true;
            });
        const run = (single) => {
            log.push({ ...q, filters: q.filters.slice() });
            const err = errors[`${table}.${q.op}`];
            if (err) return { data: null, error: err };
            if (q.op === 'insert') {
                const inserted = q.values.map((v) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...v }));
                db[table].push(...inserted);
                const data = inserted.map((r) => project(r, q.select));
                return { data: single ? data[0] : data, error: null };
            }
            if (q.op === 'delete') {
                const before = db[table].length;
                db[table] = db[table].filter((r) => !match(r));
                return { data: null, error: null, count: before - db[table].length };
            }
            let rows = db[table].filter(match).map((r) => project(r, q.select));
            if (q.limit != null) rows = rows.slice(0, q.limit);
            return { data: single ? rows[0] || null : rows, error: null };
        };
        const b = {
            select(cols) {
                q.select = cols;
                return b;
            },
            insert(values) {
                q.op = 'insert';
                q.values = values;
                q.select = '*';
                return b;
            },
            delete() {
                q.op = 'delete';
                return b;
            },
            eq: (c, v) => (q.filters.push(['eq', c, v]), b),
            gt: (c, v) => (q.filters.push(['gt', c, v]), b),
            in: (c, v) => (q.filters.push(['in', c, v]), b),
            like: (c, v) => (q.filters.push(['like', c, v]), b),
            order: () => b,
            limit: (n) => ((q.limit = n), b),
            maybeSingle: () => Promise.resolve(run(true)),
            single: () => Promise.resolve(run(true)),
            then: (res, rej) => Promise.resolve(run(false)).then(res, rej),
        };
        return b;
    };

    const rpcCalls = [];
    return {
        db,
        log,
        rpcCalls,
        from,
        rpc: (name, args) => {
            rpcCalls.push({ name, args });
            const fn = rpc[name];
            return Promise.resolve(fn ? fn(args, db) : { data: null, error: { code: 'PGRST202', message: 'not found' } });
        },
    };
}

module.exports = { fakeSupabase };
