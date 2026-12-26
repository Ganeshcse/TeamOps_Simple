USE [TeamOpsSimple];
GO
/* Change feed: one row per detected change of a synced work item (written by usp_WorkItem_BulkUpsert).
   Read through usp_Change_GetFeed, which only returns changes under a monitored item. */

IF OBJECT_ID(N'dbo.WorkItemChange', N'U') IS NULL
CREATE TABLE dbo.WorkItemChange
(
    ChangeId    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_WorkItemChange PRIMARY KEY,
    WorkItemId  INT            NOT NULL,
    ChangeType  NVARCHAR(30)   NOT NULL,   -- State | AssignedTo | StoryPoints | RemainingWork | TargetDate | Sprint | Title | Parent | Created
    OldValue    NVARCHAR(500)  NULL,
    NewValue    NVARCHAR(500)  NULL,
    ChangedBy   NVARCHAR(200)  NULL,       -- who changed it in Azure DevOps
    ChangedDate DATETIME2(0)   NULL,       -- when it changed in Azure DevOps (UTC)
    DetectedOn  DATETIME2(0)   NOT NULL CONSTRAINT DF_WorkItemChange_DetectedOn DEFAULT (SYSUTCDATETIME()),
    IsRead      BIT            NOT NULL CONSTRAINT DF_WorkItemChange_IsRead DEFAULT (0)
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkItemChange_Item' AND object_id = OBJECT_ID(N'dbo.WorkItemChange'))
    CREATE INDEX IX_WorkItemChange_Item ON dbo.WorkItemChange (WorkItemId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkItemChange_Unread' AND object_id = OBJECT_ID(N'dbo.WorkItemChange'))
    CREATE INDEX IX_WorkItemChange_Unread ON dbo.WorkItemChange (IsRead, ChangeId);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_WorkItemChange_Detected' AND object_id = OBJECT_ID(N'dbo.WorkItemChange'))
    CREATE INDEX IX_WorkItemChange_Detected ON dbo.WorkItemChange (DetectedOn);
GO

/* Remember when the last scheduled refresh ran (single row). */
IF OBJECT_ID(N'dbo.AutoRefreshState', N'U') IS NULL
CREATE TABLE dbo.AutoRefreshState
(
    Id         INT           NOT NULL CONSTRAINT PK_AutoRefreshState PRIMARY KEY CONSTRAINT CK_AutoRefreshState CHECK (Id = 1),
    LastRunOn  DATETIME2(0)  NULL,
    Success    BIT           NULL,
    Message    NVARCHAR(500) NULL
);
GO
