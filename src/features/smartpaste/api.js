import { authHeaders } from '../../supabaseClient';

const API_URL = process.env.NODE_ENV === 'production' ? 'https://api.petwise.vet' : 'http://localhost:3001';

// Resolves { data, error } and never throws. error.code '401' means the session is gone.
async function post(path, body = {}, { signal } = {}) {
    try {
        const headers = await authHeaders();
        if (!headers.Authorization) return { data: null, error: { code: '401', message: 'Not authenticated' } };
        const res = await fetch(`${API_URL}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body),
            signal,
        });
        const json = await res.json().catch(() => null);
        if (res.status === 401) return { data: null, error: { code: '401', message: 'Not authenticated' } };
        if (!json || typeof json !== 'object') return { data: null, error: { code: String(res.status), message: `API ${res.status}` } };
        return { data: json.data ?? null, error: json.error || null };
    } catch (err) {
        if (err?.name === 'AbortError') return { data: null, error: { code: 'ABORTED', message: 'Aborted' } };
        return { data: null, error: { code: 'NETWORK', message: 'Network error' } };
    }
}

export const fetchPreferences = () => post('/api/db/preferences');

export const savePreferences = (patch) => post('/api/db/preferences', { patch });

export const fetchRecent = ({ since, signal } = {}) => post('/api/db/smartpaste/recent', since ? { since } : {}, { signal });

export const fetchRecord = (id, { signal } = {}) => post('/api/db/smartpaste/record', { id }, { signal });

export const fetchCase = (caseId, { signal } = {}) => post('/api/db/smartpaste/case', { caseId }, { signal });

export const seedFixtures = () => post('/api/dev/smartpaste-fixtures/seed');

export const clearFixtures = () => post('/api/dev/smartpaste-fixtures/clear');
