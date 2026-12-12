export const DEFAULT_CATEGORIES = [
  "Food",
  "Transport",
  "Utilities",
  "Entertainment",
  "Health",
  "Miscellaneous",
];

export interface Expense {
  id: number;
  amount: number;
  category: string;
  description: string;
  occurredAt: string;
  transcript: string | null;
  createdAt: string;
}

export interface ExpenseInput {
  amount: number;
  category: string;
  description: string;
  occurredAt: string;
  transcript?: string | null;
}

export interface TranscriptionResult {
  transcript: string;
  expense: {
    amount: number | null;
    category: string | null;
    description: string;
  };
}

export type ExpenseSavePolicy = "save_clear_ask_missing" | "save_best_effort" | "confirm";
