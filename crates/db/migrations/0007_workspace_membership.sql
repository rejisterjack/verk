ALTER TABLE WorkspaceMember ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
CREATE TRIGGER WorkspaceMember_role_revision AFTER UPDATE OF role ON WorkspaceMember
WHEN NEW.role <> OLD.role
BEGIN
  UPDATE WorkspaceMember SET revision = OLD.revision + 1 WHERE id = NEW.id;
END;
