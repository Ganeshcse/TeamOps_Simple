USE [TeamOpsSimple];
GO

/* ---------------- Resources ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Resource_GetAll
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ResourceId, DisplayName, UniqueName, IsActive, HoursPerDay FROM dbo.Resource ORDER BY DisplayName;
END
GO

/* Members of one team. */
CREATE OR ALTER PROCEDURE dbo.usp_Resource_GetByTeam
    @TeamId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT r.ResourceId, r.DisplayName, r.UniqueName, r.IsActive, r.HoursPerDay
    FROM dbo.Resource r
    JOIN dbo.ResourceTeam rt ON rt.ResourceId = r.ResourceId AND rt.TeamId = @TeamId
    ORDER BY r.DisplayName;
END
GO

/* Resources that do not belong to any team yet. */
CREATE OR ALTER PROCEDURE dbo.usp_Resource_GetUnassigned
AS
BEGIN
    SET NOCOUNT ON;
    SELECT r.ResourceId, r.DisplayName, r.UniqueName, r.IsActive, r.HoursPerDay
    FROM dbo.Resource r
    WHERE NOT EXISTS (SELECT 1 FROM dbo.ResourceTeam rt WHERE rt.ResourceId = r.ResourceId)
    ORDER BY r.DisplayName;
END
GO

/* Creates the resource (or re-activates / returns the existing one) and optionally adds it to a team. */
CREATE OR ALTER PROCEDURE dbo.usp_Resource_Insert
    @DisplayName NVARCHAR(200),
    @UniqueName  NVARCHAR(256) = NULL,
    @TeamId      INT           = NULL,
    @HoursPerDay DECIMAL(4,2)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    IF EXISTS (SELECT 1 FROM dbo.Resource WHERE DisplayName = @DisplayName)
        UPDATE dbo.Resource
           SET IsActive = 1, UniqueName = COALESCE(@UniqueName, UniqueName),
               HoursPerDay = COALESCE(@HoursPerDay, HoursPerDay), UpdatedOn = SYSUTCDATETIME()
         WHERE DisplayName = @DisplayName;
    ELSE
        INSERT dbo.Resource (DisplayName, UniqueName, HoursPerDay) VALUES (@DisplayName, @UniqueName, @HoursPerDay);

    DECLARE @id INT = (SELECT ResourceId FROM dbo.Resource WHERE DisplayName = @DisplayName);

    IF @TeamId IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dbo.ResourceTeam WHERE ResourceId = @id AND TeamId = @TeamId)
        INSERT dbo.ResourceTeam (ResourceId, TeamId) VALUES (@id, @TeamId);

    SELECT ResourceId, DisplayName, UniqueName, IsActive, HoursPerDay FROM dbo.Resource WHERE ResourceId = @id;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Resource_Update
    @ResourceId  INT,
    @DisplayName NVARCHAR(200),
    @UniqueName  NVARCHAR(256) = NULL,
    @IsActive    BIT,
    @HoursPerDay DECIMAL(4,2)  = NULL
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.Resource
       SET DisplayName = @DisplayName, UniqueName = @UniqueName, IsActive = @IsActive,
           HoursPerDay = @HoursPerDay, UpdatedOn = SYSUTCDATETIME()
     WHERE ResourceId = @ResourceId;
    SELECT @@ROWCOUNT AS Affected;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Resource_Delete
    @ResourceId INT
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.Resource WHERE ResourceId = @ResourceId;   -- team links, capacity + leaves cascade
    SELECT @@ROWCOUNT AS Affected;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Resource_AddToTeam
    @ResourceId INT,
    @TeamId     INT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.ResourceTeam WHERE ResourceId = @ResourceId AND TeamId = @TeamId)
        INSERT dbo.ResourceTeam (ResourceId, TeamId) VALUES (@ResourceId, @TeamId);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Resource_RemoveFromTeam
    @ResourceId INT,
    @TeamId     INT
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.ResourceTeam WHERE ResourceId = @ResourceId AND TeamId = @TeamId;
    SELECT @@ROWCOUNT AS Affected;
END
GO

/* Assignees of the synced sprint items that are not members of the sprint's team yet. */
CREATE OR ALTER PROCEDURE dbo.usp_Resource_GetUnregisteredAssignees
    @SprintId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @path NVARCHAR(500), @team INT;
    SELECT @path = IterationPath, @team = TeamId FROM dbo.Sprint WHERE SprintId = @SprintId;

    SELECT w.AssignedToName AS DisplayName, MAX(w.AssignedToUnique) AS UniqueName
    FROM dbo.WorkItem w
    WHERE w.IterationPath = @path
      AND w.AssignedToName IS NOT NULL
      AND NOT EXISTS (SELECT 1
                      FROM dbo.Resource r
                      JOIN dbo.ResourceTeam rt ON rt.ResourceId = r.ResourceId AND rt.TeamId = @team
                      WHERE r.DisplayName = w.AssignedToName)
    GROUP BY w.AssignedToName
    ORDER BY w.AssignedToName;
END
GO

/* Every person seen as an assignee in the synced work items (pool for name verification). */
CREATE OR ALTER PROCEDURE dbo.usp_Directory_GetAssignees
AS
BEGIN
    SET NOCOUNT ON;
    SELECT w.AssignedToName AS DisplayName, MAX(w.AssignedToUnique) AS UniqueName
    FROM dbo.WorkItem w
    WHERE w.AssignedToName IS NOT NULL
    GROUP BY w.AssignedToName
    ORDER BY w.AssignedToName;
END
GO

/* ---------------- Capacity ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Capacity_Upsert
    @ResourceId    INT,
    @SprintId      INT,
    @AvailableDays DECIMAL(5,2),
    @Source        NVARCHAR(20) = N'Manual'
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.ResourceSprintCapacity AS t
    USING (SELECT @ResourceId AS ResourceId, @SprintId AS SprintId) AS s
       ON t.ResourceId = s.ResourceId AND t.SprintId = s.SprintId
    WHEN MATCHED THEN
        UPDATE SET AvailableDays = @AvailableDays, Source = @Source, UpdatedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (ResourceId, SprintId, AvailableDays, Source) VALUES (@ResourceId, @SprintId, @AvailableDays, @Source);
END
GO

/* Bulk import (Excel): unknown names become resources and every name joins the sprint's team. */
CREATE OR ALTER PROCEDURE dbo.usp_Capacity_BulkUpsert
    @SprintId INT,
    @Rows     dbo.CapacityTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @team INT = (SELECT TeamId FROM dbo.Sprint WHERE SprintId = @SprintId);
    BEGIN TRAN;

    INSERT dbo.Resource (DisplayName)
    SELECT r.ResourceName
    FROM @Rows r
    WHERE NOT EXISTS (SELECT 1 FROM dbo.Resource x WHERE x.DisplayName = r.ResourceName);
    DECLARE @created INT = @@ROWCOUNT;

    INSERT dbo.ResourceTeam (ResourceId, TeamId)
    SELECT res.ResourceId, @team
    FROM @Rows r JOIN dbo.Resource res ON res.DisplayName = r.ResourceName
    WHERE @team IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM dbo.ResourceTeam rt WHERE rt.ResourceId = res.ResourceId AND rt.TeamId = @team);

    MERGE dbo.ResourceSprintCapacity AS t
    USING (SELECT res.ResourceId, r.AvailableDays
           FROM @Rows r JOIN dbo.Resource res ON res.DisplayName = r.ResourceName) AS s
       ON t.ResourceId = s.ResourceId AND t.SprintId = @SprintId
    WHEN MATCHED THEN
        UPDATE SET AvailableDays = s.AvailableDays, Source = N'Excel', UpdatedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (ResourceId, SprintId, AvailableDays, Source) VALUES (s.ResourceId, @SprintId, s.AvailableDays, N'Excel');
    DECLARE @upserted INT = @@ROWCOUNT;

    COMMIT;
    SELECT @upserted AS RowsUpserted, @created AS ResourcesCreated;
END
GO

/* Active members of the sprint's team with their capacity entry for the sprint (if any). */
CREATE OR ALTER PROCEDURE dbo.usp_Capacity_GetBySprint
    @SprintId INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @team INT = (SELECT TeamId FROM dbo.Sprint WHERE SprintId = @SprintId);

    SELECT r.ResourceId, r.DisplayName, r.HoursPerDay, c.AvailableDays, c.Source, c.UpdatedOn
    FROM dbo.Resource r
    JOIN dbo.ResourceTeam rt ON rt.ResourceId = r.ResourceId AND rt.TeamId = @team
    LEFT JOIN dbo.ResourceSprintCapacity c ON c.ResourceId = r.ResourceId AND c.SprintId = @SprintId
    WHERE r.IsActive = 1
    ORDER BY r.DisplayName;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Capacity_Delete
    @ResourceId INT,
    @SprintId   INT
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.ResourceSprintCapacity WHERE ResourceId = @ResourceId AND SprintId = @SprintId;
    SELECT @@ROWCOUNT AS Affected;
END
GO

/* ---------------- Public holidays (apply to everybody) ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Holiday_GetAll
AS
BEGIN
    SET NOCOUNT ON;
    SELECT HolidayDate, Name FROM dbo.PublicHoliday ORDER BY HolidayDate;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Holiday_Upsert
    @HolidayDate DATE,
    @Name        NVARCHAR(200)
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.PublicHoliday AS t
    USING (SELECT @HolidayDate AS HolidayDate) AS s ON t.HolidayDate = s.HolidayDate
    WHEN MATCHED THEN UPDATE SET Name = @Name
    WHEN NOT MATCHED THEN INSERT (HolidayDate, Name) VALUES (@HolidayDate, @Name);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Holiday_Delete
    @HolidayDate DATE
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.PublicHoliday WHERE HolidayDate = @HolidayDate;
    SELECT @@ROWCOUNT AS Affected;
END
GO

/* ---------------- Adhoc leaves ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Leave_Insert
    @ResourceId INT,
    @SprintId   INT,
    @LeaveDate  DATE,
    @Days       DECIMAL(3,1),
    @Reason     NVARCHAR(500) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    INSERT dbo.AdhocLeave (ResourceId, SprintId, LeaveDate, Days, Reason)
    VALUES (@ResourceId, @SprintId, @LeaveDate, @Days, @Reason);
    SELECT CAST(SCOPE_IDENTITY() AS INT) AS LeaveId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Leave_Delete
    @LeaveId INT
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM dbo.AdhocLeave WHERE LeaveId = @LeaveId;
    SELECT @@ROWCOUNT AS Affected;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Leave_GetBySprint
    @SprintId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LeaveId, l.ResourceId, r.DisplayName AS ResourceName, l.SprintId, l.LeaveDate, l.Days, l.Reason
    FROM dbo.AdhocLeave l
    JOIN dbo.Resource r ON r.ResourceId = l.ResourceId
    WHERE l.SprintId = @SprintId
    ORDER BY r.DisplayName, l.LeaveDate;
END
GO

/* Leaves of one person across all sprints (per-person view). */
CREATE OR ALTER PROCEDURE dbo.usp_Leave_GetByResource
    @ResourceId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT l.LeaveId, l.ResourceId, r.DisplayName AS ResourceName, l.SprintId, s.Name AS SprintName,
           l.LeaveDate, l.Days, l.Reason
    FROM dbo.AdhocLeave l
    JOIN dbo.Resource r ON r.ResourceId = l.ResourceId
    JOIN dbo.Sprint   s ON s.SprintId   = l.SprintId
    WHERE l.ResourceId = @ResourceId
    ORDER BY l.LeaveDate DESC;
END
GO
