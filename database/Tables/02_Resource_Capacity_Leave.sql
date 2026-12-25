USE [TeamOpsSimple];
GO

/* ---------- Resource : a team member ---------- */
IF OBJECT_ID(N'dbo.Resource', N'U') IS NULL
CREATE TABLE dbo.Resource
(
    ResourceId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Resource PRIMARY KEY,
    DisplayName NVARCHAR(200)     NOT NULL,
    UniqueName  NVARCHAR(256)     NULL,          -- ADO sign-in name / e-mail, optional
    IsActive    BIT               NOT NULL CONSTRAINT DF_Resource_IsActive DEFAULT (1),
    CreatedOn   DATETIME2(0)      NOT NULL CONSTRAINT DF_Resource_CreatedOn DEFAULT (SYSUTCDATETIME()),
    UpdatedOn   DATETIME2(0)      NOT NULL CONSTRAINT DF_Resource_UpdatedOn DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_Resource_DisplayName UNIQUE (DisplayName)
);
GO

/* ---------- ResourceSprintCapacity : available days of a resource in a sprint ---------- */
IF OBJECT_ID(N'dbo.ResourceSprintCapacity', N'U') IS NULL
CREATE TABLE dbo.ResourceSprintCapacity
(
    ResourceId    INT           NOT NULL,
    SprintId      INT           NOT NULL,
    AvailableDays DECIMAL(5,2)  NOT NULL CONSTRAINT CK_Capacity_Days CHECK (AvailableDays >= 0 AND AvailableDays <= 60),
    Source        NVARCHAR(20)  NOT NULL CONSTRAINT DF_Capacity_Source DEFAULT (N'Manual'),   -- Manual | Excel
    UpdatedOn     DATETIME2(0)  NOT NULL CONSTRAINT DF_Capacity_UpdatedOn DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT PK_ResourceSprintCapacity PRIMARY KEY (ResourceId, SprintId),
    CONSTRAINT FK_Capacity_Resource FOREIGN KEY (ResourceId) REFERENCES dbo.Resource (ResourceId) ON DELETE CASCADE,
    CONSTRAINT FK_Capacity_Sprint   FOREIGN KEY (SprintId)   REFERENCES dbo.Sprint (SprintId)   ON DELETE CASCADE
);
GO

/* ---------- AdhocLeave : unplanned leave of a resource inside a sprint ---------- */
IF OBJECT_ID(N'dbo.AdhocLeave', N'U') IS NULL
CREATE TABLE dbo.AdhocLeave
(
    LeaveId    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AdhocLeave PRIMARY KEY,
    ResourceId INT            NOT NULL,
    SprintId   INT            NOT NULL,
    LeaveDate  DATE           NOT NULL,
    Days       DECIMAL(3,1)   NOT NULL CONSTRAINT CK_Leave_Days CHECK (Days > 0 AND Days <= 1),  -- 0.5 = half day
    Reason     NVARCHAR(500)  NULL,
    CreatedOn  DATETIME2(0)   NOT NULL CONSTRAINT DF_Leave_CreatedOn DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_Leave_Resource FOREIGN KEY (ResourceId) REFERENCES dbo.Resource (ResourceId) ON DELETE CASCADE,
    CONSTRAINT FK_Leave_Sprint   FOREIGN KEY (SprintId)   REFERENCES dbo.Sprint (SprintId)   ON DELETE CASCADE
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_AdhocLeave_Sprint_Resource' AND object_id = OBJECT_ID(N'dbo.AdhocLeave'))
    CREATE INDEX IX_AdhocLeave_Sprint_Resource ON dbo.AdhocLeave (SprintId, ResourceId, LeaveDate);
GO

/* ---------- AuditLog : who/what changed capacity or leave (filled by triggers) ---------- */
IF OBJECT_ID(N'dbo.AuditLog', N'U') IS NULL
CREATE TABLE dbo.AuditLog
(
    AuditId    BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AuditLog PRIMARY KEY,
    TableName  SYSNAME        NOT NULL,
    Action     NVARCHAR(10)   NOT NULL,           -- INSERT | UPDATE | DELETE
    KeyValue   NVARCHAR(100)  NOT NULL,
    Detail     NVARCHAR(500)  NULL,
    ChangedOn  DATETIME2(0)   NOT NULL CONSTRAINT DF_Audit_ChangedOn DEFAULT (SYSUTCDATETIME()),
    ChangedBy  NVARCHAR(128)  NOT NULL CONSTRAINT DF_Audit_ChangedBy DEFAULT (SUSER_SNAME())
);
GO
