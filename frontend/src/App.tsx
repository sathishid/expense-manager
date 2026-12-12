import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  CircleHelp,
  LayoutDashboard,
  LoaderCircle,
  Mic,
  MicOff,
  MessageCircle,
  Pencil,
  Plus,
  ReceiptText,
  Settings2,
  Sparkles,
  Trash2,
  Wallet,
} from "lucide-react";
import { api, formatINR } from "./api";
import { DEFAULT_CATEGORIES, type Expense, type ExpenseInput, type ExpenseSavePolicy } from "./types";
import ExpenseBot from "./ExpenseBot";
import VoiceWaveform from "./VoiceWaveform";

type Draft = {
  amount: string;
  category: string;
  description: string;
  occurredAt: string;
  transcript: string;
};

function localDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateInputFromISO(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? localDate() : localDate(date);
}

function currentMonthRange(): { from: string; to: string } {
  const now = new Date();
  return {
    from: localDate(new Date(now.getFullYear(), now.getMonth(), 1)),
    to: localDate(now),
  };
}

function makeDraft(category = DEFAULT_CATEGORIES[0]): Draft {
  return { amount: "", category, description: "", occurredAt: localDate(), transcript: "" };
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function friendlyMicError(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Microphone permission was denied. Allow microphone access in your browser settings, or enter the expense manually.";
  }
  if (error instanceof DOMException && error.name === "NotFoundError") {
    return "No microphone was found. You can still add this expense using the form.";
  }
  return "Could not access the microphone. Check your device permissions, or enter the expense manually.";
}

export default function App() {
  const initialRange = useMemo(currentMonthRange, []);
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [draft, setDraft] = useState<Draft>(() => makeDraft());
  const [editingId, setEditingId] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingStream, setRecordingStream] = useState<MediaStream | null>(null);
  const [recordingAudioContext, setRecordingAudioContext] = useState<AudioContext | null>(null);
  const [startingRecording, setStartingRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [loadingExpenses, setLoadingExpenses] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [authLoading, setAuthLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticatedEmail, setAuthenticatedEmail] = useState<string | null>(null);
  const [authLoadError, setAuthLoadError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [activePage, setActivePage] = useState<"dashboard" | "bot" | "settings">("dashboard");
  const [expenseSavePolicy, setExpenseSavePolicy] = useState<ExpenseSavePolicy>("save_clear_ask_missing");
  const [loadingPreferences, setLoadingPreferences] = useState(true);
  const [savingPreference, setSavingPreference] = useState(false);
  const [preferenceMessage, setPreferenceMessage] = useState("");
  const [preferenceError, setPreferenceError] = useState("");
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    let active = true;
    api.authSession().then(
      (session) => {
        if (!active) return;
        setAuthRequired(session.required);
        setAuthenticatedEmail(session.authenticated ? session.email : null);
        setAuthLoading(false);
      },
      () => {
        if (!active) return;
        setAuthLoadError("We couldn’t verify your sign-in. Please refresh the page and try again.");
        setAuthLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authLoading || authLoadError || (authRequired && !authenticatedEmail)) return;
    let active = true;
    setLoadingPreferences(true);
    api.preferences().then(
      ({ expenseSavePolicy: policy }) => {
        if (active) {
          setExpenseSavePolicy(policy);
          setPreferenceError("");
          setLoadingPreferences(false);
        }
      },
      () => {
        if (active) {
          setPreferenceError("We couldn’t load your expense settings. Please try again.");
          setLoadingPreferences(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [authLoading, authLoadError, authRequired, authenticatedEmail]);

  useEffect(() => {
    api.health().then(
      (health) => setApiOnline(health.status === "ok"),
      () => setApiOnline(false),
    );
  }, []);

  useEffect(() => {
    if (authLoading || authLoadError || (authRequired && !authenticatedEmail)) return;
    api.categories().then(
      (items) => {
        if (items.length) setCategories(items);
      },
      () => setCategories(DEFAULT_CATEGORIES),
    );
  }, [authLoading, authLoadError, authRequired, authenticatedEmail]);

  useEffect(() => {
    if (authLoading || authLoadError || (authRequired && !authenticatedEmail)) return;
    let active = true;
    setLoadingExpenses(true);
    api.expenses(from, to).then(
      (items) => {
        if (active) {
          setExpenses(items);
          setError("");
          setLoadingExpenses(false);
        }
      },
      () => {
        if (active) {
          setExpenses([]);
          setError("We couldn’t load your expenses. Check that the API is running, then try changing the date range.");
          setLoadingExpenses(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [authLoading, authLoadError, authRequired, authenticatedEmail, from, to]);

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      closeRecordingAudioContext(audioContextRef.current);
    },
    [],
  );

  const report = useMemo(() => {
    const total = expenses.reduce((sum, item) => sum + item.amount, 0);
    const totals = expenses.reduce<Record<string, number>>((acc, item) => {
      acc[item.category] = (acc[item.category] || 0) + item.amount;
      return acc;
    }, {});
    return {
      total,
      count: expenses.length,
      average: expenses.length ? total / expenses.length : 0,
      categories: Object.entries(totals).sort((a, b) => b[1] - a[1]),
    };
  }, [expenses]);

  function updateDraft<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function resetForm() {
    setDraft(makeDraft(categories[0] || DEFAULT_CATEGORIES[0]));
    setEditingId(null);
    setMessage("");
  }

  async function reloadExpenses() {
    const items = await api.expenses(from, to);
    setExpenses(items);
  }

  async function updateExpenseSavePolicy(policy: ExpenseSavePolicy) {
    setSavingPreference(true);
    setPreferenceError("");
    setPreferenceMessage("");
    try {
      const saved = await api.updatePreferences(policy);
      setExpenseSavePolicy(saved.expenseSavePolicy);
      setPreferenceMessage("Your default save preference was updated.");
    } catch {
      setPreferenceError("Your save preference could not be updated. Please try again.");
    } finally {
      setSavingPreference(false);
    }
  }

  async function reloadPreferences() {
    setLoadingPreferences(true);
    setPreferenceError("");
    try {
      const { expenseSavePolicy: policy } = await api.preferences();
      setExpenseSavePolicy(policy);
    } catch {
      setPreferenceError("We couldn’t load your expense settings. Please try again.");
    } finally {
      setLoadingPreferences(false);
    }
  }

  async function saveExpense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    if (!draft.description.trim()) {
      setError("Add a short description before saving.");
      return;
    }

    const payload: ExpenseInput = {
      amount,
      category: draft.category,
      description: draft.description.trim(),
      occurredAt: new Date(`${draft.occurredAt}T12:00:00`).toISOString(),
      ...(draft.transcript ? { transcript: draft.transcript } : {}),
    };
    setSaving(true);
    try {
      const successMessage = editingId === null ? "Expense saved." : "Expense updated.";
      if (editingId === null) {
        await api.createExpense(payload);
      } else {
        await api.updateExpense(editingId, payload);
      }
      resetForm();
      await reloadExpenses();
      setMessage(successMessage);
    } catch {
      setError("Your expense could not be saved. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function editExpense(expense: Expense) {
    setEditingId(expense.id);
    setDraft({
      amount: String(expense.amount),
      category: expense.category,
      description: expense.description,
      occurredAt: dateInputFromISO(expense.occurredAt),
      transcript: expense.transcript || "",
    });
    setMessage("");
    setError("");
    const formTitle = document.getElementById("expense-form-title");
    if (typeof formTitle?.scrollIntoView === "function") {
      formTitle.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  async function deleteExpense(id: number) {
    setError("");
    setMessage("");
    try {
      await api.deleteExpense(id);
      if (editingId === id) resetForm();
      await reloadExpenses();
      setMessage("Expense deleted.");
    } catch {
      setError("This expense could not be deleted. Please try again.");
    }
  }

  async function startRecording() {
    setError("");
    setMessage("");
    if (!window.isSecureContext) {
      setError("Microphone access requires HTTPS. Open the secure local URL and trust its development certificate on this device.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording isn’t supported in this browser. You can add the expense using the form below.");
      return;
    }
    setStartingRecording(true);
    let audioContext: AudioContext | null = null;
    if (window.AudioContext) {
      try {
        audioContext = new window.AudioContext();
        audioContextRef.current = audioContext;
        void audioContext.resume().catch((reason: unknown) => {
          console.error("Could not start audio analysis for the live waveform.", reason);
        });
      } catch (reason) {
        console.error("Could not initialize audio analysis for the live waveform.", reason);
      }
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setError("Recording stopped unexpectedly. Please try again or enter the expense manually.");
        setRecording(false);
        setStartingRecording(false);
        stream.getTracks().forEach((track) => track.stop());
        setRecordingStream(null);
        setRecordingAudioContext(null);
        closeRecordingAudioContext(audioContext);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        setStartingRecording(false);
        setRecordingStream(null);
        setRecordingAudioContext(null);
        closeRecordingAudioContext(audioContext);
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (!audio.size) {
          setError("We didn’t capture any audio. Try again or enter the expense manually.");
          return;
        }
        setTranscribing(true);
        try {
          const result = await api.transcribe(audio);
          setDraft((current) => ({
            ...current,
            amount: result.expense.amount == null ? current.amount : String(result.expense.amount),
            category: result.expense.category && categories.includes(result.expense.category)
              ? result.expense.category
              : current.category,
            description: result.expense.description || current.description,
            transcript: result.transcript,
          }));
          setMessage("We heard you. Review and edit the details before saving.");
        } catch {
          setError("We couldn’t transcribe that recording. Please try again or enter the expense manually.");
        } finally {
          setTranscribing(false);
        }
      };
      recorder.start();
      setRecording(true);
      setRecordingStream(stream);
      setRecordingAudioContext(audioContext);
      setStartingRecording(false);
    } catch (reason) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setRecordingStream(null);
      setRecordingAudioContext(null);
      closeRecordingAudioContext(audioContext);
      setError(friendlyMicError(reason));
      setRecording(false);
      setStartingRecording(false);
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  function closeRecordingAudioContext(audioContext: AudioContext | null) {
    if (!audioContext || audioContext.state === "closed") return;
    if (audioContextRef.current === audioContext) audioContextRef.current = null;
    void audioContext.close().catch((reason: unknown) => {
      console.error("Could not close audio analysis after recording.", reason);
    });
  }

  async function signOut() {
    setLoggingOut(true);
    setError("");
    try {
      await api.logout();
      setAuthenticatedEmail(null);
    } catch {
      setError("We couldn’t sign you out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  if (authLoading) {
    return (
      <main className="auth-page">
        <div className="auth-card" role="status">
          <LoaderCircle className="spin" size={22} />
          <span>Checking sign-in…</span>
        </div>
      </main>
    );
  }

  if (authLoadError) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <p className="eyebrow">SELAVU</p>
          <h1>Sign-in unavailable</h1>
          <p className="welcome-copy">{authLoadError}</p>
          <button className="button button-primary" type="button" onClick={() => window.location.reload()}>Retry</button>
        </div>
      </main>
    );
  }

  if (authRequired && !authenticatedEmail) {
    const authError = new URLSearchParams(window.location.search).get("authError");
    const signInMessage = authError === "account_not_allowed"
      ? "This Google account isn’t authorized to use this expense manager."
      : authError
        ? "Google sign-in did not complete. Please try again."
        : "";
    return (
      <main className="auth-page">
        <div className="auth-card">
          <a className="brand auth-brand" href="/" aria-label="Selavu home">
            <span className="brand-mark"><Wallet size={19} strokeWidth={2.3} /></span>
            <span>selavu<span className="brand-dot">.</span></span>
          </a>
          <p className="eyebrow">YOUR PERSONAL EXPENSE SPACE</p>
          <h1>Sign in to Selavu</h1>
          <p className="welcome-copy">Use an authorized Google account to access your expenses and reports. Each account has private data.</p>
          {signInMessage && <p className="feedback error-feedback" role="alert">{signInMessage}</p>}
          <a className="button button-primary google-signin" href="/api/auth/google">
            Continue with Google
          </a>
          <p className="auth-privacy">We only use Google to verify your identity. No Gmail or mailbox access is requested.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className={`topbar ${authRequired ? "topbar-authenticated" : ""}`}>
        <a className="brand" href="#" aria-label="Selavu home">
          <span className="brand-mark"><Wallet size={19} strokeWidth={2.3} /></span>
          <span>selavu<span className="brand-dot">.</span></span>
        </a>
        <div className={`connection ${apiOnline === false ? "offline" : ""}`} role="status">
          <span className="connection-dot" />
          {apiOnline === false ? "API unavailable" : "Your personal expense space"}
        </div>
        {authRequired && authenticatedEmail && (
          <div className="account-controls">
            <span>{authenticatedEmail}</span>
            <button type="button" className="sign-out-button" onClick={signOut} disabled={loggingOut}>
              {loggingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        )}
      </header>

      <nav className="main-navigation" aria-label="Main navigation">
        <button type="button" className={activePage === "dashboard" ? "nav-button nav-active" : "nav-button"} aria-current={activePage === "dashboard" ? "page" : undefined} onClick={() => setActivePage("dashboard")}>
          <LayoutDashboard size={16} /> Dashboard
        </button>
        <button type="button" className={activePage === "bot" ? "nav-button nav-active" : "nav-button"} aria-current={activePage === "bot" ? "page" : undefined} onClick={() => setActivePage("bot")}>
          <MessageCircle size={16} /> Expense bot
        </button>
        <button type="button" className={activePage === "settings" ? "nav-button nav-active" : "nav-button"} aria-current={activePage === "settings" ? "page" : undefined} onClick={() => setActivePage("settings")}>
          <Settings2 size={16} /> Settings
        </button>
      </nav>

      <div className="page-content">
        {activePage === "dashboard" ? (
          <>
        <section className="welcome">
          <div>
            <p className="eyebrow"><Sparkles size={14} /> SIMPLE DAILY MONEY CHECK-IN</p>
            <h1>Small spends,<br /><span>clear picture.</span></h1>
            <p className="welcome-copy">Say it in Tamil, English, or a mix of both. We’ll take it from there.</p>
          </div>
          <div className="welcome-stamp" aria-hidden="true">
            <span>இன்றைய</span>
            <strong>செலவு</strong>
            <small>YOUR DAILY SPEND</small>
          </div>
        </section>

        <div className="dashboard-grid">
          <section className="panel entry-panel" aria-labelledby="entry-heading">
            <div className="section-heading">
              <div>
                <p className="eyebrow">ADD AN EXPENSE</p>
                <h2 id="entry-heading">How much did you spend?</h2>
              </div>
              <span className="step-number">01</span>
            </div>

            <div className="voice-card">
              <div className="voice-topline">
                <span className={`voice-indicator ${recording ? "is-recording" : ""}`} />
                <span role="status" aria-live="polite">
                  {startingRecording ? "Requesting microphone…" : recording ? "Recording now — speak" : transcribing ? "Working on your words…" : "VOICE ENTRY"}
                </span>
              </div>
              {recording && recordingStream && (
                recordingAudioContext
                  ? <VoiceWaveform stream={recordingStream} audioContext={recordingAudioContext} />
                  : <p className="voice-waveform-unavailable">Live audio visualization is unavailable in this browser.</p>
              )}
              <p className="voice-hint">
                {startingRecording
                  ? "Please wait for the recording cue before you speak."
                  : recording
                    ? "Say “காலை டிபன் 80 ரூபாய்” or “bus ticket 40 rupees” now."
                    : "Try “காலை டிபன் 80 ரூபாய்” or “bus ticket 40 rupees”"}
              </p>
              <button
                type="button"
                className={`mic-button ${recording ? "mic-active" : ""}`}
                onClick={recording ? stopRecording : startRecording}
                disabled={startingRecording || transcribing || saving}
                aria-label={recording ? "Stop recording" : startingRecording ? "Requesting microphone" : "Start voice recording"}
              >
                {startingRecording || transcribing ? <LoaderCircle className="spin" size={23} /> : recording ? <MicOff size={23} /> : <Mic size={23} />}
                <span>{startingRecording ? "Preparing microphone…" : transcribing ? "Transcribing" : recording ? "Stop & review" : "Tap to speak"}</span>
              </button>
              <div className="voice-caption"><span />{recording ? "Recording — tap Stop & review when finished." : "Your voice stays yours. Review before saving."}</div>
            </div>

            <div className="manual-heading">
              <span className="manual-line" />
              <span>{editingId ? "EDIT DETAILS" : "OR ENTER IT MANUALLY"}</span>
              <span className="manual-line" />
            </div>

            <form className="expense-form" onSubmit={saveExpense}>
              <h3 id="expense-form-title" className="sr-only">{editingId ? "Edit expense" : "Expense details"}</h3>
              <div className="form-row">
                <label className="field amount-field">
                  <span>Amount <span className="required">*</span></span>
                  <div className="amount-input-wrap">
                    <span aria-hidden="true">₹</span>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={draft.amount}
                      onChange={(event) => updateDraft("amount", event.target.value)}
                      aria-label="Amount in rupees"
                      required
                    />
                  </div>
                </label>
                <label className="field">
                  <span>Date</span>
                  <div className="date-input-wrap">
                    <CalendarDays size={16} aria-hidden="true" />
                    <input
                      type="date"
                      value={draft.occurredAt}
                      onChange={(event) => updateDraft("occurredAt", event.target.value)}
                      aria-label="Expense date"
                      required
                    />
                  </div>
                </label>
              </div>
              <label className="field">
                <span>What was it for? <span className="required">*</span></span>
                <input
                  type="text"
                  placeholder="e.g. Filter coffee & idli"
                  value={draft.description}
                  onChange={(event) => updateDraft("description", event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Category</span>
                <select value={draft.category} onChange={(event) => updateDraft("category", event.target.value)}>
                  {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              {draft.transcript && (
                <details className="transcript-details">
                  <summary>View original transcription</summary>
                  <p lang="ta">{draft.transcript}</p>
                </details>
              )}
              {error && <p className="feedback error-feedback" role="alert">{error}</p>}
              {message && <p className="feedback success-feedback" role="status"><Check size={15} />{message}</p>}
              <div className="form-actions">
                {editingId !== null && <button className="button button-muted" type="button" onClick={resetForm}>Cancel</button>}
                <button className="button button-primary" type="submit" disabled={saving || transcribing}>
                  {saving ? <LoaderCircle className="spin" size={17} /> : editingId === null ? <Plus size={17} /> : <Check size={17} />}
                  {saving ? "Saving…" : editingId === null ? "Save expense" : "Update expense"}
                </button>
              </div>
            </form>
            <div className="privacy-note"><CircleHelp size={14} /> No account needed. Just your everyday expenses.</div>
          </section>

          <section className="panel overview-panel" aria-labelledby="overview-heading">
            <div className="section-heading report-title-row">
              <div>
                <p className="eyebrow">YOUR OVERVIEW</p>
                <h2 id="overview-heading">Spending report</h2>
              </div>
              <span className="step-number">02</span>
            </div>
            <div className="date-range">
              <label className="field">
                <span>From</span>
                <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} aria-label="Report start date" />
              </label>
              <span className="range-dash" aria-hidden="true">—</span>
              <label className="field">
                <span>To</span>
                <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} aria-label="Report end date" />
              </label>
            </div>

            <div className="total-card">
              <div className="total-copy">
                <span>TOTAL SPENT</span>
                <strong>{formatINR(report.total)}</strong>
                <small>{report.count} {report.count === 1 ? "expense" : "expenses"} in this period</small>
              </div>
              <div className="total-icon"><ReceiptText size={23} /></div>
              <div className="average-line"><span>Average per expense</span><strong>{formatINR(report.average)}</strong></div>
            </div>

            <div className="breakdown-heading">
              <h3>By category</h3>
              <span>{report.categories.length} categories</span>
            </div>
            {report.categories.length === 0 ? (
              <div className="empty-breakdown">
                <span className="empty-icon"><ArrowDownRight size={17} /></span>
                <div><strong>No spending to show yet</strong><small>Add an expense to see your breakdown.</small></div>
              </div>
            ) : (
              <div className="category-breakdown">
                {report.categories.map(([category, amount], index) => {
                  const percentage = report.total ? Math.round((amount / report.total) * 100) : 0;
                  return (
                    <div className="category-row" key={category}>
                      <div className="category-meta">
                        <span className={`category-dot category-color-${index % 5}`} />
                        <span>{category}</span>
                        <strong>{formatINR(amount)}</strong>
                      </div>
                      <div className="progress-track" role="progressbar" aria-label={`${category} share of spending`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}>
                        <span className={`progress-fill category-color-${index % 5}`} style={{ width: `${percentage}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <section className="panel expenses-panel" aria-labelledby="expenses-heading">
          <div className="expenses-header">
            <div className="section-heading">
              <div>
                <p className="eyebrow">THE LITTLE THINGS ADD UP</p>
                <h2 id="expenses-heading">Recent expenses</h2>
              </div>
            </div>
            <div className="expense-count"><span>{expenses.length}</span> {expenses.length === 1 ? "entry" : "entries"}</div>
          </div>
          {loadingExpenses ? (
            <div className="list-state"><LoaderCircle className="spin" size={20} /><span>Loading your expenses…</span></div>
          ) : expenses.length === 0 ? (
            <div className="empty-list">
              <div className="empty-illustration"><ReceiptText size={24} /></div>
              <h3>A fresh start.</h3>
              <p>No expenses for these dates. Add your first one above when you’re ready.</p>
            </div>
          ) : (
            <div className="expense-list">
              {[...expenses].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id - a.id).map((expense) => (
                <article className="expense-item" key={expense.id}>
                  <div className="expense-category-icon"><span className={`category-dot category-color-${Math.max(0, categories.indexOf(expense.category)) % 5}`} /></div>
                  <div className="expense-main">
                    <strong>{expense.description}</strong>
                    <span>{expense.category}<i />{dateLabel(expense.occurredAt)}</span>
                  </div>
                  <div className="expense-amount">{formatINR(expense.amount)}</div>
                  <div className="expense-controls">
                    <button className="icon-button" type="button" onClick={() => editExpense(expense)} aria-label={`Edit ${expense.description}`}>
                      <Pencil size={16} />
                    </button>
                    <button className="icon-button delete-button" type="button" onClick={() => void deleteExpense(expense.id)} aria-label={`Delete ${expense.description}`}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="list-footer"><ArrowUpRight size={14} /> Showing expenses within your selected date range.</div>
        </section>
        <footer className="page-footer"><span>selavu<span className="brand-dot">.</span></span><span>Make every rupee feel seen.</span></footer>
          </>
        ) : activePage === "bot" ? (
          <>
            <section className="welcome bot-welcome">
              <div>
                <p className="eyebrow"><Sparkles size={14} /> YOUR QUICK EXPENSE ASSISTANT</p>
                <h1>Just say it,<br /><span>we’ll save it.</span></h1>
                <p className="welcome-copy">Chat or speak naturally. Selavu adds each expense to your account.</p>
              </div>
            </section>
            {loadingPreferences ? (
              <section className="panel bot-panel" role="status"><div className="list-state"><LoaderCircle className="spin" size={20} /><span>Loading your save preference…</span></div></section>
            ) : preferenceError ? (
              <section className="panel bot-panel">
                <p className="feedback error-feedback" role="alert">{preferenceError}</p>
                <button className="button button-primary settings-retry" type="button" onClick={() => void reloadPreferences()}>Retry</button>
              </section>
            ) : (
              <ExpenseBot categories={categories} policy={expenseSavePolicy} onExpenseSaved={reloadExpenses} />
            )}
            <footer className="page-footer"><span>selavu<span className="brand-dot">.</span></span><span>Make every rupee feel seen.</span></footer>
          </>
        ) : (
          <>
            <section className="welcome settings-welcome">
              <div>
                <p className="eyebrow"><Settings2 size={14} /> PERSONALIZE YOUR EXPERIENCE</p>
                <h1>Your defaults,<br /><span>your way.</span></h1>
                <p className="welcome-copy">Choose how Selavu should handle expenses you send through the bot.</p>
              </div>
            </section>
            <section className="panel settings-panel" aria-labelledby="settings-heading">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">EXPENSE BOT</p>
                  <h2 id="settings-heading">Default save behavior</h2>
                </div>
                <span className="step-number">SETTINGS</span>
              </div>
              <p className="settings-copy">This preference applies to bot entries. You can still use the dashboard to review and save an expense manually.</p>
              {loadingPreferences ? (
                <div className="list-state" role="status"><LoaderCircle className="spin" size={20} /><span>Loading your settings…</span></div>
              ) : (
                <fieldset className="settings-options" disabled={savingPreference}>
                  <legend className="sr-only">Choose the bot’s default save behavior</legend>
                  <label className="settings-option">
                    <input type="radio" name="expenseSavePolicy" value="save_clear_ask_missing" checked={expenseSavePolicy === "save_clear_ask_missing"} onChange={() => void updateExpenseSavePolicy("save_clear_ask_missing")} />
                    <span><strong>Auto-save clear entries</strong><small>Save when the amount, category, and description are clear. Ask you for any missing details.</small></span>
                  </label>
                  <label className="settings-option">
                    <input type="radio" name="expenseSavePolicy" value="save_best_effort" checked={expenseSavePolicy === "save_best_effort"} onChange={() => void updateExpenseSavePolicy("save_best_effort")} />
                    <span><strong>Auto-save with best effort</strong><small>Save as soon as the amount is known. Use Miscellaneous if the category is unclear; ask if the amount is missing.</small></span>
                  </label>
                  <label className="settings-option">
                    <input type="radio" name="expenseSavePolicy" value="confirm" checked={expenseSavePolicy === "confirm"} onChange={() => void updateExpenseSavePolicy("confirm")} />
                    <span><strong>Review before saving</strong><small>Show the details Selavu understood and wait for you to confirm each expense.</small></span>
                  </label>
                </fieldset>
              )}
              {preferenceError && <p className="feedback error-feedback" role="alert">{preferenceError}</p>}
              {preferenceMessage && <p className="feedback success-feedback" role="status"><Check size={15} />{preferenceMessage}</p>}
            </section>
            <footer className="page-footer"><span>selavu<span className="brand-dot">.</span></span><span>Make every rupee feel seen.</span></footer>
          </>
        )}
      </div>
    </main>
  );
}
