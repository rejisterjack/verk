import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicSharePage } from "./PublicSharePage";

function renderShare() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/share/token-value"]}>
        <Routes>
          <Route element={<PublicSharePage />} path="/share/:token" />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("PublicSharePage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("renders only the approved public snapshot", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      documentId: "doc-1",
      title: "Approved handbook",
      body: "Public body",
      scope: "VIEW",
    }));
    vi.stubGlobal("fetch", fetchMock);
    renderShare();

    expect(await screen.findByRole("heading", { name: "Approved handbook" })).toBeVisible();
    expect(screen.getByText("Public body")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/share/token-value",
      expect.objectContaining({ credentials: "omit" }),
    );
  });

  it("does not distinguish invalid, expired, or revoked links", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    renderShare();
    expect(await screen.findByRole("heading", { name: "Document unavailable" })).toBeVisible();
    expect(screen.getByText("The link may be invalid, expired, or revoked.")).toBeVisible();
  });
});
