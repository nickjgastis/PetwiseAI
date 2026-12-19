-- Per-account UI preferences (SmartPaste widget). Additive, safe to re-run.
-- Accessed only through the server (/api/db/preferences, service role).

-- Step 1, read-only. Run first. Expect: seen_announcements present, preferences absent;
-- case_id + updated_at present; cases_table not null; no set_user_preferences yet.
select table_name, column_name
from information_schema.columns
where table_schema = 'public'
  and ((table_name = 'users' and column_name in ('preferences', 'seen_announcements'))
    or (table_name = 'saved_reports' and column_name in ('case_id', 'updated_at')));
select to_regclass('public.cases') as cases_table;
select proname from pg_proc where proname = 'set_user_preferences';

-- Step 2. Metadata-only on Postgres 11+ (no table rewrite, existing rows get '{}').
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS preferences jsonb NOT NULL DEFAULT '{}'::jsonb;

-- One atomic merge; keys outside the whitelist are dropped here as well as in the API.
CREATE OR REPLACE FUNCTION public.set_user_preferences(p_auth0_user_id text, p_patch jsonb)
RETURNS jsonb
LANGUAGE sql
SET search_path = public
AS $$
    UPDATE public.users
       SET preferences = COALESCE(preferences, '{}'::jsonb) || (
           SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
             FROM jsonb_each(COALESCE(p_patch, '{}'::jsonb))
            WHERE key IN ('smartpaste_auto_launch', 'smartpaste_mode')
       )
     WHERE auth0_user_id = p_auth0_user_id
 RETURNING preferences;
$$;

REVOKE ALL ON FUNCTION public.set_user_preferences(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_preferences(text, jsonb) TO service_role;
