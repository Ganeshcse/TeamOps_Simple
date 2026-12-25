USE [TeamOpsSimple];
GO
/* Schema additions made after the first release. Idempotent: safe to run on new and existing databases. */

/* ---------- Resource.HoursPerDay : productive hours per available day; NULL = application default ---------- */
IF COL_LENGTH(N'dbo.Resource', N'HoursPerDay') IS NULL
    ALTER TABLE dbo.Resource ADD HoursPerDay DECIMAL(4,2) NULL
        CONSTRAINT CK_Resource_HoursPerDay CHECK (HoursPerDay > 0 AND HoursPerDay <= 24);
GO

/* ---------- ResourceTeam : which team(s) a resource belongs to ---------- */
IF OBJECT_ID(N'dbo.ResourceTeam', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ResourceTeam
    (
        ResourceId INT NOT NULL,
        TeamId     INT NOT NULL,
        AddedOn    DATETIME2(0) NOT NULL CONSTRAINT DF_ResourceTeam_AddedOn DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT PK_ResourceTeam PRIMARY KEY (ResourceId, TeamId),
        CONSTRAINT FK_ResourceTeam_Resource FOREIGN KEY (ResourceId) REFERENCES dbo.Resource (ResourceId) ON DELETE CASCADE,
        CONSTRAINT FK_ResourceTeam_Team     FOREIGN KEY (TeamId)     REFERENCES dbo.Team (TeamId)         ON DELETE CASCADE
    );

    -- one-time migration: existing resources join the team(s) of the sprints they already have capacity / leave for
    EXEC (N'
        INSERT dbo.ResourceTeam (ResourceId, TeamId)
        SELECT DISTINCT x.ResourceId, s.TeamId
        FROM (SELECT ResourceId, SprintId FROM dbo.ResourceSprintCapacity
              UNION SELECT ResourceId, SprintId FROM dbo.AdhocLeave) x
        JOIN dbo.Sprint s ON s.SprintId = x.SprintId;');
END
GO

/* ---------- PublicHoliday : excluded from everybody''s available days ---------- */
IF OBJECT_ID(N'dbo.PublicHoliday', N'U') IS NULL
CREATE TABLE dbo.PublicHoliday
(
    HolidayDate DATE          NOT NULL CONSTRAINT PK_PublicHoliday PRIMARY KEY,
    Name        NVARCHAR(200) NOT NULL,
    CreatedOn   DATETIME2(0)  NOT NULL CONSTRAINT DF_PublicHoliday_CreatedOn DEFAULT (SYSUTCDATETIME())
);
GO
