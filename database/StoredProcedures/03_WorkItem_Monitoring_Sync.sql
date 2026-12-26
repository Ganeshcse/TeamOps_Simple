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

    /* ---- change detection: compare the incoming rows with what is stored, before overwriting it ---- */
    DECLARE @found TABLE (WorkItemId INT PRIMARY KEY);
    INSERT INTO dbo.WorkItemChange (WorkItemId, ChangeType, OldValue, NewValue, ChangedBy, ChangedDate)
    OUTPUT inserted.WorkItemId INTO @found (WorkItemId)
    SELECT s.WorkItemId, v.ChangeType, v.OldValue, v.NewValue, s.ChangedBy, s.ChangedDate
    FROM @Items s
    JOIN dbo.WorkItem t ON t.WorkItemId = s.WorkItemId
    CROSS APPLY (VALUES
        (N'State',         CAST(t.State AS NVARCHAR(500)),          CAST(s.State AS NVARCHAR(500))),
        (N'AssignedTo',    CAST(t.AssignedToName AS NVARCHAR(500)), CAST(s.AssignedToName AS NVARCHAR(500))),
        (N'StoryPoints',   CONVERT(NVARCHAR(500), CAST(t.StoryPoints AS FLOAT)),   CONVERT(NVARCHAR(500), CAST(s.StoryPoints AS FLOAT))),
        (N'RemainingWork', CONVERT(NVARCHAR(500), CAST(t.RemainingWork AS FLOAT)), CONVERT(NVARCHAR(500), CAST(s.RemainingWork AS FLOAT))),
        (N'TargetDate',    CONVERT(NVARCHAR(500), CAST(t.TargetDate AS DATE), 23), CONVERT(NVARCHAR(500), CAST(s.TargetDate AS DATE), 23)),
        (N'Sprint',        CAST(t.IterationPath AS NVARCHAR(500)),  CAST(s.IterationPath AS NVARCHAR(500))),
        (N'Title',         CAST(t.Title AS NVARCHAR(500)),          CAST(s.Title AS NVARCHAR(500))),
        (N'Parent',        CONVERT(NVARCHAR(500), t.ParentId),      CONVERT(NVARCHAR(500), s.ParentId))
    ) v(ChangeType, OldValue, NewValue)
    WHERE NOT EXISTS (SELECT v.OldValue INTERSECT SELECT v.NewValue);

    /* Anything else that changed the item in Azure DevOps (a discussion comment, description, links, tags ...):
       its last-changed date moved but none of the fields above differ. The previous date is kept in OldValue so the app
       can look up the comments added since then and put their text into NewValue. Any state counts (Closed, Resolved ...). */
    INSERT INTO dbo.WorkItemChange (WorkItemId, ChangeType, OldValue, NewValue, ChangedBy, ChangedDate)
    SELECT s.WorkItemId, N'Updated', CONVERT(NVARCHAR(30), t.ChangedDate, 126), NULL, s.ChangedBy, s.ChangedDate
    FROM @Items s
    JOIN dbo.WorkItem t ON t.WorkItemId = s.WorkItemId
    WHERE s.ChangedDate > t.ChangedDate
      AND NOT EXISTS (SELECT 1 FROM @found f WHERE f.WorkItemId = s.WorkItemId);

    /* New child: not stored yet, its parent is already known (so this is not the first fetch of the whole tree)
       and it was created recently. */
    INSERT INTO dbo.WorkItemChange (WorkItemId, ChangeType, OldValue, NewValue, ChangedBy, ChangedDate)
    SELECT s.WorkItemId, N'Created', NULL, CAST(s.WorkItemType AS NVARCHAR(500)), s.ChangedBy, s.CreatedDate
    FROM @Items s
    WHERE s.ParentId IS NOT NULL
      AND s.CreatedDate >= DATEADD(DAY, -14, SYSUTCDATETIME())
      AND NOT EXISTS (SELECT 1 FROM dbo.WorkItem t WHERE t.WorkItemId = s.WorkItemId)
      AND EXISTS     (SELECT 1 FROM dbo.WorkItem p WHERE p.WorkItemId = s.ParentId);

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

/* ---------- Change feed ---------- */

/* Every item under a monitored item, with the nearest monitored ancestor (or itself) as RootId. */
CREATE OR ALTER VIEW dbo.vw_MonitoredTree
AS
WITH Tree AS
(
    SELECT m.WorkItemId, m.WorkItemId AS RootId, m.AddedOn, 0 AS Depth
    FROM dbo.MonitoredItem m
    UNION ALL
    SELECT w.WorkItemId, t.RootId, t.AddedOn, t.Depth + 1
    FROM Tree t
    JOIN dbo.WorkItem w ON w.ParentId = t.WorkItemId
    WHERE t.Depth < 20
),
Ranked AS
(
    SELECT WorkItemId, RootId, AddedOn, ROW_NUMBER() OVER (PARTITION BY WorkItemId ORDER BY Depth) AS rn
    FROM Tree
)
SELECT WorkItemId, RootId, AddedOn FROM Ranked WHERE rn = 1;
GO

CREATE OR ALTER PROCEDURE dbo.usp_Change_GetFeed
    @Top        INT = 200,
    @UnreadOnly BIT = 0,
    @RootId     INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP (@Top)
        c.ChangeId, c.WorkItemId, w.WorkItemType, w.Title, w.State,
        c.ChangeType, c.OldValue, c.NewValue, c.ChangedBy, c.ChangedDate, c.DetectedOn, c.IsRead,
        r.RootId, rw.WorkItemType AS RootType, rw.Title AS RootTitle
    FROM dbo.WorkItemChange c
    JOIN dbo.vw_MonitoredTree r ON r.WorkItemId = c.WorkItemId
    JOIN dbo.WorkItem w  ON w.WorkItemId  = c.WorkItemId
    JOIN dbo.WorkItem rw ON rw.WorkItemId = r.RootId
    WHERE c.DetectedOn >= r.AddedOn
      AND (c.ChangeType <> N'Created' OR c.ChangedDate >= r.AddedOn)
      AND (@UnreadOnly = 0 OR c.IsRead = 0)
      AND (@RootId IS NULL OR r.RootId = @RootId)
    ORDER BY c.ChangeId DESC;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Change_UnreadByRoot
AS
BEGIN
    SET NOCOUNT ON;
    SELECT r.RootId, COUNT(*) AS Unread
    FROM dbo.WorkItemChange c
    JOIN dbo.vw_MonitoredTree r ON r.WorkItemId = c.WorkItemId
    WHERE c.IsRead = 0
      AND c.DetectedOn >= r.AddedOn
      AND (c.ChangeType <> N'Created' OR c.ChangedDate >= r.AddedOn)
    GROUP BY r.RootId;
END
GO

/* Mark changes as read: all, or only those up to @UpToChangeId, or only those under @RootId. */
CREATE OR ALTER PROCEDURE dbo.usp_Change_MarkRead
    @UpToChangeId BIGINT = NULL,
    @RootId       INT    = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE c SET IsRead = 1
    FROM dbo.WorkItemChange c
    WHERE c.IsRead = 0
      AND (@UpToChangeId IS NULL OR c.ChangeId <= @UpToChangeId)
      AND (@RootId IS NULL OR EXISTS (SELECT 1 FROM dbo.vw_MonitoredTree r WHERE r.WorkItemId = c.WorkItemId AND r.RootId = @RootId));
    SELECT @@ROWCOUNT AS Marked;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Change_Purge
    @Days INT = 120
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.WorkItemChange WHERE DetectedOn < DATEADD(DAY, -@Days, SYSUTCDATETIME());
    SELECT @@ROWCOUNT AS Purged;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_AutoRefresh_Get
AS
BEGIN
    SET NOCOUNT ON;
    SELECT LastRunOn, Success, Message FROM dbo.AutoRefreshState WHERE Id = 1;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_AutoRefresh_Set
    @Success BIT,
    @Message NVARCHAR(500)
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.AutoRefreshState AS t
    USING (SELECT 1 AS Id) AS s ON t.Id = s.Id
    WHEN MATCHED THEN UPDATE SET LastRunOn = SYSUTCDATETIME(), Success = @Success, Message = @Message
    WHEN NOT MATCHED THEN INSERT (Id, LastRunOn, Success, Message) VALUES (1, SYSUTCDATETIME(), @Success, @Message);
END
GO

/* Updates whose comment text has not been looked up yet (NewValue is NULL), for the given items. */
CREATE OR ALTER PROCEDURE dbo.usp_Change_GetPendingUpdates
    @Ids dbo.IntListTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    SELECT c.ChangeId, c.WorkItemId, c.OldValue AS PreviousChangedDate, c.ChangedDate
    FROM dbo.WorkItemChange c
    JOIN @Ids i ON i.Id = c.WorkItemId
    WHERE c.ChangeType = N'Updated' AND c.NewValue IS NULL
    ORDER BY c.ChangeId;
END
GO

/* Stores the looked-up detail of an update. @ChangeType = 'Comment' turns it into a comment entry (NewValue = the text);
   otherwise it stays an 'Update' and NewValue is the list of changed fields ('' = looked up, nothing more is known). */
CREATE OR ALTER PROCEDURE dbo.usp_Change_SetDetail
    @ChangeId   BIGINT,
    @Detail     NVARCHAR(500),
    @ChangedBy  NVARCHAR(200) = NULL,
    @ChangeType NVARCHAR(30)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.WorkItemChange
    SET NewValue = @Detail, ChangedBy = ISNULL(@ChangedBy, ChangedBy), ChangeType = ISNULL(@ChangeType, ChangeType)
    WHERE ChangeId = @ChangeId AND ChangeType = N'Updated';
END
GO

/* Marks exactly the given entries as read or unread. */
CREATE OR ALTER PROCEDURE dbo.usp_Change_SetRead
    @Ids    dbo.BigIntListTvp READONLY,
    @IsRead BIT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE c SET IsRead = @IsRead
    FROM dbo.WorkItemChange c
    JOIN @Ids i ON i.Id = c.ChangeId
    WHERE c.IsRead <> @IsRead;
    SELECT @@ROWCOUNT AS Changed;
END
GO

/* Text search over the monitored items and everything fetched below them (title, id, note, assignee, tags). */
CREATE OR ALTER PROCEDURE dbo.usp_Monitored_Search
    @Text NVARCHAR(200),
    @Top  INT = 3000
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @like NVARCHAR(420) = N'%' + REPLACE(REPLACE(REPLACE(REPLACE(@Text, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[') + N'%';
    SELECT TOP (@Top)
        v.RootId, w.WorkItemId, w.WorkItemType, w.Title, w.State,
        CAST(CASE WHEN w.WorkItemId = v.RootId THEN 1 ELSE 0 END AS BIT) AS IsRoot
    FROM dbo.vw_MonitoredTree v
    JOIN dbo.WorkItem w ON w.WorkItemId = v.WorkItemId
    LEFT JOIN dbo.MonitoredItem m ON m.WorkItemId = w.WorkItemId
    WHERE w.Title LIKE @like ESCAPE N'\'
       OR CAST(w.WorkItemId AS NVARCHAR(20)) LIKE @like ESCAPE N'\'
       OR w.AssignedToName LIKE @like ESCAPE N'\'
       OR w.Tags LIKE @like ESCAPE N'\'
       OR m.Note LIKE @like ESCAPE N'\'
    ORDER BY v.RootId, IsRoot DESC, w.WorkItemId;
END
GO
