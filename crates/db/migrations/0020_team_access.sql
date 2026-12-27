CREATE TABLE TeamInviteDelegate(
 teamId TEXT NOT NULL REFERENCES Team(id) ON DELETE CASCADE,
 userId TEXT NOT NULL REFERENCES User(id) ON DELETE CASCADE,
 grantedById TEXT REFERENCES User(id) ON DELETE SET NULL,
 createdAt INTEGER NOT NULL,
 PRIMARY KEY(teamId,userId)
);
CREATE TRIGGER TeamInviteDelegate_ended AFTER DELETE ON TeamInviteDelegate BEGIN
 DELETE FROM Invite WHERE teamId=OLD.teamId AND invitedById=OLD.userId AND acceptedAt IS NULL;
END;
CREATE TRIGGER TeamAccess_removed AFTER DELETE ON Membership BEGIN
 DELETE FROM TeamInviteDelegate WHERE teamId=OLD.teamId AND userId=OLD.userId;
 DELETE FROM Invite WHERE teamId=OLD.teamId AND invitedById=OLD.userId AND acceptedAt IS NULL;
END;
CREATE TRIGGER TeamAccess_role_changed AFTER UPDATE OF role ON Membership WHEN OLD.role<>NEW.role BEGIN
 DELETE FROM TeamInviteDelegate WHERE teamId=OLD.teamId AND userId=OLD.userId;
 DELETE FROM Invite WHERE teamId=OLD.teamId AND invitedById=OLD.userId AND acceptedAt IS NULL;
END;
CREATE TRIGGER TeamAccess_visibility AFTER UPDATE OF isPrivate ON Team WHEN OLD.isPrivate<>NEW.isPrivate BEGIN
 UPDATE TeamHierarchy SET isPrivate=NEW.isPrivate,updatedAt=max(updatedAt+1,NEW.updatedAt) WHERE teamId=NEW.id;
END;
