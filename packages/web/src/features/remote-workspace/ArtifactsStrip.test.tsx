import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { TaskArtifact } from "@vibe-code/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as client from "../../api/client";
import { ArtifactsStrip } from "./WorkspaceViews";

const makeArtifact = (overrides: Partial<TaskArtifact>): TaskArtifact => ({
  id: "art-1",
  taskId: "task-1",
  runId: "run-1",
  kind: "docs",
  title: "Evidência",
  uri: "/artifacts/file",
  metadata: null,
  createdAt: "2026-11-28T12:00:00Z",
  downloadUrl: "/api/tasks/task-1/artifacts/art-1/file",
  ...overrides,
});

function renderStrip(taskId = "task-1") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ArtifactsStrip taskId={taskId} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ArtifactsStrip", () => {
  it("renders buttons instead of target=_blank links and opens an image modal", async () => {
    vi.spyOn(client, "getApiKey").mockReturnValue("secret-key");
    vi.spyOn(client.api.tasks, "artifacts").mockResolvedValue([
      makeArtifact({
        id: "img-1",
        title: "Desktop screenshot",
        fileName: "desktop-1440.png",
        mimeType: "image/png",
        sizeBytes: 24576,
        downloadUrl: "/api/tasks/task-1/artifacts/img-1/file",
      }),
    ]);

    const { container } = renderStrip();
    const button = await screen.findByRole("button", { name: "Desktop screenshot" });
    expect(container.querySelector('a[target="_blank"]')).toBeNull();

    fireEvent.click(button);

    const dialog = await screen.findByRole("dialog");
    expect(dialog.classList.contains("rw-dialog")).toBe(true);
    expect(screen.getByRole("heading", { name: "desktop-1440.png" })).toBeTruthy();
    expect(screen.getByText(/24 KB/)).toBeTruthy();

    const downloadLink = screen.getByRole("link", { name: "Baixar" });
    expect(downloadLink.getAttribute("href")).toBe(
      "/api/tasks/task-1/artifacts/img-1/file?api_key=secret-key"
    );
    expect(downloadLink.getAttribute("download")).toBe("desktop-1440.png");

    const previewImg = dialog.querySelector("img.rw-artifact-image");
    expect(previewImg?.getAttribute("src")).toBe(
      "/api/tasks/task-1/artifacts/img-1/file?api_key=secret-key"
    );

    // Clicking inside the dialog surface does not close it
    fireEvent.click(screen.getByRole("heading", { name: "desktop-1440.png" }));
    expect(screen.queryByRole("dialog")).not.toBeNull();

    // Clicking the backdrop (dialog element itself) closes it
    fireEvent.click(dialog);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("fetches and previews text files inside a scrollable pre and handles errors", async () => {
    vi.spyOn(client, "getApiKey").mockReturnValue("tok-123");
    vi.spyOn(client.api.tasks, "artifacts").mockResolvedValue([
      makeArtifact({
        id: "txt-1",
        title: "Evidence Report",
        fileName: "EVIDENCE.md",
        mimeType: "text/markdown",
        sizeBytes: 2048,
        downloadUrl: "/api/tasks/task-1/artifacts/txt-1/file",
      }),
      makeArtifact({
        id: "log-1",
        title: "Build Log",
        fileName: "build.log",
        mimeType: "application/octet-stream",
        sizeBytes: 512,
        downloadUrl: "/api/tasks/task-1/artifacts/log-1/file",
      }),
    ]);

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("# Report\nAll checks passed", { status: 200 }))
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }));

    renderStrip();
    fireEvent.click(await screen.findByRole("button", { name: "EVIDENCE.md" }));

    const pre = await screen.findByText(/All checks passed/);
    expect(pre.tagName).toBe("PRE");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tasks/task-1/artifacts/txt-1/file?api_key=tok-123",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );

    // Close via Escape key
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();

    // Open second text file (.log) which fails with 404
    fireEvent.click(screen.getByRole("button", { name: "build.log" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/HTTP 404/)).toBeTruthy();

    // Close via close button
    fireEvent.click(screen.getByRole("button", { name: "Fechar visualização" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows a download fallback for non-image, non-text binary files", async () => {
    vi.spyOn(client, "getApiKey").mockReturnValue(null);
    vi.spyOn(client.api.tasks, "artifacts").mockResolvedValue([
      makeArtifact({
        id: "bin-1",
        title: "Archive",
        fileName: "bundle.zip",
        mimeType: "application/zip",
        sizeBytes: 102400,
        downloadUrl: "/api/tasks/task-1/artifacts/bin-1/file",
      }),
    ]);

    renderStrip();
    fireEvent.click(await screen.findByRole("button", { name: "bundle.zip" }));

    await screen.findByRole("dialog");
    expect(screen.getByText(/Pré-visualização indisponível/)).toBeTruthy();
    const binaryDownload = screen.getByRole("link", { name: "Baixar arquivo" });
    expect(binaryDownload.getAttribute("href")).toBe("/api/tasks/task-1/artifacts/bin-1/file");
    expect(binaryDownload.getAttribute("download")).toBe("bundle.zip");
  });
});
