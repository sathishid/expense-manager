# Requirement & Plan Document
## Tamil Speech-Enabled Expense Management Web App

---

## 1. Project Overview

### 1.1 Purpose
Build a React-based web application that allows users to record expenses using **Tamil speech**, automatically transcribes the audio, extracts structured expense data (amount, category, description), and generates reports.

### 1.2 Scope
- Voice-first expense entry in Tamil (with code-mixed English support)
- Manual entry as fallback
- Expense storage and retrieval
- Categorized reporting (daily, weekly, monthly)
- Speech-to-text powered by Google Gemini Transcribe API

### 1.3 Out of Scope (Phase 1)
- Multi-user authentication / team accounts
- Bank/UPI integration
- Native mobile apps
- Offline mode

---

## 2. Functional Requirements

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-01 | User can record a Tamil voice entry and have it transcribed | Must |
| FR-02 | System extracts amount, category, and description from transcript | Must |
| FR-03 | User can review and correct parsed data before saving | Must |
| FR-04 | User can manually add expenses without voice | Must |
| FR-05 | User can view, edit, and delete saved expenses | Must |
| FR-06 | User can view reports by category and date range | Must |
| FR-07 | System supports custom financial vocabulary (categories, terms) | Should |
| FR-08 | System handles code-mixed Tamil-English speech | Should |
| FR-09 | User gets clear error feedback on transcription/parsing failure | Should |
| FR-10 | Reports can be exported (CSV/PDF) | Could |

The initial category set is Food, Transport, Utilities, Entertainment, Health, and Miscellaneous.

### 2.1 Sample Use Case
> **User says:** "சாப்பாட்டுக்கு நூறு ரூபாய்" (Food: 100 rupees)
> **System transcribes:** `சாப்பாட்டுக்கு நூறு ரூபாய்`
> **System parses:** Amount = 100, Category = Food, Description = "சாப்பாட்டுக்கு"
> **User reviews → confirms → saved to database.**

---

## 3. Non-Functional Requirements

| ID | Requirement |
|----|-------------|
| NFR-01 | Transcription latency < 3 seconds for utterances under 15 seconds |
| NFR-02 | API keys must never be exposed to the client |
| NFR-03 | Audio should not be persisted unless explicitly required |
| NFR-04 | App must be responsive (mobile + desktop browsers) |
| NFR-05 | Graceful degradation when mic permission is denied |
| NFR-06 | Amount parsing must be validated (positive numbers, currency format) |

---

## 4. Technology Stack

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Frontend | React + Vite | Fast dev experience, SPA |
| Audio Capture | Browser `MediaRecorder` API | Native, no extra dependency |
| Speech-to-Text | **Google Gemini 3.5 Transcribe** (`gemini-3.5-transcribe`) | Tamil support, custom vocabulary biasing, code-switching |
| Backend | Node.js (Express) | Fast React integration and faster MVP prototyping |
| Parsing | Regex + lightweight NLP (or Gemini text model as fallback) | Extract amount/category from Tamil transcript |
| Database | SQLite for MVP | Structured expense storage for a single-user application |
| Reporting | Chart.js / Recharts | Category & trend charts |

### 4.1 Why Gemini Over Web Speech API
| Criterion | Web Speech API | Gemini Transcribe |
|-----------|---------------|-------------------|
| Tamil accuracy | Moderate | Higher, tunable |
| Custom vocabulary | ❌ | ✅ (up to ~100 terms) |
| Code-switching | Unreliable | Designed for it |
| API key security | N/A (browser) | Requires backend |
| Cost | Free | Paid (per audio duration) |

---

## 5. Architecture

```
┌─────────────┐      audio blob       ┌──────────────┐
│   React     │ ────────────────────► │   Backend    │
│  (Client)   │                       │ (Node/Express)│
│             │ ◄──────────────────── │              │
│ MediaRecorder│   transcript + parsed │ 1. Gemini STT│
└─────────────┘   expense JSON        │ 2. Parser    │
       │                              │ 3. DB layer  │
       ▼                              └──────┬───────┘
┌─────────────┐                              │
│  Reports UI │ ◄─────── expense data ───────┘
└─────────────┘           (SQLite for MVP)
```

**Flow:**
1. User taps mic → `MediaRecorder` captures audio.
2. Audio blob POSTed to backend.
3. Backend calls Gemini Transcribe with `language=ta` + vocabulary bias.
4. Transcript passed to parser → `{ amount, category, description }`.
5. Result returned to client for user review.
6. On confirm → saved to DB → reports update.

---

## 6. Implementation Plan (Phased)

### Phase 1 — Prototype (Week 1)
- [ ] Scaffold React app with voice recording UI
- [ ] Implement `MediaRecorder` capture and playback
- [ ] Build a Node.js/Express backend endpoint that calls Gemini Transcribe
- [ ] Hardcode a test Tamil utterance end-to-end
- [ ] Read Gemini credentials from the server-side `GEMINI_API_KEY` environment variable
- **Deliverable:** Working voice → transcript demo

### Phase 2 — Parsing & Storage (Week 2)
- [ ] Build amount/category parser (Tamil numerals, "ரூபாய்", spoken numbers)
- [ ] Seed the six initial expense categories and set up SQLite
- [ ] Build CRUD API for expenses
- [ ] Add review-and-edit screen after transcription
- **Deliverable:** Voice entry saved to DB

### Phase 3 — Reporting (Week 3)
- [ ] Category breakdown chart (pie/bar)
- [ ] Date-range filtering (daily/weekly/monthly)
- [ ] Summary totals
- **Deliverable:** Functional reports dashboard

### Phase 4 — Hardening (Week 4)
- [ ] Configure Gemini/custom parsing vocabulary with the initial category set
- [ ] Error handling: mic denied, API failure, parse failure
- [ ] Manual entry fallback
- [ ] Verify that audio and API keys are handled securely
- [ ] Basic tests (parser unit tests, API integration)
- **Deliverable:** MVP ready for internal use

### Phase 5 — Optional Enhancements
- [ ] CSV/PDF export
- [ ] User authentication
- [ ] Multi-language toggle (Tamil/Tanglish/English)

---

## 7. Key Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Tamil transcription accuracy for amounts | High | Use Gemini vocabulary bias; always show review screen before save |
| Gemini API cost overrun | Medium | Set usage quotas; cache common phrases; monitor token usage |
| Code-mixed speech misrecognition | Medium | Test with real users early; maintain category synonym list |
| Mobile browser mic quirks (esp. iOS) | Medium | Test on iOS Safari early; provide manual entry fallback |
| API key leakage | High | All Gemini calls routed through backend only |
| Parser fails on dialect variations | Medium | Keep parser rules configurable; log failures for iteration |

---

## 8. Resolved Decisions

| Topic | Decision |
|-------|----------|
| Backend | Use Node.js with Express for faster React integration and prototyping. |
| Gemini access | Gemini API billing is enabled, and the API key is provided through the server-side `GEMINI_API_KEY` environment variable. |
| Initial categories | Start with Food, Transport, Utilities, Entertainment, Health, and Miscellaneous. Add categories based on user feedback later. |
| Privacy and audio | Gemini-managed transcription is acceptable. Do not persist audio and never expose API credentials to the client. |
| User model | Build for one local personal-finance user initially. Defer authentication and multi-user support to later phases. |

---

## 9. Success Metrics
- ≥ 80% of voice entries parsed correctly without manual correction
- Median voice-to-saved-expense time < 15 seconds
- Zero client-side exposure of API credentials
- Reports render in < 2 seconds for 1,000 expenses

---

**Next step:** Begin Phase 1 scaffolding using Node.js/Express, React/Vite, SQLite, and the server-side Gemini API configuration.