# Slack

The Slack app stays off until `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` are set.

## Create the app

Create it from [`docs/slack-app-manifest.json`](../slack-app-manifest.json) (replace `YOUR-APP.vercel.app` with your `AUTH_URL`). It declares the `/verk` command, the **Create Verk issue** message shortcut, the `app_mention` event and the scopes (`commands`, `chat:write`, `app_mentions:read`, `users:read`, `users:read.email`).

- **Slash command** → `POST {AUTH_URL}/api/slack/command`
- **Events** (subscribe to `app_mention`) → `POST {AUTH_URL}/api/slack/events`
- **Interactivity** (message shortcut `verk_create_issue`) → `POST {AUTH_URL}/api/slack/interactivity`

## Which team

In **Team settings → Integrations** enter the Slack workspace id (`T…`) and, optionally, a channel id (`C…`). An exact workspace+channel match wins, then a workspace-wide mapping. `SLACK_TEAM_SLUG` is the fallback when nothing is mapped.

## Who

The Slack user is matched to the Verk member with the **same email**, and acts with that member's own role, never as owner. People who aren't team members, and guests, can't create issues.

## Commands

- `/verk <title>`
- `/verk customer:Acme <title>` — also records a customer request
- `/verk assign <number> <email>`
- `/verk status <number> <status>`

## Mentions and shortcuts

- **@mention.** `@Verk fix the login bug` creates an issue and replies in the thread. Slack's 3-second retries are ignored, so nothing is created twice.
- **Shortcut.** On any message, **⋯ → Create Verk issue** turns it into an issue with the text and a link back to the message.

## Notifications

Creation, assignment, status changes and comments post once to the team's channel (or `SLACK_CHANNEL`) through the bot; without a bot they use the team's incoming webhook. Never both.

## Replay protection

Requests older than 5 minutes are rejected, so a captured signed request cannot be replayed. Requests are trusted only with a valid Slack signature over the raw body.

## Rotating the secrets

`SLACK_SIGNING_SECRET` must match Slack's app config exactly or every request is refused — see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
