/* =====================================================================
   TeamOps Simple - database creation
   Target : SQL Server (local, e.g. .\SQLEXPRESS) managed through SSMS
   Re-runnable: yes (only creates the database if missing)
   ===================================================================== */
IF DB_ID(N'TeamOpsSimple') IS NULL
BEGIN
    CREATE DATABASE [TeamOpsSimple];
    PRINT 'Database TeamOpsSimple created.';
END
ELSE
    PRINT 'Database TeamOpsSimple already exists.';
GO
