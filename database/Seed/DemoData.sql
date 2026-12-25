/* =====================================================================
   OPTIONAL demo data - lets you explore the UI without Azure DevOps.
   Creates "Demo Team" with a sprint that is running right now (dates are
   relative to today) and work items 9000001+ that trigger every highlight.
   Remove again with RemoveDemoData.sql.   Re-runnable.
   ===================================================================== */
USE [TeamOpsSimple];
GO
SET NOCOUNT ON;

-- clean previous demo rows first
DELETE FROM dbo.MonitoredItem WHERE WorkItemId >= 9000000;
DELETE FROM dbo.WorkItem      WHERE WorkItemId >= 9000000;
DELETE FROM dbo.Team          WHERE AdoTeamId = '00000000-0000-0000-0000-00000000DE01';
DELETE FROM dbo.Resource      WHERE DisplayName IN (N'Alice Demo', N'Bob Demo', N'Carol Demo');

DECLARE @today DATE = CAST(SYSDATETIME() AS DATE);
-- 1900-01-01 was a Monday
DECLARE @monday DATE = DATEADD(DAY, -(DATEDIFF(DAY, '19000101', @today) % 7), @today);
DECLARE @start  DATE = DATEADD(DAY, -7, @monday);       -- sprint started last Monday
DECLARE @finish DATE = DATEADD(DAY, 11, @start);        -- ... and ends Friday of this week (10 working days)
DECLARE @iter   NVARCHAR(500) = N'Demo\Demo Sprint';
DECLARE @area   NVARCHAR(500) = N'Demo\Alpha';

INSERT dbo.Team (AdoTeamId, Name, ProjectName) VALUES ('00000000-0000-0000-0000-00000000DE01', N'Demo Team', N'Demo');
DECLARE @team INT = SCOPE_IDENTITY();
INSERT dbo.TeamAreaPath (TeamId, AreaPath, IncludeChildren) VALUES (@team, @area, 1);
INSERT dbo.Sprint (TeamId, AdoIterationId, Name, IterationPath, StartDate, FinishDate, TimeFrame)
VALUES (@team, '00000000-0000-0000-0000-00000000DE02', N'Demo Sprint', @iter, @start, @finish, N'current');
DECLARE @sprint INT = SCOPE_IDENTITY();

INSERT dbo.Resource (DisplayName) VALUES (N'Alice Demo'), (N'Bob Demo'), (N'Carol Demo');
DECLARE @alice INT = (SELECT ResourceId FROM dbo.Resource WHERE DisplayName = N'Alice Demo');
DECLARE @bob   INT = (SELECT ResourceId FROM dbo.Resource WHERE DisplayName = N'Bob Demo');

-- Alice has 8 of 10 days, Bob has 10 days but 2 adhoc leave days still ahead, Carol has no entry (default = all days)
INSERT dbo.ResourceSprintCapacity (ResourceId, SprintId, AvailableDays, Source) VALUES (@alice, @sprint, 8, N'Manual'), (@bob, @sprint, 10, N'Manual');
INSERT dbo.AdhocLeave (ResourceId, SprintId, LeaveDate, Days, Reason)
SELECT @bob, @sprint, d, 1, N'Demo: sick leave'
FROM (VALUES (CASE WHEN @today < @finish THEN @today ELSE @finish END), (@finish)) v(d)
WHERE d >= @start;
INSERT dbo.AdhocLeave (ResourceId, SprintId, LeaveDate, Days, Reason) VALUES (@alice, @sprint, DATEADD(DAY, 2, @start), 0.5, N'Demo: appointment');

DECLARE @created  DATETIME2 = DATEADD(DAY, -20, SYSUTCDATETIME());
DECLARE @day1     DATETIME2 = CAST(@start AS DATETIME2);
DECLARE @mid      DATETIME2 = DATEADD(HOUR, 10, CAST(DATEADD(DAY, 7, @start) AS DATETIME2));   -- next Monday = after planning days
DECLARE @recent   DATETIME2 = DATEADD(HOUR, -3, SYSUTCDATETIME());
DECLARE @old      DATETIME2 = DATEADD(DAY, -6, SYSUTCDATETIME());

DECLARE @items dbo.WorkItemTvp;
INSERT @items (WorkItemId, WorkItemType, Title, State, AssignedToName, AreaPath, IterationPath, ParentId, StoryPoints,
               OriginalEstimate, RemainingWork, CompletedWork, Priority, TargetDate, CreatedDate, ChangedDate, ChangedBy)
VALUES
-- hierarchy
(9000001, N'Epic',    N'Demo Epic - Customer onboarding',     N'Active', NULL, @area, N'Demo', NULL,    NULL, NULL, NULL, NULL, 1, NULL,                              @created, @recent, N'Demo PO'),
(9000002, N'Feature', N'Demo Feature - Self-service portal',  N'Active', NULL, @area, N'Demo', 9000001, NULL, NULL, NULL, NULL, 1, DATEADD(DAY, 14, SYSUTCDATETIME()), @created, @recent, N'Demo PO'),
-- Story A: 3 SP, 4 tasks (> SP) and 30h of effort vs 24h budget -> highlights (a) and (b)
(9000010, N'User Story', N'Story A - Login screen',    N'Active', N'Alice Demo', @area, @iter, 9000002, 3, NULL, NULL, NULL, 1, NULL, @created, @recent, N'Alice Demo'),
(9000011, N'Task', N'A1 - UI layout',       N'Closed', N'Alice Demo', @area, @iter, 9000010, NULL, 8, 0, 8,  1, NULL, @created, @old,    N'Alice Demo'),
(9000012, N'Task', N'A2 - Validation',      N'Active', N'Alice Demo', @area, @iter, 9000010, NULL, 6, 4, 4,  1, NULL, @created, @old,    N'Alice Demo'),
(9000013, N'Task', N'A3 - API integration', N'To Do',  N'Alice Demo', @area, @iter, 9000010, NULL, 8, 8, 0,  2, NULL, @created, @recent, N'Alice Demo'),
(9000014, N'Task', N'A4 - Unit tests',      N'To Do',  N'Alice Demo', @area, @iter, 9000010, NULL, 4, 4, 0,  2, NULL, @created, @recent, N'Alice Demo'),
-- Story B: adhoc (pulled in after day 2), task added mid sprint, Bob has leave -> (c) (d) (e)
(9000020, N'User Story', N'Story B - Password reset', N'New', N'Bob Demo', @area, @iter, 9000002, 5, NULL, NULL, NULL, 1, NULL, @created, @recent, N'Bob Demo'),
(9000021, N'Task', N'B1 - Email template', N'To Do', N'Bob Demo', @area, @iter, 9000020, NULL, 12, 12, 0, 1, NULL, @day1, @recent, N'Bob Demo'),
(9000022, N'Task', N'B2 - Reset endpoint', N'To Do', N'Bob Demo', @area, @iter, 9000020, NULL, 16, 16, 0, 1, NULL, @mid, @recent, N'Bob Demo'),
(9000023, N'Task', N'B3 - Audit logging', N'To Do', NULL,       @area, @iter, 9000020, NULL, 6, 6, 0,  2, NULL, @mid, @recent, NULL),
-- Story C: 2 SP (16h budget) with 18h already logged but still open -> (a)
(9000030, N'User Story', N'Story C - Profile page', N'Active', N'Carol Demo', @area, @iter, 9000002, 2, NULL, NULL, NULL, 2, NULL, @created, @recent, N'Carol Demo'),
(9000031, N'Task', N'C1 - Form',   N'Active', N'Carol Demo', @area, @iter, 9000030, NULL, 10, 2, 10, 1, NULL, @created, @recent, N'Carol Demo'),
(9000032, N'Task', N'C2 - Avatar', N'Closed', N'Carol Demo', @area, @iter, 9000030, NULL, 8, 0, 8,   1, NULL, @created, @old,    N'Carol Demo'),
-- Story D: closed
(9000040, N'User Story', N'Story D - Logout', N'Closed', N'Alice Demo', @area, @iter, 9000002, 1, NULL, NULL, NULL, 2, NULL, @created, @old, N'Alice Demo'),
(9000041, N'Task', N'D1 - Logout action', N'Closed', N'Alice Demo', @area, @iter, 9000040, NULL, 4, 0, 4, 2, NULL, @created, @old, N'Alice Demo'),
-- Story E: no tasks yet, not started -> (c)
(9000050, N'User Story', N'Story E - Notifications', N'New', N'Carol Demo', @area, @iter, 9000002, 2, NULL, NULL, NULL, 3, NULL, @created, @recent, N'Carol Demo');

EXEC dbo.usp_WorkItem_BulkUpsert @Items = @items;

-- revision-derived dates: B and its late tasks were pulled in / linked after the planning window
UPDATE dbo.WorkItem SET SprintEntryDate = @mid,  RevisionsSyncedFor = ChangedDate WHERE WorkItemId = 9000020;
UPDATE dbo.WorkItem SET SprintEntryDate = @day1, RevisionsSyncedFor = ChangedDate WHERE WorkItemId IN (9000010, 9000030, 9000040, 9000050);
UPDATE dbo.WorkItem SET AssignedDate = @recent,  RevisionsSyncedFor = ChangedDate WHERE WorkItemId = 9000013;     -- newly assigned task
UPDATE dbo.WorkItem SET ParentLinkedDate = @mid, RevisionsSyncedFor = ChangedDate WHERE WorkItemId IN (9000022, 9000023);

EXEC dbo.usp_Monitored_Add @WorkItemId = 9000002, @Note = N'Demo: watched feature';
PRINT 'Demo data created. Team "Demo Team" / sprint "Demo Sprint".';
GO
