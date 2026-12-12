import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import type { Expense, TranscriptionResult } from "./types";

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
  expenseSavePolicy: "save_clear_ask_missing" | "save_best_effort" | "confirm" = "save_clear_ask_missing",
  parseResults: TranscriptionResult[] = [{
    transcript: "Lunch 120",
    expense: { amount: 120, category: "Food", description: "Lunch" },
  }],
) {
  let parseResultIndex = 0;
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/auth/session")) return jsonResponse(authSession);
    if (url.endsWith("/api/auth/logout") && init?.method === "POST") return new Response(null, { status: 204 });
    if (url.endsWith("/api/health")) return jsonResponse({ status: "ok" });
    if (url.endsWith("/api/preferences") && init?.method === "PUT") {
      return jsonResponse({ expenseSavePolicy: JSON.parse(String(init.body)).expenseSavePolicy });
    }
    if (url.endsWith("/api/preferences")) return jsonResponse({ expenseSavePolicy });
    if (url.endsWith("/api/categories")) return jsonResponse({ categories: ["Food", "Transport"] });
    if (url.includes("/api/expenses?")) return jsonResponse({ expenses });
    if (url.endsWith("/api/expenses") && init?.method === "POST") {
      return jsonResponse({ expense: { ...saved, ...JSON.parse(String(init.body)) } }, 201);
    }
    if (url.endsWith("/api/parse-expense")) {
      const index = Math.min(parseResultIndex, parseResults.length - 1);
      parseResultIndex += 1;
      return jsonResponse(parseResults[index]);
    }
    if (url.endsWith("/api/transcribe")) {
      return jsonResponse({
        transcript: "Bus ticket 40 rupees",
        expense: { amount: 40, category: "Transport", description: "Bus ticket" },
      });
    }
    if (url.endsWith("/api/expenses/1") && init?.method === "PUT") {
      return jsonResponse({ expense: { ...saved, description: "Updated lunch" } });
    }
    if (url.endsWith("/api/expenses/1") && init?.method === "DELETE") return new Response(null, { status: 204 });
    throw new Error(`Unexpected request: ${init?.method || "GET"} ${url}`);
  });
}

describe("expense manager", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  it("adds a separate bot page that saves a clear text expense immediately", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch();
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Expense bot" }));
    await user.type(await screen.findByLabelText("Describe an expense"), "Lunch 120 rupees");
    await user.click(screen.getByRole("button", { name: "Send expense" }));

    expect(await screen.findByText("Saved ₹120.00 for Lunch.")).toBeInTheDocument();
    const parseCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith("/api/parse-expense"));
    expect(JSON.parse(String(parseCall?.[1]?.body))).toEqual({ messages: ["Lunch 120 rupees"] });
    const saveCall = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith("/api/expenses") && init?.method === "POST");
    expect(JSON.parse(String(saveCall?.[1]?.body))).toMatchObject({
      amount: 120,
      category: "Food",
      description: "Lunch",
    });
  });

  it("supports voice entry on the bot page and saves the transcription directly", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch();
    vi.stubGlobal("fetch", fetchMock);
    class MockMediaRecorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = "recording";
        this.ondataavailable?.({ data: new Blob(["audio"]) } as BlobEvent);
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", MockMediaRecorder);
    const source = { connect: vi.fn(), disconnect: vi.fn() };
    const analyser = {
      fftSize: 2048,
      smoothingTimeConstant: 0,
      getByteTimeDomainData: (samples: Uint8Array) => samples.fill(128),
    };
    class MockAudioContext {
      state = "running";
      addEventListener = vi.fn();
      removeEventListener = vi.fn();
      createMediaStreamSource() {
        return source;
      }

      createAnalyser() {
        return analyser;
      }

      close = vi.fn().mockResolvedValue(undefined);
      resume = vi.fn().mockResolvedValue(undefined);
    }
    vi.stubGlobal("AudioContext", MockAudioContext);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    });
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Expense bot" }));
    await user.click(screen.getByRole("button", { name: "Record expense" }));
    expect(await screen.findByRole("img", { name: "Live microphone audio waveform" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Stop recording expense" }));

    expect(await screen.findByText("Saved ₹40.00 for Bus ticket.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith("/api/transcribe") && init?.method === "POST")).toBe(true);
  });

  it("asks for a missing amount and uses the reply to complete the expense", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch([], undefined, "save_clear_ask_missing", [
      { transcript: "Tea", expense: { amount: null, category: "Food", description: "Tea" } },
      { transcript: "Tea 25 rupees", expense: { amount: 25, category: "Food", description: "Tea" } },
    ]);
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Expense bot" }));
    const input = await screen.findByLabelText("Describe an expense");
    await user.type(input, "Tea");
    await user.click(screen.getByRole("button", { name: "Send expense" }));
    expect(await screen.findByText("I couldn’t identify the amount. How much did you spend?")).toBeInTheDocument();

    await user.type(input, "25 rupees");
    await user.click(screen.getByRole("button", { name: "Send expense" }));
    expect(await screen.findByText("Saved ₹25.00 for Tea.")).toBeInTheDocument();
    const parseCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/api/parse-expense"));
    expect(JSON.parse(String(parseCalls[1]?.[1]?.body))).toEqual({ messages: ["Tea", "25 rupees"] });
  });

  it("waits for confirmation when that save policy is selected", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch([], undefined, "confirm");
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Expense bot" }));
    await user.type(await screen.findByLabelText("Describe an expense"), "Lunch 120 rupees");
    await user.click(screen.getByRole("button", { name: "Send expense" }));
    expect(await screen.findByRole("heading", { name: "Review before saving" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith("/api/expenses") && init?.method === "POST")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Confirm and save" }));
    expect(await screen.findByText("Saved ₹120.00 for Lunch.")).toBeInTheDocument();
  });

  it("offers all three bot save policies in account settings", async () => {
    const user = userEvent.setup();
    const fetchMock = mockFetch();
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("radio", { name: /Auto-save clear entries/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Auto-save with best effort/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Review before saving/ })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Review before saving/ }));

    await waitFor(() => {
      const update = fetchMock.mock.calls.find(([input, init]) => String(input).endsWith("/api/preferences") && init?.method === "PUT");
      expect(JSON.parse(String(update?.[1]?.body))).toEqual({ expenseSavePolicy: "confirm" });
    });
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
