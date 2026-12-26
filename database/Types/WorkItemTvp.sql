USE [TeamOpsSimple];
GO

/* Table types used to pass sets of rows to stored procedures through ADO.NET (SqlDbType.Structured). */

IF TYPE_ID(N'dbo.WorkItemTvp') IS NULL
CREATE TYPE dbo.WorkItemTvp AS TABLE
(
    WorkItemId       INT            NOT NULL PRIMARY KEY,
    WorkItemType     NVARCHAR(60)   NOT NULL,
    Title            NVARCHAR(500)  NOT NULL,
    State            NVARCHAR(60)   NOT NULL,
    AssignedToName   NVARCHAR(200)  NULL,
    AssignedToUnique NVARCHAR(256)  NULL,
    AreaPath         NVARCHAR(500)  NULL,
    IterationPath    NVARCHAR(500)  NULL,
    ParentId         INT            NULL,
    StoryPoints      DECIMAL(8,2)   NULL,
    OriginalEstimate DECIMAL(8,2)   NULL,
    RemainingWork    DECIMAL(8,2)   NULL,
    CompletedWork    DECIMAL(8,2)   NULL,
    Priority         INT            NULL,
    Tags             NVARCHAR(500)  NULL,
    StartDate        DATETIME2(0)   NULL,
    TargetDate       DATETIME2(0)   NULL,
    CreatedDate      DATETIME2(0)   NOT NULL,
    ChangedDate      DATETIME2(0)   NOT NULL,
    ChangedBy        NVARCHAR(200)  NULL,
    StateChangeDate  DATETIME2(0)   NULL,
    ClosedDate       DATETIME2(0)   NULL
);
GO

IF TYPE_ID(N'dbo.IntListTvp') IS NULL
CREATE TYPE dbo.IntListTvp AS TABLE (Id INT NOT NULL PRIMARY KEY);
GO

IF TYPE_ID(N'dbo.BigIntListTvp') IS NULL
CREATE TYPE dbo.BigIntListTvp AS TABLE (Id BIGINT NOT NULL PRIMARY KEY);
GO

IF TYPE_ID(N'dbo.AreaPathTvp') IS NULL
CREATE TYPE dbo.AreaPathTvp AS TABLE (AreaPath NVARCHAR(400) NOT NULL PRIMARY KEY, IncludeChildren BIT NOT NULL);
GO

IF TYPE_ID(N'dbo.CapacityTvp') IS NULL
CREATE TYPE dbo.CapacityTvp AS TABLE (ResourceName NVARCHAR(200) NOT NULL PRIMARY KEY, AvailableDays DECIMAL(5,2) NOT NULL);
GO
