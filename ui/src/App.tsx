import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { NativeMenuBridge } from "./components/NativeMenuBridge";
import { LoginPage, OnboardingPage, RegisterPage } from "./pages/AuthPages";
import { CyclesPage, DocsPage } from "./pages/DocsAndCyclesPages";
import { IssuesPage } from "./pages/IssuesPage";
import { AccountPage } from "./pages/AccountPage";
import { CustomersPage } from "./pages/CustomersPage";
import {
  AnalyticsPage,
  SearchPage,
  SimpleResourcePage,
} from "./pages/PlanningAndOpsPages";
import { AgentsPage, ProjectsPage } from "./pages/ProjectsAndAgentsPages";
import { QuickCapturePage } from "./pages/QuickCapturePage";
import { RoadmapPage } from "./pages/RoadmapPage";
import { SettingsHubPage } from "./pages/SettingsHubPage";
import { InboxPage, TriagePage } from "./pages/TriageAndInboxPages";
import { DeletedIssuesPage, SavedViewsPage } from "./pages/ViewsAndDeletedPage";

export function App() {
  return (
    <BrowserRouter>
      <NativeMenuBridge />
      <Routes>
        <Route element={<LoginPage />} path="/login" />
        <Route element={<RegisterPage />} path="/register" />
        <Route element={<OnboardingPage />} path="/onboarding" />
        <Route element={<QuickCapturePage />} path="/quick-capture" />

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
    </BrowserRouter>
  );
}