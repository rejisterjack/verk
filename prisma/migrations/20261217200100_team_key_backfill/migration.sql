-- Give every team that has no key one: the first three letters and digits of its slug,
-- upper-cased (the value the app showed until now: `acme-engineering` -> `ACM`), `VRK` when
-- nothing usable is left. Two teams of one workspace can derive the same prefix, so a clash
-- gets a numeric suffix (`ACM`, `ACM2`, ...) instead of failing the unique index.
--
-- Restart-safe: only rows with a NULL key are touched, oldest first, so a run that stopped
-- half way is simply continued by the next one.
DO $$
DECLARE
  t RECORD;
  base TEXT;
  candidate TEXT;
  n INTEGER;
BEGIN
  FOR t IN
    SELECT "id", "slug", "workspaceId"
    FROM "Team"
    WHERE "key" IS NULL
    ORDER BY "createdAt", "id"
  LOOP
    base := upper(substr(regexp_replace(t."slug", '[^a-zA-Z0-9]', '', 'g'), 1, 3));
    IF base IS NULL OR base = '' THEN
      base := 'VRK';
    END IF;

    candidate := base;
    n := 1;
    WHILE EXISTS (
      SELECT 1 FROM "Team"
      WHERE "workspaceId" = t."workspaceId" AND "key" = candidate
    ) OR EXISTS (
      SELECT 1 FROM "TeamKeyAlias"
      WHERE "workspaceId" = t."workspaceId" AND "key" = candidate
    ) LOOP
      n := n + 1;
      candidate := base || n::text;
    END LOOP;

    UPDATE "Team" SET "key" = candidate WHERE "id" = t."id";
  END LOOP;
END $$;