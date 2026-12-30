import { QueryClient } from "@tanstack/react-query";
import { expect, it } from "vitest";
import type { Issue } from "./api";
import { confirmIssue } from "./issueCache";

const issue = { teamId: "team", id: "1", status: "TODO", projectId: "p", revision: 2 } as Issue;
const list = ["issues", "team", "", "", "", false, false, "", 0];
const todo = ["issues", "team", "TODO", "", "", false, false, "", 0];
const later = [...list.slice(0, -1), 1];
const project = ["project-issues", "team", "p", 0];
const detail = ["issue-detail", "team", "1"];

it("shows a published issue once and removes it from views it no longer matches", () => {
  const client = new QueryClient();
  for (const key of [list, later, todo, project]) client.setQueryData(key, { issues: [] });
  confirmIssue(client, issue, true);
  confirmIssue(client, issue, true);
  for (const key of [list, todo, project]) expect(client.getQueryData(key)).toEqual({ issues: [issue] });
  expect(client.getQueryData(later)).toEqual({ issues: [] });
  const moved = { ...issue, projectId: null, status: "DONE", revision: 3 };
  confirmIssue(client, moved);
  for (const key of [todo, project]) expect(client.getQueryData(key)).toEqual({ issues: [] });
  expect(client.getQueryData(list)).toEqual({ issues: [moved] });
  client.clear();
});

it("discards a slow old response and never rolls back a newer revision", async () => {
  const client = new QueryClient();
  client.setQueryData(list, { issues: [issue] });
  client.setQueryData(detail, { issue });
  let finish!: () => void;
  const slow = client.fetchQuery({ queryKey: list, queryFn: () => new Promise(resolve => {
    finish = () => resolve({ issues: [issue] });
  }) }).catch(() => undefined);
  const moved = { ...issue, status: "DONE", revision: 3 };
  confirmIssue(client, moved);
  finish();
  await slow;
  confirmIssue(client, issue);
  expect(client.getQueryData(list)).toEqual({ issues: [moved] });
  expect(client.getQueryData(detail)).toEqual({ issue: moved });
  client.clear();
});

it("protects a published issue from a delayed initial empty list", async () => {
  const client = new QueryClient();
  let release!: () => void;
  const pending = client.fetchQuery({ queryKey: list, queryFn: () => new Promise(resolve => {
    release = () => resolve({ issues: [] });
  }) }).catch(() => undefined);
  confirmIssue(client, issue, true);
  release();
  await pending;
  expect(client.getQueryData(list)).toEqual({ issues: [issue] });
  client.clear();
});
