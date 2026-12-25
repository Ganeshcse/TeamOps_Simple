USE [TeamOpsSimple];
GO

/* ---------- WorkItem : local cache of Azure DevOps work items (Epic/Feature/Story/Task/Bug) ---------- */
IF OBJECT_ID(N'dbo.WorkItem', N'U') IS NULL
CREATE TABLE dbo.WorkItem
(
    WorkItemId        INT            NOT NULL CONSTRAINT PK_WorkItem PRIMARY KEY,   -- ADO work item id
    WorkItemType      NVARCHAR(60)   NOT NULL,
    Title             NVARCHAR(500)  NOT NULL,
    State             NVARCHAR(60)   NOT NULL,
    AssignedToName    NVARCHAR(200)  NULL,
    AssignedToUnique  NVARCHAR(256)  NULL,
    AreaPath          NVARCHAR(500)  NULL,
    IterationPath     NVARCHAR(500)  NULL,
    ParentId          INT            NULL,
    StoryPoints       DECIMAL(8,2)   NULL,        -- StoryPoints (Agile) or Effort (Scrum)
    OriginalEstimate  DECIMAL(8,2)   NULL,        -- hours
    RemainingWork     DECIMAL(8,2)   NULL,        -- hours
    CompletedWork     DECIMAL(8,2)   NULL,        -- hours
    Priority          INT            NULL,
    Tags              NVARCHAR(500)  NULL,
    StartDate         DATETIME2(0)   NULL,
    TargetDate        DATETIME2(0)   NULL,
    CreatedDate       DATETIME2(0)   NOT NULL,
    ChangedDate       DATETIME2(0)   NOT NULL,
    ChangedBy         NVARCHAR(200)  NULL,
    StateChangeDate   DATETIME2(0)   NULL,
    ClosedDate        DATETIME2(0)   NULL,
    -- derived from revision history
    SprintEntryDate   DATETIME2(0)   NULL,        -- when the item entered its current iteration
    AssignedDate      DATETIME2(0)   NULL,        -- when it was assigned to its current assignee
    ParentLinkedDate  DATETIME2(0)   NULL,        -- when it was linked under its current parent
    RevisionsSyncedFor DATETIME2(0)  NULL,        -- ChangedDate value the above were computed for
    SyncedOn          DATETIME2(0)   NOT NULL CONSTRAINT DF_WorkItem_SyncedOn DEFAULT (SYSUTCDATETIME())
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkItem_Iteration' AND object_id = OBJECT_ID(N'dbo.WorkItem'))
    CREATE INDEX IX_WorkItem_Iteration ON dbo.WorkItem (IterationPath) INCLUDE (WorkItemType, State, AreaPath, ParentId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkItem_Parent' AND object_id = OBJECT_ID(N'dbo.WorkItem'))
    CREATE INDEX IX_WorkItem_Parent ON dbo.WorkItem (ParentId);
GO

/* ---------- MonitoredItem : work items the user chose to watch ---------- */
IF OBJECT_ID(N'dbo.MonitoredItem', N'U') IS NULL
CREATE TABLE dbo.MonitoredItem
(
    WorkItemId  INT            NOT NULL CONSTRAINT PK_MonitoredItem PRIMARY KEY,
    Note        NVARCHAR(500)  NULL,
    AddedOn     DATETIME2(0)   NOT NULL CONSTRAINT DF_Monitored_AddedOn DEFAULT (SYSUTCDATETIME())
);
GO

/* ---------- SyncLog : history of synchronisations with Azure DevOps ---------- */
IF OBJECT_ID(N'dbo.SyncLog', N'U') IS NULL
CREATE TABLE dbo.SyncLog
(
    SyncLogId   INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_SyncLog PRIMARY KEY,
    Kind        NVARCHAR(40)   NOT NULL,       -- Teams | Sprints | Sprint | Hierarchy | Refresh
    Target      NVARCHAR(200)  NULL,
    StartedOn   DATETIME2(0)   NOT NULL CONSTRAINT DF_SyncLog_Started DEFAULT (SYSUTCDATETIME()),
    FinishedOn  DATETIME2(0)   NULL,
    Status      NVARCHAR(20)   NOT NULL CONSTRAINT DF_SyncLog_Status DEFAULT (N'Running'),  -- Running | Succeeded | Failed
    ItemCount   INT            NULL,
    Message     NVARCHAR(1000) NULL
);
GO
