USE [TeamOpsSimple];
GO

/* ---------------- Teams ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Team_Upsert
    @AdoTeamId   UNIQUEIDENTIFIER,
    @Name        NVARCHAR(200),
    @ProjectName NVARCHAR(200)
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.Team AS t
    USING (SELECT @AdoTeamId AS AdoTeamId) AS s ON t.AdoTeamId = s.AdoTeamId
    WHEN MATCHED THEN
        UPDATE SET Name = @Name, ProjectName = @ProjectName, UpdatedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (AdoTeamId, Name, ProjectName) VALUES (@AdoTeamId, @Name, @ProjectName);

    SELECT TeamId, AdoTeamId, Name, ProjectName, IsActive FROM dbo.Team WHERE AdoTeamId = @AdoTeamId;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Team_GetAll
AS
BEGIN
    SET NOCOUNT ON;
    SELECT t.TeamId, t.AdoTeamId, t.Name, t.ProjectName, t.IsActive,
           (SELECT COUNT(*) FROM dbo.Sprint s WHERE s.TeamId = t.TeamId) AS SprintCount
    FROM dbo.Team t
    WHERE t.IsActive = 1
    ORDER BY t.Name;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Team_GetById
    @TeamId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TeamId, AdoTeamId, Name, ProjectName, IsActive FROM dbo.Team WHERE TeamId = @TeamId;
    SELECT AreaPath, IncludeChildren FROM dbo.TeamAreaPath WHERE TeamId = @TeamId ORDER BY AreaPath;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Team_SetAreaPaths
    @TeamId INT,
    @Areas  dbo.AreaPathTvp READONLY
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRAN;
        DELETE FROM dbo.TeamAreaPath WHERE TeamId = @TeamId;
        INSERT dbo.TeamAreaPath (TeamId, AreaPath, IncludeChildren)
        SELECT @TeamId, AreaPath, IncludeChildren FROM @Areas;
    COMMIT;
END
GO

/* ---------------- Sprints ---------------- */
CREATE OR ALTER PROCEDURE dbo.usp_Sprint_Upsert
    @TeamId         INT,
    @AdoIterationId UNIQUEIDENTIFIER,
    @Name           NVARCHAR(200),
    @IterationPath  NVARCHAR(500),
    @StartDate      DATE,
    @FinishDate     DATE,
    @TimeFrame      NVARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    MERGE dbo.Sprint AS t
    USING (SELECT @TeamId AS TeamId, @AdoIterationId AS AdoIterationId) AS s
       ON t.TeamId = s.TeamId AND t.AdoIterationId = s.AdoIterationId
    WHEN MATCHED THEN
        UPDATE SET Name = @Name, IterationPath = @IterationPath, StartDate = @StartDate,
                   FinishDate = @FinishDate, TimeFrame = @TimeFrame, UpdatedOn = SYSUTCDATETIME()
    WHEN NOT MATCHED THEN
        INSERT (TeamId, AdoIterationId, Name, IterationPath, StartDate, FinishDate, TimeFrame)
        VALUES (@TeamId, @AdoIterationId, @Name, @IterationPath, @StartDate, @FinishDate, @TimeFrame);
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Sprint_GetByTeam
    @TeamId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT SprintId, TeamId, Name, IterationPath, StartDate, FinishDate, TimeFrame
    FROM dbo.Sprint
    WHERE TeamId = @TeamId
    ORDER BY ISNULL(StartDate, '9999-12-31') DESC, Name;
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_Sprint_GetById
    @SprintId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT s.SprintId, s.TeamId, s.Name, s.IterationPath, s.StartDate, s.FinishDate, s.TimeFrame, t.Name AS TeamName
    FROM dbo.Sprint s
    JOIN dbo.Team t ON t.TeamId = s.TeamId
    WHERE s.SprintId = @SprintId;

    SELECT AreaPath, IncludeChildren
    FROM dbo.TeamAreaPath
    WHERE TeamId = (SELECT TeamId FROM dbo.Sprint WHERE SprintId = @SprintId);
END
GO
