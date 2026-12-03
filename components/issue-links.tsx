"use client";

import type { Key } from "@heroui/react";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useEffect, useState } from "react";

import { SelectField } from "@/components/ui/select-field";

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type Link = {
  id: string;
  kind: string;
  url: string;
  title?: string;
  description?: string;
  checkName?: string;
  checkStatus?: string;
  checkUrl?: string;
  deployEnvironment?: string;
  deployStatus?: string;
  deployUrl?: string;
};

export function IssueLinks({
  teamId,
  issueId,
}: {
  teamId: string;
  issueId: string;
}) {
  const [links, setLinks] = useState<Link[]>([]);
  const [kind, setKind] = useState<Key>("figma");
  const [url, setUrl] = useState("");

  async function load() {
    const res = await fetch(`/api/teams/${teamId}/issues/${issueId}/links`, {
      credentials: "same-origin",
    });

    if (!res.ok) return;
    const data = await res.json();

    setLinks(data.links ?? []);
  }

  useEffect(() => {
    void load();
  }, [teamId, issueId]);

  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold">Links</h2>
      <ul className="mt-2 space-y-1 text-sm">
        {links.map((link) => (
          <li
            key={link.id}
            className="rounded-lg border border-separator px-3 py-2"
          >
            <div className="flex items-start justify-between gap-2">
              <a
                className="min-w-0"
                href={link.url}
                rel="noreferrer"
                target="_blank"
              >
                <p className="text-[11px] uppercase tracking-wide text-muted">
                  {link.kind} · {hostOf(link.url)}
                </p>
                <p className="font-medium text-accent">
                  {link.title || link.url}
                </p>
                {link.description ? (
                  <p className="text-[12px] text-muted">{link.description}</p>
                ) : null}
                {link.checkStatus ? (
                  <p className="text-[12px] text-muted">
                    Check {link.checkName}: {link.checkStatus}
                  </p>
                ) : null}
                {link.deployStatus ? (
                  <p className="text-[12px] text-muted">
                    Deploy {link.deployEnvironment}: {link.deployStatus}
                  </p>
                ) : null}
              </a>
              <Button
                size="sm"
                variant="danger"
                onPress={() => {
                  void fetch(`/api/teams/${teamId}/issues/${issueId}/links`, {
                    method: "DELETE",
                    credentials: "same-origin",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id: link.id }),
                  }).then(() => load());
                }}
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-2 grid grid-cols-[minmax(7rem,9rem)_minmax(0,1fr)_auto] items-end gap-2">
        <SelectField
          fullWidth
          label="Kind"
          name="linkKind"
          options={[
            { id: "figma", label: "Figma" },
            { id: "sentry", label: "Sentry" },
            { id: "link", label: "Link" },
          ]}
          value={kind}
          onChange={(key) => setKind(key ?? "figma")}
        />
        <TextField fullWidth name="url" value={url} onChange={setUrl}>
          <Label>URL</Label>
          <Input placeholder="https://" />
        </TextField>
        <Button
          size="sm"
          type="button"
          onPress={() => {
            void fetch(`/api/teams/${teamId}/issues/${issueId}/links`, {
              method: "POST",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ kind: String(kind), url }),
            }).then(() => {
              setUrl("");
              void load();
            });
          }}
        >
          Add
        </Button>
      </div>
    </section>
  );
}
