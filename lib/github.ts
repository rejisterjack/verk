import { createHmac, timingSafeEqual } from "node:crypto";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import {
  formatIssueKey,
  resolveTeamKey,
  type TeamKeyInfo,
  teamKeyNames,
} from "@/lib/team-key";

export function matchIssueNumber(
  text: string,
  team: TeamKeyInfo,
): number | null {
  const escape = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = teamKeyNames(team).map(
    (name) => new RegExp(`(?:^|\\s)${escape(name)}-(\\d+)\\b`, "i"),
  );

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match) return Number(match[1]);
  }

  return null;
}

export function verkIssueUrl(teamSlug: string, number: number) {
  const origin = (process.env.AUTH_URL ?? "").replace(/\/$/, "");

  return `${origin}/t/${teamSlug}/issues/${number}`;
}

export function githubSignature(secret: string, raw: string) {
  return `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

export function verifyGithubSignature(
  secret: string,
  raw: string,
  signature: string,
) {
  const expected = githubSignature(secret, raw);
  const left = Buffer.from(expected);
  const right = Buffer.from(signature);

  return left.length === right.length && timingSafeEqual(left, right);
}

export function pullRequestComment(
  status: string,
  team: { slug: string; key?: string | null },
  number: number,
) {
  return `Verk set ${formatIssueKey(resolveTeamKey(team), number)} to ${status}. ${verkIssueUrl(team.slug, number)}`;
}

export async function commentOnLinkedPullRequest(
  issueId: string,
  status: string,
) {
  const token = process.env.GITHUB_TOKEN;

  if (!token) return;
  const links = await prisma.issueLink.findMany({
    where: { issueId, kind: "github" },
  });

  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: { team: { select: { slug: true, key: true } } },
  });

  if (!issue) return;

  for (const link of links) {
    const match = link.url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);

    if (!match) continue;
    const response = await fetch(
      `https://api.github.com/repos/${match[1]}/${match[2]}/issues/${match[3]}/comments`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          body: pullRequestComment(status, issue.team, issue.number),
        }),
      },
    );

    if (!response.ok) {
      logger.error("github.comment_failed", {
        issueId: issue.id,
        status: response.status,
      });
    }
  }
}
