USE [TeamOpsSimple];
GO
/* Linked work items and local (what-if) plans. Nothing in these tables is ever written back to Azure DevOps. */

/* ---------- WorkItemLink : links the user chose to fetch (Related, Predecessor, Successor, Tested By, ...) ---------- */
IF OBJECT_ID(N'dbo.WorkItemLink', N'U') IS NULL
CREATE TABLE dbo.WorkItemLink
(
    SourceId  INT           NOT NULL,                 -- the item the links were fetched for
    TargetId  INT           NOT NULL,                 -- the linked work item (also stored in dbo.WorkItem)
    LinkType  NVARCHAR(100) NOT NULL,                 -- Azure DevOps relation name, e.g. System.LinkTypes.Related
    FetchedOn DATETIME2(0)  NOT NULL CONSTRAINT DF_WorkItemLink_FetchedOn DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_WorkItemLink PRIMARY KEY (SourceId, TargetId, LinkType)
);
GO

/* ---------- WorkItemPlan : target date + resource allocation for completing an Epic / Feature / Story ---------- */
IF OBJECT_ID(N'dbo.WorkItemPlan', N'U') IS NULL
CREATE TABLE dbo.WorkItemPlan
(
    WorkItemId           INT          NOT NULL CONSTRAINT PK_WorkItemPlan PRIMARY KEY,
    TeamId               INT          NULL,           -- whose sprints / team members the plan uses
    TargetDate           DATE         NULL,           -- the date the item should be complete
    StartDate            DATE         NULL,           -- plan start (NULL = today)
    DefaultAllocationPct DECIMAL(5,2) NOT NULL CONSTRAINT DF_WorkItemPlan_Pct DEFAULT (60)
        CONSTRAINT CK_WorkItemPlan_Pct CHECK (DefaultAllocationPct > 0 AND DefaultAllocationPct <= 100),
    UpdatedOn            DATETIME2(0) NOT NULL CONSTRAINT DF_WorkItemPlan_UpdatedOn DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_WorkItemPlan_Team FOREIGN KEY (TeamId) REFERENCES dbo.Team (TeamId) ON DELETE SET NULL
);
GO

/* ---------- WorkItemPlanResource : who works on it and which share of their sprint capacity goes to it ---------- */
IF OBJECT_ID(N'dbo.WorkItemPlanResource', N'U') IS NULL
CREATE TABLE dbo.WorkItemPlanResource
(
    WorkItemId    INT          NOT NULL,
    ResourceId    INT          NOT NULL,
    AllocationPct DECIMAL(5,2) NOT NULL CONSTRAINT CK_PlanResource_Pct CHECK (AllocationPct > 0 AND AllocationPct <= 100),
    CONSTRAINT PK_WorkItemPlanResource PRIMARY KEY (WorkItemId, ResourceId),
    CONSTRAINT FK_PlanResource_Plan     FOREIGN KEY (WorkItemId) REFERENCES dbo.WorkItemPlan (WorkItemId) ON DELETE CASCADE,
    CONSTRAINT FK_PlanResource_Resource FOREIGN KEY (ResourceId) REFERENCES dbo.Resource (ResourceId)     ON DELETE CASCADE
);
GO
