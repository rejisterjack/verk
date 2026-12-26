# Desktop workflows

## Move issues into Verk

Open **Settings / Import and export** for the destination team as an administrator.

### CSV

Paste CSV into **CSV data**. Select **Use custom column names** if your headers differ. Map a title and, when available, a stable source ID, description, status and priority. Use a source ID that is unique across imports into the same team.

```csv
Title,Status,Priority,ID
Review release notes,TODO,HIGH,release-01
Verify installer,TODO,NORMAL,release-02
```

Choose **Preview CSV** and fix any reported rows before selecting **Import issues**. The service limits input to 5 MiB, 5,000 rows and 64 columns. Replaying a mapped source ID skips the existing issue and preserves local edits.

### Linear

Sign in as an administrator of both the workspace and destination team. Enter the source team's Linear ID and a key with read access under **Import from Linear**. Starting a run makes outbound requests to Linear. The service stores the key encrypted locally for the run and removes it when the run completes or is cancelled.

The worker imports active issue titles, descriptions, workflow categories and priorities in pages of up to 50. Each committed page has a checkpoint. Pause or resume a run, retry a failed page or cancel the run. Cancellation retains already imported issues. A new run skips previously mapped IDs.

This importer does not recreate projects, users, assignments, comments, labels, attachments or archived history. Keep the original workspace available until you have checked the imported data.

## Save a team archive

Choose **Prepare ZIP** under **Export team data**. Keep the app running while the background job completes. Use **Download ZIP** from the same administrator account within 24 hours. The local file limit is 25 MiB.

The archive contains an issue CSV, Markdown documents, local attachments and a manifest with filenames, IDs, file sizes and SHA-256 checksums. External attachments are counted and skipped. For disaster recovery, use a database backup. A team archive omits account settings, credentials and history.

## Reuse project phases

Open a project in **Projects**. Workspace administrators can select **New template**, enter a name and define the ordered phases and goals. Select a saved template and choose **Append phases** to add independent copies to the project. Editing or deleting the template preserves existing project phases.

## Schedule an issue

Open the issue drawer. Set a personal reminder and optionally add a note. You can reschedule or cancel it before delivery. To repeat a team-visible issue, select the frequency, interval and first occurrence, then choose **Start series**.

Each occurrence creates a new to-do issue with the source title, description, priority, project, labels and eligible assignee. Pause, resume or stop the series from the source issue. Archiving or transferring the source clears its reminders and pauses recurrence. Jobs run while the local service is open.

## Work with coding agents

Open **Coding agents**. Set **Token limit** between 256 and 128,000, then select **Create team brief**. The brief includes up to 50 accessible issues. Review the estimated token count and number of shortened sources. Use the raw view to inspect the Markdown before sharing it. A saved snapshot retains its original content when an issue is edited.

**Issue proposals** lists up to 100 changes for the selected status. Review the current issue, the reason for the change and the proposed fields. A team administrator can choose **Approve and apply** or **Reject proposal**. If the issue has changed, reject the stale proposal and ask the agent for a fresh one. Check the **Failed** filter if an update could not be applied.
