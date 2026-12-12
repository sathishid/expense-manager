import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, LoaderCircle, Mic, MicOff, RotateCcw, Send } from "lucide-react";
import { api, formatINR } from "./api";
import { DEFAULT_CATEGORIES, type Expense, type ExpenseInput, type ExpenseSavePolicy, type TranscriptionResult } from "./types";
import VoiceWaveform from "./VoiceWaveform";

type ChatMessage = { role: "assistant" | "user"; content: string };

interface ExpenseBotProps {
  categories: string[];
  policy: ExpenseSavePolicy;
  onExpenseSaved: () => Promise<void>;
}

function localDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function ExpenseBot({ categories, policy, onExpenseSaved }: ExpenseBotProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: "assistant", content: "Tell me what you spent in Tamil or English. I’ll take care of the entry." },
  ]);
  const [pendingUserMessages, setPendingUserMessages] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [pendingExpense, setPendingExpense] = useState<ExpenseInput | null>(null);
  const [processing, setProcessing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [startingRecording, setStartingRecording] = useState(false);
  const [recordingStream, setRecordingStream] = useState<MediaStream | null>(null);
  const [recordingAudioContext, setRecordingAudioContext] = useState<AudioContext | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages]);

  useEffect(() => () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.onerror = null;
      recorder.stop();
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    closeRecordingAudioContext(audioContextRef.current);
  }, []);

  function addAssistantMessage(content: string) {
    setMessages((current) => [...current, { role: "assistant", content }]);
  }

  async function saveExpense(expense: ExpenseInput) {
    setSaving(true);
    setError("");
    try {
      const saved: Expense = await api.createExpense(expense);
      setPendingExpense(null);
      setPendingUserMessages([]);
      addAssistantMessage(`Saved ${formatINR(saved.amount)} for ${saved.description}.`);
    } catch {
      setError("The expense could not be saved. Check your connection before trying again.");
      setSaving(false);
      return;
    }
    try {
      await onExpenseSaved();
    } catch {
      addAssistantMessage("The expense was saved, but I couldn’t refresh your report. Open the dashboard and refresh to see it.");
    }
    setSaving(false);
  }

  async function handleParsedExpense(result: TranscriptionResult, userMessages: string[]) {
    const { amount } = result.expense;
    const category = categories.includes(result.expense.category || "") ? result.expense.category : null;
    const description = result.expense.description.trim();

    if (amount === null || !Number.isFinite(amount) || amount <= 0) {
      addAssistantMessage("I couldn’t identify the amount. How much did you spend?");
      return;
    }

    if (policy === "save_clear_ask_missing" && (!category || !description)) {
      const missing = [
        !description ? "what the expense was for" : "",
        !category ? "which category it belongs to" : "",
      ].filter(Boolean);
      addAssistantMessage(`I have the amount, but need ${missing.join(" and ")} before saving.`);
      return;
    }

    const expense: ExpenseInput = {
      amount,
      category: category || DEFAULT_CATEGORIES[DEFAULT_CATEGORIES.length - 1],
      description: description || userMessages[0].trim().slice(0, 500) || "Expense",
      occurredAt: new Date(`${localDate()}T12:00:00`).toISOString(),
      transcript: result.transcript,
    };

    if (policy === "confirm") {
      setPendingExpense(expense);
      addAssistantMessage("Here’s what I understood. Review it and confirm to save.");
      return;
    }

    await saveExpense(expense);
  }

  async function submitText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || processing || saving || pendingExpense) return;
    const userMessages = [...pendingUserMessages, text];
    if (userMessages.length > 12) {
      setError("This entry needs too many clarifications. Start a new conversation and describe the expense in one message.");
      return;
    }
    setInput("");
    setError("");
    setPendingUserMessages(userMessages);
    setMessages((current) => [...current, { role: "user", content: text }]);
    setProcessing(true);
    try {
      const result = await api.parseExpense(userMessages);
      await handleParsedExpense(result, userMessages);
    } catch {
      addAssistantMessage("I couldn’t process that message. Please try again.");
    } finally {
      setProcessing(false);
    }
  }

  async function transcribeRecording(audio: Blob) {
    setError("");
    setProcessing(true);
    try {
      const transcription = await api.transcribe(audio);
      const text = transcription.transcript;
      const userMessages = [...pendingUserMessages, text];
      if (userMessages.length > 12) {
        setError("This entry needs too many clarifications. Start a new conversation and describe the expense in one message.");
        return;
      }
      setPendingUserMessages(userMessages);
      setMessages((current) => [...current, { role: "user", content: text }]);
      const result = pendingUserMessages.length
        ? await api.parseExpense(userMessages)
        : transcription;
      await handleParsedExpense(result, userMessages);
    } catch {
      addAssistantMessage("I couldn’t process that recording. Please try again or type the expense.");
    } finally {
      setProcessing(false);
    }
  }

  async function startRecording() {
    setError("");
    if (!window.isSecureContext) {
      setError("Microphone access requires HTTPS. You can still type the expense.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording isn’t supported in this browser. You can still type the expense.");
      return;
    }
    setStartingRecording(true);
    let audioContext: AudioContext | null = null;
    if (window.AudioContext) {
      try {
        audioContext = new window.AudioContext();
        audioContextRef.current = audioContext;
        void audioContext.resume().catch((reason: unknown) => {
          console.error("Could not start audio analysis for the expense bot waveform.", reason);
        });
      } catch (reason) {
        console.error("Could not initialize audio analysis for the expense bot waveform.", reason);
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
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setRecording(false);
        setStartingRecording(false);
        setRecordingStream(null);
        setRecordingAudioContext(null);
        closeRecordingAudioContext(audioContext);
        setError("Recording stopped unexpectedly. Please try again or type the expense.");
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        setRecording(false);
        setStartingRecording(false);
        setRecordingStream(null);
        setRecordingAudioContext(null);
        closeRecordingAudioContext(audioContext);
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (!audio.size) {
          setError("No audio was captured. Please try again or type the expense.");
          return;
        }
        void transcribeRecording(audio);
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
      setRecording(false);
      setStartingRecording(false);
      const denied = reason instanceof DOMException && reason.name === "NotAllowedError";
      setError(denied
        ? "Microphone permission was denied. Allow access in browser settings, or type the expense."
        : "Could not access the microphone. Check device permissions, or type the expense.");
    }
  }

  function closeRecordingAudioContext(audioContext: AudioContext | null) {
    if (!audioContext || audioContext.state === "closed") return;
    if (audioContextRef.current === audioContext) audioContextRef.current = null;
    void audioContext.close().catch((reason: unknown) => {
      console.error("Could not close audio analysis after bot recording.", reason);
    });
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  function resetConversation() {
    setMessages([{ role: "assistant", content: "Tell me what you spent in Tamil or English. I’ll take care of the entry." }]);
    setPendingUserMessages([]);
    setPendingExpense(null);
    setInput("");
    setError("");
  }

  return (
    <section className="panel bot-panel" aria-labelledby="bot-heading">
      <div className="section-heading">
        <div>
          <p className="eyebrow">QUICK EXPENSE ENTRY</p>
          <h2 id="bot-heading">Tell Selavu what you spent</h2>
        </div>
        <button className="icon-button bot-reset" type="button" onClick={resetConversation} aria-label="Start a new expense conversation" disabled={processing || saving || recording}>
          <RotateCcw size={16} />
        </button>
      </div>
      <p className="bot-intro">Describe one expense in Tamil or English. The entry is saved to your account using your selected save preference.</p>

      {(startingRecording || recording) && (
        <div className="voice-card bot-voice-card">
          <div className="voice-topline">
            <span className={`voice-indicator ${recording ? "is-recording" : ""}`} />
            <span role="status" aria-live="polite">{startingRecording ? "Requesting microphone…" : "Recording now — speak"}</span>
          </div>
          {recording && recordingStream && (
            recordingAudioContext
              ? <VoiceWaveform stream={recordingStream} audioContext={recordingAudioContext} />
              : <p className="voice-waveform-unavailable">Live audio visualization is unavailable in this browser.</p>
          )}
          <p className="voice-hint">
            {startingRecording
              ? "Please wait for the recording cue before you speak."
              : "Say your expense now, then tap Stop recording."}
          </p>
        </div>
      )}

      <div className="chat-log" role="log" aria-label="Expense conversation" aria-live="polite">
        {messages.map((message, index) => (
          <div className={`chat-message chat-${message.role}`} key={`${index}-${message.content}`}>
            <span>{message.role === "assistant" ? "Selavu" : "You"}</span>
            <p>{message.content}</p>
          </div>
        ))}
        {processing && <div className="chat-message chat-assistant" role="status"><span>Selavu</span><p><LoaderCircle className="spin" size={15} /> Understanding your expense…</p></div>}
        <div ref={messagesEndRef} />
      </div>

      {pendingExpense && (
        <form className="bot-confirm-form" onSubmit={(event) => { event.preventDefault(); void saveExpense(pendingExpense); }}>
          <h3>Review before saving</h3>
          <label className="field">
            <span>Amount (₹)</span>
            <input type="number" min="0.01" step="0.01" value={pendingExpense.amount} onChange={(event) => setPendingExpense({ ...pendingExpense, amount: Number(event.target.value) })} required />
          </label>
          <label className="field">
            <span>Description</span>
            <input value={pendingExpense.description} onChange={(event) => setPendingExpense({ ...pendingExpense, description: event.target.value })} required />
          </label>
          <label className="field">
            <span>Category</span>
            <select value={pendingExpense.category} onChange={(event) => setPendingExpense({ ...pendingExpense, category: event.target.value })}>
              {categories.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <div className="form-actions">
            <button className="button button-muted" type="button" onClick={resetConversation}>Cancel</button>
            <button className="button button-primary" type="submit" disabled={saving}>
              {saving ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
              {saving ? "Saving…" : "Confirm and save"}
            </button>
          </div>
        </form>
      )}

      {error && <p className="feedback error-feedback" role="alert">{error}</p>}
      {!pendingExpense && (
        <form className="bot-input-row" onSubmit={(event) => void submitText(event)}>
          <label className="sr-only" htmlFor="expense-bot-input">Describe an expense</label>
          <textarea
            id="expense-bot-input"
            rows={2}
            maxLength={500}
            placeholder="e.g. காலை டிபன் 80 ரூபாய்"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            disabled={processing || saving || startingRecording}
          />
          <button className={`bot-mic-button ${recording ? "mic-active" : ""}`} type="button" onClick={recording ? stopRecording : () => void startRecording()} disabled={processing || saving || startingRecording || Boolean(pendingExpense)} aria-label={recording ? "Stop recording expense" : startingRecording ? "Requesting microphone" : "Record expense"}>
            {startingRecording ? <LoaderCircle className="spin" size={19} /> : recording ? <MicOff size={19} /> : <Mic size={19} />}
          </button>
          <button className="bot-send-button" type="submit" disabled={!input.trim() || processing || saving || recording || startingRecording} aria-label="Send expense">
            <Send size={18} />
          </button>
        </form>
      )}
      <p className="bot-caption">Voice and text are sent securely to the expense service for processing. Your expenses stay scoped to your account.</p>
    </section>
  );
}
