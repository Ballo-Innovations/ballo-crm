-- E21-18: Postgres row-level security as a second wall behind tenantDb (ADR-005, supersedes
-- E12-09).
--
-- The role the app connects as owns the tables, so by itself it is not held by the policies:
-- that is the role platform lookups use (sign-in, public tokens, jobs that walk every
-- organisation). tenantDb steps down to "ballocrm_tenant" for the length of each transaction
-- (SET LOCAL ROLE) and names its organisation in app.organisation_id; that role owns nothing
-- and cannot bypass the policies, so it sees and writes one organisation's rows only, and
-- nothing at all when no organisation is named.
--
-- Safe for existing data: no row is changed. Enabling the policies does not lock out the owner.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ballocrm_tenant') THEN
    CREATE ROLE ballocrm_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
EXCEPTION
  -- Another database in the same server created it at the same moment.
  WHEN duplicate_object OR unique_violation THEN NULL;
END
$$;

-- The app's own role may step down to it.
DO $$
BEGIN
  EXECUTE format('GRANT ballocrm_tenant TO %I', current_user);
END
$$;

DO $$
DECLARE
  s text := current_schema();
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO ballocrm_tenant', s);
  EXECUTE format(
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %I TO ballocrm_tenant', s);
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %I TO ballocrm_tenant', s);
  -- Tables added by later migrations are reachable too; each still needs its own policy
  -- (prisma/row-level-security.int.test.ts fails for a business table without one).
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ballocrm_tenant',
    s);
  EXECUTE format(
    'ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT USAGE, SELECT ON SEQUENCES TO ballocrm_tenant',
    s);
END
$$;

-- One policy on every business table: a row is visible, and may be written, only for the
-- organisation named in the transaction. With no organisation named the setting is NULL, the
-- comparison is not true, and no row matches.
CREATE OR REPLACE FUNCTION ballocrm_enable_tenant_policy(target regclass) RETURNS void AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s '
    'USING ("organisationId" = current_setting(''app.organisation_id'', true)) '
    'WITH CHECK ("organisationId" = current_setting(''app.organisation_id'', true))',
    target);
END
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.table_schema, c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables b
      ON b.table_schema = c.table_schema AND b.table_name = c.table_name
    WHERE c.table_schema = current_schema()
      AND c.column_name = 'organisationId'
      AND b.table_type = 'BASE TABLE'
  LOOP
    PERFORM ballocrm_enable_tenant_policy(format('%I.%I', t.table_schema, t.table_name)::regclass);
  END LOOP;
END
$$;
