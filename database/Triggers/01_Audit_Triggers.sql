USE [TeamOpsSimple];
GO

/* Audit trail for capacity and adhoc-leave changes. */

CREATE OR ALTER TRIGGER dbo.trg_AdhocLeave_Audit
ON dbo.AdhocLeave
AFTER INSERT, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    INSERT dbo.AuditLog (TableName, Action, KeyValue, Detail)
    SELECT N'AdhocLeave', N'INSERT', CAST(i.LeaveId AS NVARCHAR(100)),
           CONCAT(N'Resource ', i.ResourceId, N', sprint ', i.SprintId, N', ', CONVERT(NVARCHAR(10), i.LeaveDate, 120), N', ', i.Days, N' day(s)')
    FROM inserted i;

    INSERT dbo.AuditLog (TableName, Action, KeyValue, Detail)
    SELECT N'AdhocLeave', N'DELETE', CAST(d.LeaveId AS NVARCHAR(100)),
           CONCAT(N'Resource ', d.ResourceId, N', sprint ', d.SprintId, N', ', CONVERT(NVARCHAR(10), d.LeaveDate, 120), N', ', d.Days, N' day(s)')
    FROM deleted d;
END
GO

CREATE OR ALTER TRIGGER dbo.trg_ResourceSprintCapacity_Audit
ON dbo.ResourceSprintCapacity
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    INSERT dbo.AuditLog (TableName, Action, KeyValue, Detail)
    SELECT N'ResourceSprintCapacity',
           CASE WHEN EXISTS (SELECT 1 FROM deleted d WHERE d.ResourceId = i.ResourceId AND d.SprintId = i.SprintId)
                THEN N'UPDATE' ELSE N'INSERT' END,
           CONCAT(i.ResourceId, N'/', i.SprintId),
           CONCAT(N'Available days = ', i.AvailableDays, N' (', i.Source, N')')
    FROM inserted i;

    INSERT dbo.AuditLog (TableName, Action, KeyValue, Detail)
    SELECT N'ResourceSprintCapacity', N'DELETE', CONCAT(d.ResourceId, N'/', d.SprintId),
           CONCAT(N'Available days was ', d.AvailableDays)
    FROM deleted d
    WHERE NOT EXISTS (SELECT 1 FROM inserted i WHERE i.ResourceId = d.ResourceId AND i.SprintId = d.SprintId);
END
GO
