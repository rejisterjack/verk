import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { NativeMenuBridge } from "./components/NativeMenuBridge";
import { LoginPage, OnboardingPage, RegisterPage } from "./pages/AuthPages";
import { IssuesPage } from "./pages/IssuesPage";
import { QuickCapturePage } from "./pages/QuickCapturePage";
import { PublicSharePage } from "./pages/PublicSharePage";

const CyclesPage = lazy(() =>
  import("./pages/DocsAndCyclesPages").then((m) => ({ default: m.CyclesPage })),
);
const DocsPage = lazy(() =>
  import("./pages/DocsAndCyclesPages").then((m) => ({ default: m.DocsPage })),
);
const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })),
);
const CustomersPage = lazy(() =>
  import("./pages/CustomersPage").then((m) => ({ default: m.CustomersPage })),
);
const AnalyticsPage = lazy(() =>
  import("./pages/PlanningAndOpsPages").then((m) => ({ default: m.AnalyticsPage })),
);
const SearchPage = lazy(() =>
  import("./pages/PlanningAndOpsPages").then((m) => ({ default: m.SearchPage })),
);
const SimpleResourcePage = lazy(() =>
  import("./pages/PlanningAndOpsPages").then((m) => ({ default: m.SimpleResourcePage })),
);
const AgentsPage = lazy(() =>
  import("./pages/ProjectsAndAgentsPages").then((m) => ({ default: m.AgentsPage })),
);
const ProjectsPage = lazy(() =>
  import("./pages/ProjectsAndAgentsPages").then((m) => ({ default: m.ProjectsPage })),
);
const RoadmapPage = lazy(() =>
  import("./pages/RoadmapPage").then((m) => ({ default: m.RoadmapPage })),
);
const SettingsHubPage = lazy(() =>
  import("./pages/SettingsHubPage").then((m) => ({ default: m.SettingsHubPage })),
);
const InboxPage = lazy(() =>
  import("./pages/TriageAndInboxPages").then((m) => ({ default: m.InboxPage })),
);
const TriagePage = lazy(() =>
  import("./pages/TriageAndInboxPages").then((m) => ({ default: m.TriagePage })),
);
const DeletedIssuesPage = lazy(() =>
  import("./pages/ViewsAndDeletedPage").then((m) => ({ default: m.DeletedIssuesPage })),
);
const SavedViewsPage = lazy(() =>
  import("./pages/ViewsAndDeletedPage").then((m) => ({ default: m.SavedViewsPage })),
);

function RouteFallback() {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center p-8 text-[12px] text-muted">
      Loading view…
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <NativeMenuBridge />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route element={<LoginPage />} path="/login" />
          <Route element={<RegisterPage />} path="/register" />
          <Route element={<OnboardingPage />} path="/onboarding" />
          <Route element={<QuickCapturePage />} path="/quick-capture" />
          <Route element={<PublicSharePage />} path="/share/:token" />

          <Route element={<Layout />} path="/t/:teamSlug">
            <Route element={<IssuesPage mode="list" />} path="issues" />
            <Route element={<IssuesPage mode="board" />} path="board" />
            <Route element={<TriagePage />} path="triage" />
            <Route element={<InboxPage />} path="inbox" />
            <Route element={<SearchPage />} path="search" />
            <Route element={<CyclesPage />} path="cycles" />
            <Route element={<ProjectsPage />} path="projects" />
            <Route element={<RoadmapPage />} path="roadmap" />
            <Route
              element={
                <SimpleResourcePage
                  createLabel="New initiative name"
                  endpoint="initiatives"
                  listKey="initiatives"
                  title="Initiatives"
                />
              }
              path="initiatives"
            />
            <Route
              element={
                <SimpleResourcePage
                  createLabel="New release name"
                  endpoint="releases"
                  listKey="releases"
                  title="Releases"
                />
              }
              path="releases"
            />
            <Route element={<SavedViewsPage />} path="views" />
            <Route element={<DocsPage />} path="docs" />
            <Route element={<CustomersPage />} path="customers" />
            <Route element={<AnalyticsPage />} path="insights" />
            <Route element={<AgentsPage />} path="agents" />
            <Route element={<DeletedIssuesPage />} path="deleted" />
            <Route element={<AccountPage />} path="account" />
            <Route element={<SettingsHubPage />} path="settings" />
            <Route element={<Navigate replace to="issues" />} index />
          </Route>

          <Route element={<Navigate replace to="/login" />} path="*" />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
