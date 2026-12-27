import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PublicAskPage, ResetPasswordPage } from "./WorkspaceExtrasPages";

afterEach(() => vi.unstubAllGlobals());

function openPage(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/ask/:token" element={<PublicAskPage />} />
          <Route path="/reset/:token" element={<ResetPasswordPage />} />
          <Route path="/login" element={<h1>Login</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("sends the one-time token and new password before returning to login", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal("fetch", request);
  openPage("/reset/test-token");
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "test password" } });
  fireEvent.click(screen.getByRole("button", { name: "Update password" }));
  expect(await screen.findByText("Login")).toBeVisible();
  expect(request).toHaveBeenCalledWith("/api/auth/reset-password", expect.objectContaining({
    method: "POST", body: JSON.stringify({ token: "test-token", newPassword: "test password" }),
  }));
});

it("passes the requester's email to Ask and shows the confirmed issue number", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ heading: "Ask Engineering" }))
    .mockResolvedValueOnce(Response.json({ issueId: "private-id", number: 42 }));
  vi.stubGlobal("fetch", request);
  openPage("/ask/test-token");
  expect(await screen.findByText("Ask Engineering")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Summary"), { target: { value: "A request" } });
  fireEvent.change(screen.getByLabelText("Your email (optional)"), { target: { value: "user@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit request" }));
  expect(await screen.findByText("#42")).toBeVisible();
  expect(screen.queryByText("private-id")).toBeNull();
  expect(request).toHaveBeenLastCalledWith("/api/ask/test-token", expect.objectContaining({
    method: "POST", body: JSON.stringify({ title: "A request", description: "", email: "user@example.test" }),
  }));
});
