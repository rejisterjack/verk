import {
  IconAccount,
  IconAgents,
  IconBoard,
  IconBolt,
  IconCalendar,
  IconCustomers,
  IconCycles,
  IconDocs,
  IconInbox,
  IconInitiatives,
  IconInsights,
  IconIssues,
  IconProjects,
  IconReleases,
  IconRoadmap,
  IconSearch,
  IconSettings,
  IconTrash,
  IconTriage,
  IconViews,
} from "./Icons";

export const destinations = [
  { group: "Personal", path: "today", label: "Today", Icon: IconCalendar, shortcut: "G H" },
  { group: "Personal", path: "inbox", label: "Inbox", Icon: IconInbox, shortcut: "G N" },
  { group: "Personal", path: "my-issues", label: "My issues", Icon: IconAccount, shortcut: "G Y" },
  { group: "Personal", path: "search", label: "Search", Icon: IconSearch, shortcut: "/" },
  { group: "Team", path: "issues", label: "Issues", Icon: IconIssues, shortcut: "G I" },
  { group: "Team", path: "board", label: "Board", Icon: IconBoard, shortcut: "G B" },
  { group: "Team", path: "projects", label: "Projects", Icon: IconProjects, shortcut: "G P" },
  { group: "Team", path: "docs", label: "Documents", Icon: IconDocs, shortcut: "G D" },
  { group: "Engineering", path: "agents", label: "Coding agents", Icon: IconAgents, shortcut: "G A" },
  { group: "Engineering", path: "reviews", label: "Code reviews", Icon: IconIssues, shortcut: "" },
  { group: "Engineering", path: "mcp", label: "MCP Hub", Icon: IconBolt, shortcut: "G M" },
  { group: "Planning", path: "triage", label: "Triage", Icon: IconTriage, shortcut: "G T" },
  { group: "Planning", path: "views", label: "Saved views", Icon: IconViews, shortcut: "G V" },
  { group: "Planning", path: "cycles", label: "Cycles", Icon: IconCycles, shortcut: "G C" },
  { group: "Planning", path: "roadmap", label: "Roadmap", Icon: IconRoadmap, shortcut: "G R" },
  { group: "Planning", path: "initiatives", label: "Initiatives", Icon: IconInitiatives, shortcut: "" },
  { group: "Planning", path: "releases", label: "Releases", Icon: IconReleases, shortcut: "" },
  { group: "Resources", path: "customers", label: "Customers", Icon: IconCustomers, shortcut: "" },
  { group: "Resources", path: "insights", label: "Analytics", Icon: IconInsights, shortcut: "" },
  { group: "Resources", path: "deleted", label: "Recently deleted", Icon: IconTrash, shortcut: "" },
  { group: "More", path: "account", label: "Account", Icon: IconAccount, shortcut: "" },
  { group: "More", path: "settings", label: "Settings", Icon: IconSettings, shortcut: "G S" },
];

export const sections = [...new Set(destinations.map((item) => item.group))];

export function resultPath(
  base: string,
  hit: { id: string; kind: string; resourceId?: string; issueId?: string | null },
) {
  const type = hit.kind.toLowerCase();
  const id = encodeURIComponent(hit.issueId ?? hit.resourceId ?? hit.id);
  if (type.includes("project")) return `${base}/projects?project=${id}`;
  if (type.includes("doc")) return `${base}/docs?document=${id}`;
  return `${base}/issues?issue=${id}`;
}