import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../lib/api";
import { Dialog } from "./Dialog";
import { Button, LoadError } from "./UI";
import { useReportError } from "./Toast";

const kinds = ["MENTIONED", "ASSIGNED", "REMINDER", "COMMENTED", "STATUS_CHANGED", "SUBSCRIBED"];
const channels = ["mutedTypes", "emailMuted", "browserMuted"] as const;
type Prefs = Record<(typeof channels)[number], string[]> & { emailMode: string; updatedAt: string | null };
function Editor({
  value,
  save,
  pending,
}: {
  value: Prefs;
  save: (prefs: Prefs) => void;
  pending: boolean;
}) {
  const [prefs, set] = useState(value);
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save(prefs);
      }}
    >
      <p className="text-xs text-muted">
        These settings apply to all your teams. You can still read muted activity in your inbox.
      </p>
      <label className="flex items-center justify-between gap-2">
        Email delivery
        <select
          className="rounded-md border border-separator bg-surface p-2"
          value={prefs.emailMode}
          onChange={(e) => set({ ...prefs, emailMode: e.target.value })}
        >
          <option value="off">Off</option>
          <option value="immediate">Individual alerts</option>
          <option value="daily">Daily digest at midnight UTC</option>
        </select>
      </label>
      <p className="text-xs text-muted">
        Email requires a configured mail relay. Alerts include the number of unread updates and omit issue
        details.
      </p>
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th className="py-2 text-left">Activity</th>
            <th>Allow alerts</th>
            <th>Email</th>
            <th>Desktop</th>
          </tr>
        </thead>
        <tbody>
          {kinds.map((kind) => (
            <tr key={kind} className="border-t border-separator">
              <th scope="row" className="py-2 text-left font-normal capitalize">
                {kind.replaceAll("_", " ").toLowerCase()}
              </th>
              {channels.map((channel, i) => (
                <td className="text-center" key={channel}>
                  <input
                    type="checkbox"
                    aria-label={kind + " " + ["allow alerts", "email", "desktop"][i]}
                    disabled={i !== 0 && prefs.mutedTypes.includes(kind)}
                    checked={!prefs[channel].includes(kind) && !prefs.mutedTypes.includes(kind)}
                    onChange={(e) =>
                      set({
                        ...prefs,
                        [channel]: e.target.checked
                          ? prefs[channel].filter((t) => t !== kind)
                          : [...prefs[channel], kind],
                      })
                    }
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={pending}>
          Save preferences
        </Button>
      </div>
    </form>
  );
}
export function DeliveryPreferences({ team }: { team: string }) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const report = useReportError();
  const path = "/api/teams/" + team + "/notifications/preferences";
  const prefs = useQuery({
    queryKey: [path],
    enabled: open,
    queryFn: () => apiFetch<Prefs>(path),
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: (value: Prefs) => apiFetch<Prefs>(path, { method: "PUT", body: JSON.stringify(value) }),
    onSuccess: (value) => {
      client.setQueryData([path], value);
      setOpen(false);
    },
    onError: report,
  });
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Delivery settings
      </Button>
      {open && (
        <Dialog title="Notification preferences" onClose={() => setOpen(false)}>
          {prefs.isError ? (
            <LoadError query={prefs} />
          ) : prefs.data ? (
            <Editor
              key={prefs.data.updatedAt}
              value={prefs.data}
              save={(value) => save.mutate(value)}
              pending={save.isPending}
            />
          ) : (
            <p>Loading preferences…</p>
          )}
        </Dialog>
      )}
    </>
  );
}
