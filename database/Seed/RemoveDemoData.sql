/* Removes everything created by DemoData.sql (team, sprint, capacity, leaves, work items, demo resources). */
USE [TeamOpsSimple];
GO
DELETE FROM dbo.MonitoredItem WHERE WorkItemId >= 9000000;
DELETE FROM dbo.WorkItem      WHERE WorkItemId >= 9000000;
DELETE FROM dbo.Team          WHERE AdoTeamId = '00000000-0000-0000-0000-00000000DE01';   -- cascades to sprint, areas, capacity, leaves
DELETE FROM dbo.Resource      WHERE DisplayName IN (N'Alice Demo', N'Bob Demo', N'Carol Demo');
PRINT 'Demo data removed.';
GO
