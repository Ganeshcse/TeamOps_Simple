# TeamOps Simple

Monitors Azure DevOps Epics, Features, Stories and Tasks per team / sprint / resource, tracks capacity and adhoc
leave, and highlights stories and tasks that are at risk. Requirements: `Input_Requirements.md`.

| Layer | Technology |
|---|---|
| Backend | ASP.NET Core Web API, .NET 11, controllers, ADO.NET (`Microsoft.Data.SqlClient`) |
| Database | SQL Server (`.\SQLEXPRESS`), **all data access through stored procedures** |
| Frontend | Angular 22 (standalone components, signals, zoneless) |
| Logging | Serilog, rolling daily file `src/TeamOps.Api/logs/teamops-YYYYMMDD.log`, viewable in the app (**Logs** page) |

```
database/   .sql scripts: database, Tables, Types, StoredProcedures, Triggers, Seed (optional demo data), Deploy-Database.ps1
src/TeamOps.Api/     Web API  (Controllers, Services, Data, Models, Options)
src/team-ops-ui/     Angular app
nuget.config         restore from nuget.org only (a machine-level private feed returned 401)
```

## First-time setup

1. **Database** – creates `TeamOpsSimple` and every object (re-runnable):
   ```powershell
   cd database
   .\Deploy-Database.ps1                 # add -Server "(localdb)\MSSQLLocalDB" for LocalDB
   ```
   Or open the scripts in SSMS and run them in the order: `00_CreateDatabase`, `Tables`, `Types`, `StoredProcedures`, `Triggers`.
2. **Azure DevOps access** – the PAT stays out of source control (user-secrets). Scope: *Work Items (Read)* and *Project and Team (Read)*.
   ```powershell
   cd src\TeamOps.Api
   dotnet user-secrets set "Ado:OrganizationUrl" "https://dev.azure.com/<your-org>"
   dotnet user-secrets set "Ado:Project" "<project name>"
   dotnet user-secrets set "Ado:Pat" "<token>"
   ```
3. **Run**
   ```powershell
   cd src\TeamOps.Api;  dotnet run --launch-profile http     # API on http://localhost:5011
   cd src\team-ops-ui;  npm install; npm start                # UI on http://localhost:4200 (proxies /api)
   ```
4. In the UI open **Sync & Settings** → *Fetch teams* → *Fetch sprints* for your team, then go to **Sprint Monitor** → *Fetch from Azure DevOps*.

No Azure DevOps yet? `sqlcmd -S .\SQLEXPRESS -E -C -i database\Seed\DemoData.sql` loads a demo team/sprint that triggers every
highlight; `RemoveDemoData.sql` removes it again.

The connection string is in `appsettings.json` (`ConnectionStrings:TeamOps`). The app only **reads** from Azure DevOps.

## Hosting in IIS (launch it with one click)
One IIS site serves both the API and the Angular app, so there is a single URL (default `http://localhost:8090/`), no CORS and no second server to start.

**One-time setup and every later update** - run in an *elevated* Windows PowerShell:

```powershell
cd D:\GitHubRepos\TeamOps_Simple
.\deploy\Deploy-IIS.ps1            # optional: -Port 8091  -PhysicalPath D:\Sites\TeamOps
```

The script builds the API and the UI, creates the `TeamOps` application pool (no managed code, always running, never idles out) and site, copies the files to `C:\inetpub\TeamOps`, gives the pool identity write access to `logs` and `EXECUTE` rights on the database, stores the Azure DevOps URL/project/PAT as app pool environment variables (copied from your user-secrets, or asked for; never written to the repo), starts the site, checks it, and puts a **TeamOps** shortcut on your desktop. Run it again to deploy a change; `-Uninstall` removes the site and pool (files and database stay).

Prerequisites: IIS, the *.NET 11 Hosting Bundle* (ASP.NET Core Module) and SQL Server Express with the database deployed (`database\Deploy-Database.ps1`).

Notes
* Under IIS, `dotnet user-secrets` is not used. Change the PAT by running the script again (it re-reads your user-secrets, or asks) or in IIS Manager > Application Pools > TeamOps > Advanced Settings... > Environment Variables.
* The app pool identity (`IIS AppPool\TeamOps`) connects to SQL with Windows authentication; the script creates its login and grants it `EXECUTE` on schema `dbo` and its table types. No table rights are granted.
* Logs: `C:\inetpub\TeamOps\logs` (also in the app, *Logs* page).
* The development setup (`dotnet run` on 5011 and `npm start` on 4200) keeps working and does not conflict with the IIS site.

## Features → where

| Requirement | Page |
|---|---|
| Epic/Feature/Story/Task monitoring, fetch all children of an item, contribution per person | **Work Items**, **Monitored Items** |
| See monitored items grouped under their Epic or Feature, with a ☆ for parents that are not monitored | **Monitored Items → Group by parent** |
| Get told when something changes in a monitored item (state, assignee, SP, remaining hours, target date, sprint, new child items) | **Changes** (feed + unread badge), badge on **Monitored Items**; optional automatic refresh |
| Pick team, sprint, resource; stories/tasks per resource | **Sprint Monitor** (filters) |
| Last modified / updated, newly assigned tasks, stale tasks | **Sprint Monitor**, **Monitored Items** |
| Available days per resource per sprint – manual or Excel upload | **Resources & Capacity** (template download included) |
| Adhoc leave per resource per sprint, easy per-person view | **Adhoc Leaves** (calendar + per-person list) |
| Highlights a–e | **Sprint Monitor** tiles + story rows |
| Fetch linked items (Related, Predecessor, Successor, Tested By …) and choose which ones | **Work Items → Linked items** |
| Target date for a feature, monitored; stories needing attention; resources to add; what-if add/remove a person; % of effort per person per sprint | **Feature Planner**, plan column on **Monitored Items** |
| Planned load (Feature Planner) next to what is really assigned, per person and sprint | **Planned vs Assigned** |
| Velocity | **Velocity** |
| Log files in the app | **Logs** |

## Rules behind the highlights (tune in `appsettings.json -> Monitor`)

* **Working days**: Monday-Friday between sprint start and finish **minus public holidays** (Resources & Capacity -> Public holidays). **Day 1-2** = the first two working days (`PlanningDays`).
* **Hours**: 1 available day = **6.5 h** (`HoursPerDay`); a resource can have its own value (e.g. 5.6 h) on the Resources page. 1 story point = 1 day = **6.5 h** (`HoursPerStoryPoint`).
* **Story points** are taken from the work item itself at every level (Epic / Feature: *Effort*, Story: *Story Points* or *Effort*) and can be any number. The tree shows the item's own value and, for Epic/Feature, the total of the stories below.
* **Available days** = days entered for the sprint (default: every weekday) minus the public holidays in the sprint.
* **Per resource**: Total hours = available days x hours/day. Net capacity = total - adhoc leave hours.
  **Capacity left (original)** = net - planned work (sum of *original* estimates of the person's tasks).
  **Capacity left (re-calculated)** = net - current work (hours done + hours remaining).
  **Time-left capacity** = available days x (working days left / working days in sprint) - upcoming adhoc leave, in hours; a **task is at risk** when the cumulative open work of its assignee (in-progress first, then priority) exceeds it, or it is unassigned.
* **(a)** *Not closed as per SP*: story still open while logged effort >= its SP budget, or all its tasks are done. *Tasks > SP*: number of tasks > story points.
* **(b)** *Effort over SP*: sum(completed + remaining) of its tasks > SP x hours per SP.
* **(c)** *At risk*: sprint over but story open; any task at risk; no tasks and <= 40 % of the sprint left; or not started with <= 40 % left.
* **(d)** Tasks whose creation / link-to-parent date is after day 2 of the sprint.
* **(e)** Stories that entered the sprint's iteration after day 2 (from the work item revision history, fetched during sprint sync; creation date is the fallback).
* Types: `Task` = task; `Epic`/`Feature` = containers; everything else (User Story, PBI, Bug...) = story. Done states: Closed, Done, Completed, Resolved.

## Feature Planner (target dates and resource plans)
Everything here is **local to TeamOps - nothing is ever written to Azure DevOps**.

* **Target date**: set in the planner or inline on *Monitored Items*. Without one, the item's own Azure DevOps target date is used.
* **Remaining effort**: open tasks' remaining hours (else original estimate minus done); open stories without tasks and Epics/Features without children use story points x `HoursPerStoryPoint` (6.5 h).
* **Allocation %**: the share of a person's time that goes to this work (the rest is tech debt, production support, unplanned work). New people get `Monitor:DefaultAllocationPct` (60). Hours for the work in a sprint = hours/day x allocation % x available days, minus public holidays and adhoc leave.
* **Projected completion**: first working day on which the cumulated capacity of the plan covers the remaining effort. Days after the last synchronised sprint assume full availability.
* **Status**: Complete / On track / At risk / Late / No resources planned / No target date / No estimate. *At risk* means capacity until the target is below remaining effort x `Monitor:PlanRiskBuffer` (1.15 = 15 % spare); set it to 1.0 to disable the buffer.
* **Resources to add** = ceil(gap hours / hours one extra person gives at the default allocation until the target date).
* **Stories needing attention** (open stories under the item): Not assigned; Not closed as per SP (all tasks done, or hours done reach the SP budget); Not started; Not progressing (no update for `StoryStaleDays`, 7); Tasks overshoot SP; Carried over (sprint ended). Info only: no story points, no tasks.
* **What if**: independent experiments on the plan: each plan member removed, and each other team member added at the default allocation, with the new completion date. Removing the only person leaves nobody (no date, 0 h).
* **Planned vs Assigned** (own page): per person and sprint, real assigned task hours next to the hours that saved plans would still add (allocation % x capacity on the sprint days inside the plan's start-target window, minus hours already assigned under the same item), plus a peak-day warning when plans overlap above 100 %.
* **Monitored Items filters**: type, work item number, planned / not planned, plan result and target date range.
* **Linked items**: *Find linked items* lists the links that exist in Azure DevOps; tick the ones to fetch (optionally with their children). Only read calls are made.

## Resources and names

Resources belong to a team (Resources & Capacity shows the members of the selected team). When a name is added, it is checked against Azure DevOps
(team members + people seen as assignees in fetched work items) and the exact ADO spelling is suggested, e.g. `Kiran Patil` -> `Patil, Kiran`.
Work items are matched to a resource by that exact name, so use the verified spelling.

## Changes (what changed in the monitored items)

Every time work items are fetched from Azure DevOps (Refresh on **Monitored Items** or **Changes**, a sprint sync, a hierarchy fetch) the database compares them with what was stored and records the differences: state, assignee, story points, remaining hours, target date, sprint, title, parent, new child items, and – for everything else – a **Comment / update** entry (discussion comments with their text, description or link edits), whatever the item's state (Closed, Resolved, Removed …). The **Changes** page lists them (unread first, grouped by day); the sidebar shows an unread badge and **Monitored Items** shows a badge per item.

Changes are only seen when a fetch happens. To check Azure DevOps by itself, set `Monitor:AutoRefreshMinutes` (e.g. `60`; `0` = off, minimum `5`) in `appsettings.json` – with IIS hosting the app pool is always running, so this works without anyone opening the page. For IIS put the value in `src\TeamOps.Api\appsettings.json` before running `deploy\Deploy-IIS.ps1` (a deploy replaces the `appsettings.json` in the site folder, so editing it there is lost), or set the app pool environment variable `Monitor__AutoRefreshMinutes` and recycle the pool. Entries older than `Monitor:ChangeRetentionDays` (120) are deleted.

In the **Changes** page every entry has a read/unread button, and the top buttons mark all listed entries. A discussion comment shows as a *Comment* with its text; other edits show as an *Update* naming the changed fields. Both are read from the item's revision history (read-only).

After pulling this version run `database\Deploy-Database.ps1` once (adds the `WorkItemChange` and `AutoRefreshState` tables and the `usp_Change_*` procedures) and restart the API.

## Monitored Items: views, search and paging

Four views (**Table**, **Compact**, **Cards**, **Timeline**), summary tiles that filter when clicked, sortable column headers, paging with a sticky header, *Group by parent* (Feature / Epic) with *Collapse all / Expand all*, and a **text search** over the title, ID, note, assignee and tags of the monitored items and of all fetched child items below them. The **Logs** page shows the number of entries per level for the selected file.
