USE [TeamOpsSimple];
GO

/* ---------------- Work items ---------------- */

/* Upsert a batch of work items fetched from Azure DevOps.
   Revision-derived columns are reset only when the item changed since they were computed. */
CREATE OR ALTER PROCEDURE dbo.usp_WorkItem_BulkUpsert
    @Items dbo.WorkItemTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.WorkItem AS t
    USING @Items AS s ON t.WorkItemId = s.WorkItemId
    WHEN MATCHED THEN UPDATE SET
        WorkItemType = s.WorkItemType, Title = s.Title, State = s.State,
        AssignedToName = s.AssignedToName, AssignedToUnique = s.AssignedToUnique,
        AreaPath = s.AreaPath, IterationPath = s.IterationPath, ParentId = s.ParentId,
        StoryPoints = s.StoryPoints, OriginalEstimate = s.OriginalEstimate,
        RemainingWork = s.RemainingWork, CompletedWork = s.CompletedWork,
        Priority = s.Priority, Tags = s.Tags, StartDate = s.StartDate, TargetDate = s.TargetDate,
        CreatedDate = s.CreatedDate, ChangedDate = s.ChangedDate, ChangedBy = s.ChangedBy,
        StateChangeDate = s.StateChangeDate, ClosedDate = s.ClosedDate,
        SyncedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN INSERT
        (WorkItemId, WorkItemType, Title, State, AssignedToName, AssignedToUnique, AreaPath, IterationPath,
         ParentId, StoryPoints, OriginalEstimate, RemainingWork, CompletedWork, Priority, Tags, StartDate,
         TargetDate, CreatedDate, ChangedDate, ChangedBy, StateChangeDate, ClosedDate)
    VALUES
        (s.WorkItemId, s.WorkItemType, s.Title, s.State, s.AssignedToName, s.AssignedToUnique, s.AreaPath,
         s.IterationPath, s.ParentId, s.StoryPoints, s.OriginalEstimate, s.RemainingWork, s.CompletedWork,
         s.Priority, s.Tags, s.StartDate, s.TargetDate, s.CreatedDate, s.ChangedDate, s.ChangedBy,
         s.StateChangeDate, s.ClosedDate);
    SELECT COUNT(*) AS Upserted FROM @Items;
END
GO

/* Items of a sprint (by iteration path + team area paths) plus child tasks of those items. */
CREATE OR ALTER PROCEDURE dbo.usp_WorkItem_GetBySprint
    @SprintId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @path NVARCHAR(500), @teamId INT;
    SELECT @path = IterationPath, @teamId = TeamId FROM dbo.Sprint WHERE SprintId = @SprintId;

    DECLARE @hasAreas BIT = CASE WHEN EXISTS (SELECT 1 FROM dbo.TeamAreaPath WHERE TeamId = @teamId) THEN 1 ELSE 0 END;

    ;WITH InSprint AS
    (
        SELECT w.WorkItemId, w.WorkItemType
        FROM dbo.WorkItem w
        WHERE w.IterationPath = @path
          AND (@hasAreas = 0 OR EXISTS (
                SELECT 1 FROM dbo.TeamAreaPath a
                WHERE a.TeamId = @teamId
                  AND (w.AreaPath = a.AreaPath OR (a.IncludeChildren = 1 AND w.AreaPath LIKE a.AreaPath + N'\%'))))
    )
    SELECT w.*
    FROM dbo.WorkItem w
    WHERE w.WorkItemId IN (SELECT WorkItemId FROM InSprint)
       OR w.ParentId   IN (SELECT WorkItemId FROM InSprint)
       OR w.WorkItemId IN (SELECT w2.ParentId FROM dbo.WorkItem w2 WHERE w2.WorkItemId IN (SELECT WorkItemId FROM InSprint) AND w2.ParentId IS NOT NULL);
END
GO

/* Selected items by id. */
CREATE OR ALTER PROCEDURE dbo.usp_WorkItem_GetByIds
    @Ids dbo.IntListTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SELECT w.* FROM dbo.WorkItem w JOIN @Ids i ON i.Id = w.WorkItemId;
END
GO

/* Root item and all of its descendants (Epic -> Feature -> Story -> Task). */
CREATE OR ALTER PROCEDURE dbo.usp_WorkItem_GetTree
    @RootId INT
AS
BEGIN
    SET NOCOUNT ON;
    ;WITH Tree AS
    (
        SELECT WorkItemId, 0 AS Depth FROM dbo.WorkItem WHERE WorkItemId = @RootId
        UNION ALL
        SELECT c.WorkItemId, p.Depth + 1
        FROM dbo.WorkItem c JOIN Tree p ON c.ParentId = p.WorkItemId
        WHERE p.Depth < 10
    )
    SELECT w.*, t.Depth
    FROM Tree t JOIN dbo.WorkItem w ON w.WorkItemId = t.WorkItemId
    ORDER BY t.Depth, w.WorkItemId;
END
GO

/* Items whose revision-derived dates are missing or stale (limited to the supplied sprint). */
CREATE OR ALTER PROCEDURE dbo.usp_WorkItem_GetNeedingRevisions
    @SprintId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @path NVARCHAR(500), @teamId INT;
    SELECT @path = IterationPath, @teamId = TeamId FROM dbo.Sprint WHERE SprintId = @SprintId;

    SELECT w.WorkItemId
    FROM dbo.WorkItem w
    WHERE (w.IterationPath = @path
           OR w.ParentId IN (SELECT WorkItemId FROM dbo.WorkItem WHERE IterationPath = @path))
      AND w.WorkItemType NOT IN (N'Epic', N'Feature')
      AND (w.RevisionsSyncedFor IS NULL OR w.RevisionsSyncedFor <> w.ChangedDate);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_WorkItem_SetRevisionInfo
    @WorkItemId       INT,
    @SprintEntryDate  DATETIME2(0),
    @AssignedDate     DATETIME2(0),
    @ParentLinkedDate DATETIME2(0)
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.WorkItem
       SET SprintEntryDate = @SprintEntryDate, AssignedDate = @AssignedDate,
           ParentLinkedDate = @ParentLinkedDate, RevisionsSyncedFor = ChangedDate
     WHERE WorkItemId = @WorkItemId;
END
GO

/* ---------------- Monitored (selected) items ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Monitored_Add
    @WorkItemId INT,
    @Note       NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.MonitoredItem AS t
    USING (SELECT @WorkItemId AS WorkItemId) AS s ON t.WorkItemId = s.WorkItemId
    WHEN MATCHED THEN UPDATE SET Note = COALESCE(@Note, t.Note)
    WHEN NOT MATCHED THEN INSERT (WorkItemId, Note) VALUES (@WorkItemId, @Note);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Monitored_Remove
    @WorkItemId INT
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.MonitoredItem WHERE WorkItemId = @WorkItemId;
    SELECT @@ROWCOUNT AS Affected;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Monitored_GetIds
AS
BEGIN
    SET NOCOUNT ON;
    SELECT WorkItemId, Note, AddedOn FROM dbo.MonitoredItem ORDER BY AddedOn DESC;
END
GO

/* ---------------- Sync log ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_SyncLog_Start
    @Kind   NVARCHAR(40),
    @Target NVARCHAR(200) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT dbo.SyncLog (Kind, Target) VALUES (@Kind, @Target);
    SELECT CAST(SCOPE_IDENTITY() AS INT) AS SyncLogId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_SyncLog_Finish
    @SyncLogId INT,
    @Status    NVARCHAR(20),
    @ItemCount INT = NULL,
    @Message   NVARCHAR(1000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.SyncLog
       SET FinishedOn = SYSUTCDATETIME(), Status = @Status, ItemCount = @ItemCount, Message = @Message
     WHERE SyncLogId = @SyncLogId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_SyncLog_GetRecent
    @Top INT = 20
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (@Top) SyncLogId, Kind, Target, StartedOn, FinishedOn, Status, ItemCount, Message
    FROM dbo.SyncLog ORDER BY SyncLogId DESC;
END
GO
