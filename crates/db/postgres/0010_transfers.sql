-- Protocol metadata only. A fresh installation has no workspace records.
CREATE TABLE transfer_guard (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    generation bigint NOT NULL DEFAULT 0,
    state text NOT NULL DEFAULT 'live' CHECK (state IN ('live','pending','retired')),
    operation text,
    destination text
);
INSERT INTO transfer_guard DEFAULT VALUES;

-- Every writer, including already-open clients, participates. Locking the
-- singleton also fences transactions whose snapshot predates the handoff.
CREATE FUNCTION check_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT pg_try_advisory_xact_lock_shared(hashtextextended(TG_TABLE_SCHEMA, 2381703)) THEN
        RAISE EXCEPTION 'Workspace transfer in progress' USING ERRCODE = '55000';
    END IF;
    PERFORM FROM transfer_guard WHERE state='live'
      AND generation=coalesce(nullif(current_setting('verk.generation', true),''),'0')::bigint
      FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Workspace moved. Reconnect.' USING ERRCODE = '55000';
    END IF;
    RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
    FOR t IN SELECT tablename FROM pg_tables WHERE schemaname=current_schema()
             AND tablename NOT IN ('transfer_guard','_verk_migrations')
    LOOP
        EXECUTE format('CREATE TRIGGER transfer_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION check_transfer()', t);
    END LOOP;
END $$;
