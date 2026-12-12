import type { Expense, ExpenseInput, ExpenseSavePolicy, TranscriptionResult } from "./types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, init);
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  authSession: () => request<{ required: boolean; authenticated: boolean; email: string | null }>("/api/auth/session"),
  logout: () => request<void>("/api/auth/logout", { method: "POST" }),
  health: () => request<{ status: string }>("/api/health"),
  preferences: () => request<{ expenseSavePolicy: ExpenseSavePolicy }>("/api/preferences"),
  updatePreferences: (expenseSavePolicy: ExpenseSavePolicy) =>
    request<{ expenseSavePolicy: ExpenseSavePolicy }>("/api/preferences", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expenseSavePolicy }),
    }),
  categories: async () => (await request<{ categories: string[] }>("/api/categories")).categories,
  expenses: async (from: string, to: string) => {
    const params = new URLSearchParams({ from, to });
    return (await request<{ expenses: Expense[] }>(`/api/expenses?${params}`)).expenses;
  },
  createExpense: async (expense: ExpenseInput) =>
    (await request<{ expense: Expense }>("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(expense),
    })).expense,
  updateExpense: async (id: number, expense: ExpenseInput) =>
    (await request<{ expense: Expense }>(`/api/expenses/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(expense),
    })).expense,
  deleteExpense: (id: number) =>
    request<void>(`/api/expenses/${id}`, { method: "DELETE" }),
  transcribe: (audio: Blob) => {
    const body = new FormData();
    body.append("audio", audio, "expense-recording.webm");
    return request<TranscriptionResult>("/api/transcribe", { method: "POST", body });
  },
  parseExpense: (messages: string[]) =>
    request<TranscriptionResult>("/api/parse-expense", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages }),
    }),
};

export function formatINR(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}
