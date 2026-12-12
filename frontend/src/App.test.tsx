import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import type { Expense } from "./types";

type AuthSession = { required: boolean; authenticated: boolean; email: string | null };

const saved: Expense = {
  id: 1,
  amount: 80,
  category: "Food",
  description: "Idli and coffee",
  occurredAt: "2026-12-08T06:30:00.000Z",
  transcript: null,
  createdAt: "2026-12-08T06:30:00.000Z",
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function mockFetch(
  expenses: Expense[] = [],
  authSession: AuthSession = { required: false, authenticated: true, email: null },
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/auth/session")) return jsonResponse(authSession);
    if (url.endsWith("/api/auth/logout") && init?.method === "POST") return new Response(null, { status: 204 });
    if (url.endsWith("/api/health")) return jsonResponse({ status: "ok" });
    if (url.endsWith("/api/categories")) return jsonResponse({ categories: ["Food", "Transport"] });
    if (url.includes("/api/expenses?")) return jsonResponse({ expenses });
    if (url.endsWith("/api/expenses") && init?.method === "POST") {
      return jsonResponse({ expense: saved }, 201);
    }
    if (url.endsWith("/api/expenses/1") && init?.method === "PUT") {
      return jsonResponse({ expense: { ...saved, description: "Updated lunch" } });
    }
    if (url.endsWith("/api/expenses/1") && init?.method === "DELETE") return new Response(null, { status: 204 });
    throw new Error(`Unexpected request: ${init?.method || "GET"} ${url}`);
  });
}

describe("expense manager", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch());
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  });

  it("supports manual entry and sends the expected expense payload", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch();
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await user.type(await screen.findByLabelText("Amount in rupees"), "125");
    await user.type(screen.getByPlaceholderText("e.g. Filter coffee & idli"), "Lunch");
    await user.click(screen.getByRole("button", { name: "Save expense" }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
      expect(post).toBeDefined();
      expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
        amount: 125,
        category: "Food",
        description: "Lunch",
        occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*\.000Z$/),
      });
    });
    expect(await screen.findByText("Expense saved.")).toBeInTheDocument();
  });

  it("shows Google sign-in without loading private expense data when unauthenticated", async () => {
    const fetchMock = mockFetch([], { required: true, authenticated: false, email: null });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    expect(await screen.findByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", "/api/auth/google");
    expect(screen.getByText(/No Gmail or mailbox access is requested/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/expenses"))).toBe(false);
  });

  it("lets the authenticated owner sign out", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch([], { required: true, authenticated: true, email: "owner@example.com" });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("link", { name: "Continue with Google" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith("/api/auth/logout") && init?.method === "POST",
    )).toBe(true);
  });

  it("loads expenses and allows editing and deleting an item", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch([saved]);
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    expect(await screen.findByText("Idli and coffee")).toBeInTheDocument();
    expect(screen.getAllByText("₹80.00").length).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole("button", { name: "Edit Idli and coffee" }));
    expect(screen.getByLabelText("Amount in rupees")).toHaveValue(80);
    await user.clear(screen.getByPlaceholderText("e.g. Filter coffee & idli"));
    await user.type(screen.getByPlaceholderText("e.g. Filter coffee & idli"), "Updated lunch");
    await user.click(screen.getByRole("button", { name: "Update expense" }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => call[1]?.method === "PUT")).toBe(true));

    await user.click(screen.getByRole("button", { name: "Delete Idli and coffee" }));
    await waitFor(() => expect(fetchMock.mock.calls.some((call) => call[1]?.method === "DELETE")).toBe(true));
  });

  it("explains when voice recording is unavailable", async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: undefined });
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Start voice recording" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Voice recording isn’t supported");
  });

  it("explains that HTTPS is required before requesting microphone access", async () => {
    const user = userEvent.setup();
    const getUserMedia = vi.fn();
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    vi.stubGlobal("MediaRecorder", class {});
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Start voice recording" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Microphone access requires HTTPS");
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it("explains when microphone permission is denied", async () => {
    const user = userEvent.setup();
    vi.stubGlobal("MediaRecorder", class {});
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new DOMException("Permission denied", "NotAllowedError")) },
    });
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Start voice recording" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Microphone permission was denied");
    expect(screen.getByPlaceholderText("e.g. Filter coffee & idli")).toBeInTheDocument();
  });

  it("shows a clear cue only after microphone access and recording have started", async () => {
    const user = userEvent.setup();
    let provideStream: ((stream: MediaStream) => void) | undefined;
    const streamRequest = new Promise<MediaStream>((resolve) => {
      provideStream = resolve;
    });
    const stream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    class MockMediaRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }

    vi.stubGlobal("MediaRecorder", MockMediaRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(() => streamRequest) },
    });
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Start voice recording" }));
    expect(screen.getByText("Requesting microphone…")).toBeInTheDocument();
    expect(screen.getByText("Please wait for the recording cue before you speak.")).toBeInTheDocument();

    provideStream?.(stream);
    expect(await screen.findByText("Recording now — speak")).toBeInTheDocument();
    expect(screen.getByText("Say “காலை டிபன் 80 ரூபாய்” or “bus ticket 40 rupees” now.")).toBeInTheDocument();
  });
});
