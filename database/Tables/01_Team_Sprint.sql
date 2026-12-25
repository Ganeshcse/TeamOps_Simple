USE [TeamOpsSimple];
GO

/* ---------- Team : an Azure DevOps team (board) ---------- */
IF OBJECT_ID(N'dbo.Team', N'U') IS NULL
CREATE TABLE dbo.Team
(
    TeamId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Team PRIMARY KEY,
    AdoTeamId    UNIQUEIDENTIFIER  NOT NULL CONSTRAINT UQ_Team_AdoTeamId UNIQUE,
    Name         NVARCHAR(200)     NOT NULL,
    ProjectName  NVARCHAR(200)     NOT NULL,
    IsActive     BIT               NOT NULL CONSTRAINT DF_Team_IsActive DEFAULT (1),
    CreatedOn    DATETIME2(0)      NOT NULL CONSTRAINT DF_Team_CreatedOn DEFAULT (SYSUTCDATETIME()),
    UpdatedOn    DATETIME2(0)      NOT NULL CONSTRAINT DF_Team_UpdatedOn DEFAULT (SYSUTCDATETIME())
);
GO

/* ---------- TeamAreaPath : area paths owned by a team (used to scope work items) ---------- */
IF OBJECT_ID(N'dbo.TeamAreaPath', N'U') IS NULL
CREATE TABLE dbo.TeamAreaPath
(
    TeamId          INT            NOT NULL,
    AreaPath        NVARCHAR(400)  NOT NULL,
    IncludeChildren BIT            NOT NULL CONSTRAINT DF_TeamAreaPath_IncChildren DEFAULT (1),
    CONSTRAINT PK_TeamAreaPath PRIMARY KEY (TeamId, AreaPath),
    CONSTRAINT FK_TeamAreaPath_Team FOREIGN KEY (TeamId) REFERENCES dbo.Team (TeamId) ON DELETE CASCADE
);
GO

/* ---------- Sprint : an iteration of a team ---------- */
IF OBJECT_ID(N'dbo.Sprint', N'U') IS NULL
CREATE TABLE dbo.Sprint
(
    SprintId       INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Sprint PRIMARY KEY,
    TeamId         INT               NOT NULL,
    AdoIterationId UNIQUEIDENTIFIER  NOT NULL,
    Name           NVARCHAR(200)     NOT NULL,
    IterationPath  NVARCHAR(500)     NOT NULL,
    StartDate      DATE              NULL,
    FinishDate     DATE              NULL,
    TimeFrame      NVARCHAR(20)      NULL,    -- past | current | future
    UpdatedOn      DATETIME2(0)      NOT NULL CONSTRAINT DF_Sprint_UpdatedOn DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_Sprint_Team_Iteration UNIQUE (TeamId, AdoIterationId),
    CONSTRAINT FK_Sprint_Team FOREIGN KEY (TeamId) REFERENCES dbo.Team (TeamId) ON DELETE CASCADE
);
GO
