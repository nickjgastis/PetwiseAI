// Read-only: reports whether the columns and tables the SmartPaste widget needs exist.
// Run: node server/scripts/check-smartpaste-migration.js
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.REACT_APP_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const probe = async (label, table, column) => {
    const { error } = await supabase.from(table).select(column).limit(1);
    console.log(`${error ? 'MISSING' : 'ok     '} ${label}${error ? `  (${error.code}: ${error.message})` : ''}`);
    return !error;
};

(async () => {
    const results = [
        await probe('cases table', 'cases', 'id'),
        await probe('saved_reports.case_id (018)', 'saved_reports', 'case_id'),
        await probe('saved_reports.updated_at (003)', 'saved_reports', 'updated_at'),
        await probe('users.seen_announcements (020)', 'users', 'seen_announcements'),
    ];
    const prefs = await probe('users.preferences (021)', 'users', 'preferences');
    if (results.includes(false)) console.log('\nA migration before 021 is missing. Do not apply 021 until that is resolved.');
    else if (!prefs) console.log('\nReady for 021. Run migrations/021_user_preferences.sql in the SQL editor.');
    else console.log('\n021 column present. Check set_user_preferences exists with the read-only query at the top of 021.');
})();
