# GitHub and GitLab

GitHub sign-in, and pull/merge requests that work an issue. Verk **never merges** pull requests.

## Local development

Verk's local port is **23817** (`AUTH_URL=http://localhost:23817`). GitHub can't reach `localhost`, so for webhooks run a tunnel to that port (`ngrok http 23817` or `cloudflared tunnel --url http://localhost:23817`) and use the tunnel URL as the webhook base. For GitHub sign-in the OAuth callback `http://localhost:23817/api/auth/callback/github` works without a tunnel, because the browser does the redirect.

## GitHub sign-in

Create a GitHub OAuth App whose callback is `{AUTH_URL}/api/auth/callback/github`; set `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET`. On a private host, set `AUTH_ALLOWED_GITHUB` to a comma-separated list of GitHub usernames or numeric account ids; an empty value leaves sign-up open.

## Pull requests that work an issue

A pull request that mentions the team key (`ACM-123` for slug `acme-engineering`) is stored as one GitHub link on that issue. Requirements:

- `GITHUB_WEBHOOK_SECRET` is set, and the webhook URL is `{AUTH_URL}/api/github/webhook` (content type JSON, `pull_request` events).
- The team's `githubRepo` matches `repository.full_name` — only matching teams are ever touched.

Behavior:

- The pull request is linked on the issue once, with a comment.
- Opening it (not as a draft) or marking it ready moves a backlog or todo issue to In progress.
- Merging it finishes the issue when the text says "fixes/closes/resolves ENG-12", or when the team turned on **merging completes issues**.
- When the issue status changes and `GITHUB_TOKEN` is set, Verk posts a comment on that pull request that links back to the issue, and `GET /api/teams/{id}/pulls` lists open pull requests for an issue's branch.

## GitLab

The same rules for merge requests. Set the team's GitLab project, `GITLAB_WEBHOOK_SECRET`, and add `/api/gitlab/webhook` with the **Merge request events** trigger and that secret as the token. Only teams whose `gitlabProject` matches `project.path_with_namespace` are ever touched.

## Rotating the webhook secrets

Both sides must change together, or requests fail verification in one direction — see [runbooks/secret-rotation.md](../runbooks/secret-rotation.md).
