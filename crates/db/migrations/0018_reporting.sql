CREATE TABLE DashboardSubscription (
 dashboardId TEXT NOT NULL REFERENCES Dashboard(id) ON DELETE CASCADE,
 userId TEXT NOT NULL REFERENCES User(id) ON DELETE CASCADE,
 cadence TEXT NOT NULL CHECK(cadence IN ('daily','weekly')),
 nextAt INTEGER NOT NULL,
 PRIMARY KEY (dashboardId,userId)
);
CREATE INDEX DashboardSubscription_due ON DashboardSubscription(nextAt);
CREATE TABLE DashboardDigest (
 dashboardId TEXT NOT NULL REFERENCES Dashboard(id) ON DELETE CASCADE,
 userId TEXT NOT NULL REFERENCES User(id) ON DELETE CASCADE,
 dueAt INTEGER NOT NULL,
 notificationId TEXT REFERENCES Notification(id) ON DELETE SET NULL,
 PRIMARY KEY (dashboardId,userId,dueAt)
);
ALTER TABLE CustomerRequest ADD COLUMN updatesEnabled INTEGER NOT NULL DEFAULT 1 CHECK(updatesEnabled IN (0,1));
CREATE INDEX CustomerRequest_demand ON CustomerRequest(customerId,archivedAt,status,priority);
CREATE TRIGGER Dashboard_member_removed AFTER DELETE ON Membership BEGIN
 DELETE FROM DashboardSubscription WHERE userId=OLD.userId AND dashboardId IN (SELECT id FROM Dashboard WHERE teamId=OLD.teamId);
END;
CREATE TRIGGER InsightReport_removed AFTER DELETE ON InsightReport BEGIN
 DELETE FROM DashboardWidget WHERE insightReportId=OLD.id;
END;
