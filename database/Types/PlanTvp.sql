USE [TeamOpsSimple];
GO

IF TYPE_ID(N'dbo.LinkTvp') IS NULL
CREATE TYPE dbo.LinkTvp AS TABLE (TargetId INT NOT NULL, LinkType NVARCHAR(100) NOT NULL, PRIMARY KEY (TargetId, LinkType));
GO

IF TYPE_ID(N'dbo.PlanResourceTvp') IS NULL
CREATE TYPE dbo.PlanResourceTvp AS TABLE (ResourceId INT NOT NULL PRIMARY KEY, AllocationPct DECIMAL(5,2) NOT NULL);
GO
