USE [TeamOpsSimple];
GO

/* ---------------- linked work items ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_WorkItemLink_Upsert
    @SourceId INT,
    @Links    dbo.LinkTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.WorkItemLink AS t
    USING (SELECT @SourceId AS SourceId, TargetId, LinkType FROM @Links) AS s
       ON t.SourceId = s.SourceId AND t.TargetId = s.TargetId AND t.LinkType = s.LinkType
    WHEN MATCHED THEN UPDATE SET FetchedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (SourceId, TargetId, LinkType) VALUES (s.SourceId, s.TargetId, s.LinkType);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_WorkItemLink_GetBySource
    @SourceId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LinkType, l.FetchedOn AS LinkFetchedOn, w.*
    FROM dbo.WorkItemLink l
    JOIN dbo.WorkItem w ON w.WorkItemId = l.TargetId
    WHERE l.SourceId = @SourceId
    ORDER BY l.LinkType, w.WorkItemId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_WorkItemLink_Delete
    @SourceId INT,
    @TargetId INT,
    @LinkType NVARCHAR(100)
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.WorkItemLink WHERE SourceId = @SourceId AND TargetId = @TargetId AND LinkType = @LinkType;
    SELECT @@ROWCOUNT AS Affected;
END
GO

/* ---------------- plans ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Plan_Get
    @WorkItemId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT WorkItemId, TeamId, TargetDate, StartDate, DefaultAllocationPct, UpdatedOn FROM dbo.WorkItemPlan WHERE WorkItemId = @WorkItemId;
    SELECT pr.ResourceId, pr.AllocationPct FROM dbo.WorkItemPlanResource pr WHERE pr.WorkItemId = @WorkItemId;
END
GO

/* Replaces the plan of an item (header + members) in one transaction. */
CREATE OR ALTER PROCEDURE dbo.usp_Plan_Save
    @WorkItemId           INT,
    @TeamId               INT = NULL,
    @TargetDate           DATE = NULL,
    @StartDate            DATE = NULL,
    @DefaultAllocationPct DECIMAL(5,2),
    @Members              dbo.PlanResourceTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRAN;
    MERGE dbo.WorkItemPlan AS t
    USING (SELECT @WorkItemId AS WorkItemId) AS s ON t.WorkItemId = s.WorkItemId
    WHEN MATCHED THEN UPDATE SET TeamId = @TeamId, TargetDate = @TargetDate, StartDate = @StartDate,
                                 DefaultAllocationPct = @DefaultAllocationPct, UpdatedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (WorkItemId, TeamId, TargetDate, StartDate, DefaultAllocationPct)
                          VALUES (@WorkItemId, @TeamId, @TargetDate, @StartDate, @DefaultAllocationPct);

    DELETE FROM dbo.WorkItemPlanResource WHERE WorkItemId = @WorkItemId;
    INSERT dbo.WorkItemPlanResource (WorkItemId, ResourceId, AllocationPct)
    SELECT @WorkItemId, m.ResourceId, m.AllocationPct
    FROM @Members m JOIN dbo.Resource r ON r.ResourceId = m.ResourceId;
    COMMIT;
END
GO

/* Changes only the target date (creates an empty plan when there is none yet). */
CREATE OR ALTER PROCEDURE dbo.usp_Plan_SetTarget
    @WorkItemId INT,
    @TargetDate DATE = NULL,
    @TeamId     INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.WorkItemPlan AS t
    USING (SELECT @WorkItemId AS WorkItemId) AS s ON t.WorkItemId = s.WorkItemId
    WHEN MATCHED THEN UPDATE SET TargetDate = @TargetDate, TeamId = COALESCE(t.TeamId, @TeamId), UpdatedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT (WorkItemId, TeamId, TargetDate) VALUES (@WorkItemId, @TeamId, @TargetDate);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Plan_Delete
    @WorkItemId INT
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.WorkItemPlan WHERE WorkItemId = @WorkItemId;   -- members cascade
    SELECT @@ROWCOUNT AS Affected;
END
GO

/* Headers and members of several plans at once (monitored list). */
CREATE OR ALTER PROCEDURE dbo.usp_Plan_GetForItems
    @Ids dbo.IntListTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SELECT p.WorkItemId, p.TeamId, p.TargetDate, p.StartDate, p.DefaultAllocationPct, p.UpdatedOn
    FROM dbo.WorkItemPlan p JOIN @Ids i ON i.Id = p.WorkItemId;
    SELECT pr.WorkItemId, pr.ResourceId, pr.AllocationPct
    FROM dbo.WorkItemPlanResource pr JOIN @Ids i ON i.Id = pr.WorkItemId;
END
GO

/* ---------------- data the planner needs ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Resource_GetByIds
    @Ids dbo.IntListTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SELECT r.ResourceId, r.DisplayName, r.UniqueName, r.IsActive, r.HoursPerDay
    FROM dbo.Resource r JOIN @Ids i ON i.Id = r.ResourceId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Capacity_GetForResources
    @Ids dbo.IntListTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.ResourceId, c.SprintId, c.AvailableDays
    FROM dbo.ResourceSprintCapacity c JOIN @Ids i ON i.Id = c.ResourceId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Leave_GetForResources
    @Ids  dbo.IntListTvp READONLY,
    @From DATE
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.ResourceId, l.LeaveDate, l.Days
    FROM dbo.AdhocLeave l JOIN @Ids i ON i.Id = l.ResourceId
    WHERE l.LeaveDate >= @From;
END
GO

/* Every sprint of every team (calendar for the planner and for "carried over" checks). */
CREATE OR ALTER PROCEDURE dbo.usp_Sprint_GetAll
AS
BEGIN
    SET NOCOUNT ON;
    SELECT SprintId, TeamId, Name, IterationPath, StartDate, FinishDate, TimeFrame FROM dbo.Sprint;
END
GO

/* All plans with their people (Planned vs Assigned view). */
CREATE OR ALTER PROCEDURE dbo.usp_Plan_GetAll
AS
BEGIN
    SET NOCOUNT ON;
    SELECT WorkItemId, TeamId, TargetDate, StartDate, DefaultAllocationPct, UpdatedOn FROM dbo.WorkItemPlan;
    SELECT WorkItemId, ResourceId, AllocationPct FROM dbo.WorkItemPlanResource;
END
GO
