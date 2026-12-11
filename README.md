# MEDICHAIN
### Context-Aware Intelligent Healthcare & Emergency Assistive System

> **Problem Statement:** *Context-Aware Intelligent Assistive System for Visually Impaired Individuals*

**MEDICHAIN** is a dual-mode, context-aware healthcare and emergency coordination platform engineered so **visually impaired individuals** can independently navigate healthcare tasks, scan medicines and lab reports, track biomarker trends, and coordinate emergency hospital dispatch using **single-key (`Spacebar`) voice interaction** — alongside a clean visual interface for **Standard Users** and **Hospital Administrators**.

---

## 🎯 Problem Statement & Context-Awareness Design

Printed prescriptions, multi-page lab PDFs, silent OS file pickers, multi-key screen reader shortcuts (`Ctrl+Shift+...`), and fragmented emergency workflows create severe barriers for visually impaired users — especially under medical stress.

MEDICHAIN solves this through **six coordinated layers of context awareness**:

| Context Layer | How MEDICHAIN Adapts Automatically |
| :--- | :--- |
| **Sensory & Entry Mode** | Launches with an audio-guided split gate (`index.html`): pressing **Spacebar anywhere** enters **Accessibility Mode** (high-contrast dark UI, `100% / 120% / 140%` zoom, tuned speech speed, and spoken guidance); sighted users can select **Standard Mode**. |
| **Active Screen & Task State** | Knows the open module (`dashboard`, `assistant`, `emergency`, `reports`, `admin`, `dispatch`, `resources`) and announces screen-specific instructions, clickable controls, and next steps (`"What is on this screen?"`, `"Where am I?"`, `"How do I chat?"`). |
| **Role & Portal Isolation** | Automatically separates **Patient Portal** and **Hospital Admin Portal** (`portal-guard.js`), ensuring zero cross-portal UI clutter or scroll bleed. |
| **Multimodal & Clinical Context** | Tracks multi-turn clinical conversation history, maps medical specialists to body organs, handles recurring symptoms, inspects uploaded medicine photos/PDFs via Gemini Vision, and enforces strict healthcare-domain guardrails. |
| **Language Context** | Supports **English (`en-IN`)**, **Kannada (`kn-IN`)**, **Hindi (`hi-IN`)**, and **Marathi (`mr-IN`)** across assistant interaction, voice recognition, and speech synthesis. |
| **Spatial & File Context** | Uses GPS geolocation + reverse geocoding to rank nearby hospitals by distance during emergencies, and provides voice-assisted folder/file selection inside Report Analysis. |

---

## ✨ Key Capabilities Implemented

### 1. Single-Key Spacebar Voice OS & Accessibility Engine (`Frontend/js/accessibility.js`)
- **One-Key Control (`Spacebar`):** Press `Spacebar` on any portal page to speak commands, switch tabs, trigger buttons, scroll (`"Scroll down"`, `"Scroll up"`), or ask the AI assistant directly.
- **Instant Speech Barge-In:** Pressing `Spacebar` while the voice guide or AI reply is speaking immediately silences audio and listens for `"Stop"` (or any new command/question).
- **Reliable Browser Speech Handling:** Synchronous user-gesture TTS playback (`SpeechSynthesis`) paired with a visible click-to-enable audio banner (`#a11yAudioUnlockBanner`) when browsers block initial autoplay, plus high-contrast dark theme and keyboard `Escape` Quick Tab Menu fallback.
- **Installable Standalone App & Voice Exit (`manifest.json`, `sw.js`):** Installable on Desktop or Mobile Home Screen so OS voice assistants or a shortcut key can open MEDICHAIN without typing URLs. Pressing **Spacebar** anywhere (across login and all portal pages) and saying **"Close MEDICHAIN"** (also surfaced in the voice guide and `Escape` Quick Menu) clears sessions across all open MEDICHAIN tabs (via `BroadcastChannel`), closes standalone app windows, and renders an accessible exit confirmation with `Alt+F4` / `Ctrl+W` guidance in standard browser tabs.

### 2. Multimodal AI Health Assistant (`Frontend/assistant.html`, `Backend/app/routers/assistant.py`, `ai_service.py`)
- **Voice-Guided Chat:** Announces Spacebar chat and bottom-bar controls (`+` Add File, text box, Microphone, Send) automatically in Accessibility Mode and reads new replies aloud.
- **Unified `+` Multimodal Upload (`/api/assistant/upload`):** Upload medicine packaging photos, prescriptions, or PDF/image reports directly from the bottom-left `+` button inside the chat input bar using Google Gemini (`gemini-2.5-flash` / `gemini-2.0-flash` + Vision).
- **Clinical Safety & Guardrails:** Multi-turn memory, specialist-to-organ guidance, strict non-medical domain rejection (`domain_guardrail`), and structured fallback responses via `verified_medical_kb`.

### 3. Voice-Guided Report Analysis & Trend Comparison (`Frontend/reports.html`, `report-compare.js`, `reports.py`)
- **Accessible File Guidance:** Guides visually impaired users through selecting PDF/image medical reports and running **Analyze Report** (`/api/reports/upload`, using `pypdf` and Gemini Vision).
- **Multi-Report Health Progress Comparison:** Compare **2–5 medical reports** across 7 biomarkers (**Hemoglobin, HbA1c, Glucose, BP Systolic/Diastolic, Cholesterol, IgE**) with visual trend indicators (*Improved*, *Stable*, *Needs Attention*) and spoken comparison summaries.

### 4. Dual-Portal Emergency Coordination & Hospital Administration
- **Patient Emergency Intake (`Frontend/emergency.html`):** Voice-assisted emergency type (including custom `"Other"` emergencies), priority triage, `"Use Current Location"` GPS detection, nearby hospital distance sorting, and a live per-user email status tracker.
- **Isolated Hospital Admin Portal (`portal-guard.js`):**
  - **Admin Dashboard (`Frontend/admin.html`):** Dedicated Hospital Management (`Register a New Hospital`, `Registered Hospitals`, and hospital CRUD via `/api/hospitals`).
  - **Emergency Dispatch (`Frontend/dispatch.html`):** Dedicated dispatch queue tracking `Total Emergencies`, `Yet to Dispatch`, `Ambulances Dispatched` (*On the Way*), and `Resolved Cases` with `Dispatch` and `Resolve` workflow actions.
  - **Hospital Resources (`Frontend/resources.html`):** Live bed, ICU, doctor, and ambulance capacity dashboard with search and category filtering (`/api/resources`).

### 5. Dual-Portal Authentication (`Frontend/login.html`, `Backend/app/routers/auth.py`, `auth-client.js`, `auth-guard.js`)
- **Accessibility Voice Sign-In:** Single-key Spacebar Name + 10-digit phone verification.
- **Standard Account Sign-In:** Email-validated Patient (`Gmail`) and Hospital Admin (`.org`) registration/login with `pwdlib[argon2]` / PBKDF2 hashing and persistent HMAC-signed session tokens.

---

## 🏗️ Project Architecture

```text
MEDICHAIN/
├── Backend/
│   ├── alembic/                    # Database migrations
│   ├── app/
│   │   ├── main.py                 # FastAPI entrypoint, CORS, /api/health, router mounting
│   │   ├── config.py & database.py # Environment settings + SQLAlchemy (PostgreSQL / SQLite fallback)
│   │   ├── models/                 # Hospital, Resource, Emergency, Report, User ORM models
│   │   ├── schemas/                # Pydantic v2 request/response contracts
│   │   ├── routers/                # auth, assistant, emergency, hospitals, reports, resources
│   │   └── services/               # Gemini Vision/Text AI service, KB fallback, seeders
│   ├── tests/                      # test_all_modules.py, test_feature10_healthcare_scope.py, test_live_integration.py
│   └── requirements.txt
└── Frontend/
    ├── index.html                  # Accessibility vs. Standard entry selector
    ├── login.html                  # Voice sign-in + Patient/Admin auth portal
    ├── dashboard.html              # Patient & Doctor overview
    ├── assistant.html              # AI Health Assistant + '+' multimodal upload
    ├── reports.html                # Single & Multi-Report Analysis
    ├── emergency.html              # Patient SOS & nearby hospital finder
    ├── admin.html                  # Admin Dashboard (Hospital Management)
    ├── dispatch.html               # Admin Emergency Response Dispatch Queue
    ├── resources.html              # Admin Hospital Resources dashboard
    ├── manifest.json & sw.js       # Standalone PWA installability
    ├── css/style.css               # Unified theme + high-contrast dark accessibility styles
    └── js/                         # accessibility.js, portal-guard.js, script.js, api.js, report-compare.js, auth-*
```

---

## 🛠️ Technology Stack

- **Frontend:** HTML5, CSS3, Vanilla ES6+ JavaScript, Web Speech API (`SpeechRecognition` & `SpeechSynthesis`), Web Audio API, PWA (`manifest.json`, Service Worker, `BroadcastChannel`)
- **Backend:** Python 3.12, FastAPI, Uvicorn, SQLAlchemy 2.0, Alembic, Pydantic v2, `pypdf`, `pwdlib[argon2]`
- **Database:** PostgreSQL (cloud/local) with automatic local SQLite fallback
- **AI Engine:** Google Gemini (`google-generativeai`: `gemini-2.5-flash` / `gemini-2.0-flash` + Vision) with `verified_medical_kb` fallback
- **Testing:** `pytest` + `httpx` ([Backend/tests/](Backend/tests/))
- **Deployment Configs:** [DEPLOYMENT.md](DEPLOYMENT.md), [Frontend/vercel.json](Frontend/vercel.json), [Frontend/netlify.toml](Frontend/netlify.toml)

---

## 🚀 Quickstart Guide

### 1. Backend Setup
```bash
cd Backend
pip install -r requirements.txt
cp .env.example .env
# Configure DATABASE_URL and GEMINI_API_KEY in .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```
- Swagger API Docs: `http://127.0.0.1:8000/docs`
- Health Check: `http://127.0.0.1:8000/api/health`

### 2. Frontend Setup
```bash
cd Frontend
python -m http.server 8081 --bind 127.0.0.1
```
- Launch App: `http://127.0.0.1:8081/index.html`

---

## ⚠️ Medical Safety & Prototype Disclaimer

MEDICHAIN is a prototype assistive healthcare coordination platform designed for demonstration and educational use. AI health guidance and preliminary report summaries do not replace professional medical diagnosis or treatment. For real medical emergencies, always dial your local emergency number (`112` / `108` / `911`) immediately.
