import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppUpdaterProvider } from "./components/AppUpdater";
import { DesktopTitlebar } from "./components/DesktopTitlebar";
import { Layout } from "./components/Layout";
import { NativeMenuBridge } from "./components/NativeMenuBridge";
const LoginPage = lazy(() => import("./pages/AuthPages").then(m => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import("./pages/AuthPages").then(m => ({ default: m.RegisterPage })));
const OnboardingPage = lazy(() => import("./pages/AuthPages").then(m => ({ default: m.OnboardingPage })));
const IssuesPage = lazy(() => import("./pages/IssuesPage").then(m => ({ default: m.IssuesPage })));
const QuickCapturePage = lazy(() => import("./pages/QuickCapturePage").then(m => ({ default: m.QuickCapturePage })));
const PublicSharePage = lazy(() => import("./pages/PublicSharePage").then(m => ({ default: m.PublicSharePage })));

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
const TodayPage = lazy(() => import("./pages/TodayPage"));
const ReviewsPage = lazy(() => import("./pages/ReviewsPage"));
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
const ForgotPasswordPage = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.ResetPasswordPage })),
);
const InviteAcceptPage = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.InviteAcceptPage })),
);
const RequestStatus = lazy(() => import("./components/RequestInbox"));
const PasskeyBrowser = lazy(() => import("./pages/AuthPages").then(m=>({default:m.PasskeyBrowser})));
const PublicAskPage = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.PublicAskPage })),
);
const CustomerProgressPage = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.CustomerProgressPage })),
);
const MyIssuesPage = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.MyIssuesPage })),
);
const CanonicalWorkspaceRedirect = lazy(() =>
  import("./pages/WorkspaceExtrasPages").then((m) => ({ default: m.CanonicalWorkspaceRedirect })),
);
const OAuthAuthorizePage = lazy(() =>
  import("./pages/OAuthAuthorizePage").then((m) => ({ default: m.OAuthAuthorizePage })),
);
const McpHubPage = lazy(() =>
  import("./pages/McpHubPage").then((m) => ({ default: m.McpHubPage })),
);

const DirectoryPage = lazy(() =>
  import("./components/WorkspaceDirectory").then(m => ({ default: m.DirectoryPage })),
);

function RouteFallback() {
  return (
    <div className="flex h-full min-h-[240px] items-center justify-center p-8 text-[12px] text-muted">
      Loading view…
    </div>
  );
}

import { CloudGate, LiveUpdates, personal, WorkspaceHome } from "./components/CloudGate";

export function App() {
  return (
    <BrowserRouter>
      <AppUpdaterProvider>
        <CloudGate>
        <NativeMenuBridge />
        <div className="flex h-dvh w-full flex-col overflow-hidden overscroll-none bg-background text-foreground">
          <DesktopTitlebar />
          {personal && <LiveUpdates />}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Suspense fallback={<RouteFallback />}>
              <Routes>
          <Route element={<DirectoryPage />} path="/w/:workspaceId/directory" />
          <Route element={personal ? <Navigate replace to="/" /> : <PasskeyBrowser />} path="/passkey-browser" />
          <Route element={personal ? <WorkspaceHome /> : <Navigate replace to="/login" />} path="/" />
          <Route element={personal ? <WorkspaceHome /> : <LoginPage />} path="/login" />
          <Route element={personal ? <Navigate replace to="/" /> : <RegisterPage />} path="/register" />
          <Route element={personal ? <Navigate replace to="/" /> : <ForgotPasswordPage />} path="/forgot" />
          <Route element={personal ? <Navigate replace to="/" /> : <ResetPasswordPage />} path="/reset/:token" />
          <Route element={<InviteAcceptPage scope="team" />} path="/invite/:token" />
          <Route element={<InviteAcceptPage scope="workspace" />} path="/invite/workspace/:token" />
          <Route element={<RequestStatus />} path="/request-status" />
          <Route element={<PublicAskPage />} path="/ask/:token" />
          <Route element={<CustomerProgressPage />} path="/customer-progress" />
          <Route element={<OnboardingPage />} path="/onboarding" />
          <Route element={<QuickCapturePage />} path="/quick-capture" />
          <Route element={<PublicSharePage />} path="/share/:token" />
          <Route element={<OAuthAuthorizePage />} path="/oauth/authorize" />
          <Route element={<CanonicalWorkspaceRedirect target="account" />} path="/account" />
          <Route element={<CanonicalWorkspaceRedirect target="settings" />} path="/account/api" />
          <Route element={<CanonicalWorkspaceRedirect target="issues" />} path="/t" />
          <Route element={<CanonicalWorkspaceRedirect target="issues" />} path="/t/go" />
          <Route element={<CanonicalWorkspaceRedirect target="issue" />} path="/:workspaceSlug/issue/:identifier/*" />
          <Route element={<CanonicalWorkspaceRedirect target="issues" />} path="/:workspaceSlug/team/:teamKey/*" />
          <Route element={<CanonicalWorkspaceRedirect target="inbox" />} path="/:workspaceSlug/inbox" />
          <Route element={<CanonicalWorkspaceRedirect target="my-issues" />} path="/:workspaceSlug/my-issues/*" />
          <Route element={<CanonicalWorkspaceRedirect target="projects" />} path="/:workspaceSlug/project/*" />
          <Route element={<CanonicalWorkspaceRedirect target="projects" />} path="/:workspaceSlug/projects/*" />
          <Route element={<CanonicalWorkspaceRedirect target="cycles" />} path="/:workspaceSlug/cycle/*" />
          <Route element={<CanonicalWorkspaceRedirect target="views" />} path="/:workspaceSlug/view/*" />
          <Route element={<CanonicalWorkspaceRedirect target="docs" />} path="/:workspaceSlug/document/*" />
          <Route element={<CanonicalWorkspaceRedirect target="initiatives" />} path="/:workspaceSlug/initiatives" />
          <Route element={<CanonicalWorkspaceRedirect target="initiatives" />} path="/:workspaceSlug/initiative/*" />
          <Route element={<CanonicalWorkspaceRedirect target="settings" />} path="/:workspaceSlug/settings/*" />
          <Route element={<CanonicalWorkspaceRedirect target="docs" />} path="/w/:workspaceSlug/knowledge/*" />
          <Route element={<CanonicalWorkspaceRedirect target="issues" />} path="/w/:workspaceSlug" />

          <Route element={<Layout />} path="/resolve/issue/:identifier" />
          <Route element={<Layout />} path="/t/:teamSlug">
            <Route element={<TodayPage />} path="today" />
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
            <Route element={<MyIssuesPage />} path="my-issues" />
            <Route element={<MyIssuesPage />} path="my-issues/:tab" />
            <Route element={<SavedViewsPage />} path="views" />
            <Route element={<DocsPage />} path="docs" />
            <Route element={<CustomersPage />} path="customers" />
            <Route element={<AnalyticsPage />} path="insights" />
            <Route element={<McpHubPage />} path="mcp" />
            <Route element={<ReviewsPage />} path="reviews" />
            <Route element={<AgentsPage />} path="agents" />
            <Route element={<DeletedIssuesPage />} path="deleted" />
            <Route element={<AccountPage />} path="account" />
            <Route element={<SettingsHubPage />} path="settings" />
            <Route element={<Navigate replace to="today" />} index />
          </Route>

          <Route element={<Navigate replace to="/login" />} path="*" />
              </Routes>
            </Suspense>
          </div>
        </div>
        </CloudGate>
      </AppUpdaterProvider>
    </BrowserRouter>
  );
}
