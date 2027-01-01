# FlowPilot 🚀

> **AI-powered workflow planning and management platform.**
> Describe your project goal → FlowPilot's AI decomposes it into an ordered, dependency-aware DAG of tasks with time estimates — ready to review, edit, and persist in one click.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [What We've Built](#whats-been-implemented)
  - [Backend](#backend)
  - [Frontend](#frontend)
- [Project Structure](#project-structure)
- [API Reference](#api-reference)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)

---

## Overview

FlowPilot converts unstructured project briefs into validated, dependency-ordered workflow plans using AI. The core loop is:

1. **Describe** your goal (plain English prompt)
2. **AI generates** a structured task plan with priorities, duration estimates, and dependency edges
3. **Human reviews and edits** the proposal — add/delete tasks, toggle dependencies
4. **Visualize** the DAG and earliest-start schedule timeline
5. **Approve & commit** — atomically persists to PostgreSQL and navigates to the live workflow

---

## Architecture

```
┌─────────────────────┐        REST API        ┌──────────────────────────┐
│   React Frontend    │ ◄─────────────────────► │   FastAPI Backend         │
│   (Vite + TS)       │                         │   (Python 3.13)          │
└─────────────────────┘                         └────────────┬─────────────┘
                                                             │
                                          ┌──────────────────┼──────────────────┐
                                          │                  │                  │
                                   PostgreSQL          NVIDIA API          NetworkX
                                   (SQLAlchemy         (AI Generation)     (DAG / Scheduling)
                                    + Alembic)
```

---

## Tech Stack

### Backend
| Layer | Technology |
|---|---|
| Framework | FastAPI 0.143 |
| Language | Python 3.13 |
| ORM | SQLAlchemy 2.1 (mapped columns) |
| DB Migrations | Alembic |
| Database | PostgreSQL (via psycopg 3) |
| Auth | JWT (PyJWT) + Argon2id passwords (pwdlib) |
| AI Provider | NVIDIA NIM API (OpenAI-compatible, minimax-m3.1-flash) |
| Graph Engine | NetworkX (DAG validation + topological scheduling) |
| Rate Limiting | SlowAPI |
| HTTP Client | httpx |
| Testing | pytest |

### Frontend
| Layer | Technology |
|---|---|
| Framework | React 19 + TypeScript |
| Build Tool | Vite 8 |
| Routing | React Router 7 |
| HTTP Client | Axios |
| Icons | Lucide React |
| Testing | Vitest + Testing Library |
| Linting | oxlint |

---

## What's Been Implemented

### Backend

#### ✅ Database Layer (`backend/app/db/`, `backend/app/models/`)

- **SQLAlchemy base** with declarative mapped columns
- **Alembic** migration environment wired to `MIGRATION_DATABASE_URL`
- **Models:**
  - `User` — id, email (unique, indexed), hashed_password (Argon2id), is_active, created_at; one-to-many with Workflow (cascade delete)
  - `Workflow` — id, user_id (FK → users, cascade), title, description, status (`draft`/`active`/`completed`), created_at
  - `Task` — id, workflow_id (FK → workflows, cascade), title, description, status (`pending`/`in_progress`/`completed`), priority (`low`/`medium`/`high`/`urgent`), estimated_hours, due_at, created_at
  - `TaskDependency` — junction table recording prerequisite (depends_on_task_id → task_id) edges

#### ✅ Security & Auth (`backend/app/core/security.py`, `auth.py`)

- **Argon2id** password hashing via `pwdlib`
- **JWT access tokens** signed with HS256 (configurable secret + expiry)
- `get_current_user` dependency extracts and verifies Bearer token on every protected route
- Generic `401` error on login to prevent user enumeration
- Inactive account check returning `403`

#### ✅ Authentication Routes (`/auth`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/register` | Register new user; returns `UserResponse` (201) |
| `POST` | `/auth/login` | Authenticate → JWT `TokenResponse` (200) |
| `GET` | `/auth/me` | Get current user profile (protected) |

#### ✅ Workflow CRUD Routes (`/workflows`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/workflows` | List authenticated user's workflows (paginated) |
| `GET` | `/workflows/summary` | Get a page of workflows with task counts and the total workflow count |
| `POST` | `/workflows` | Create a workflow manually |
| `GET` | `/workflows/{workflow_id}` | Get a single workflow by ID |
| `PATCH` | `/workflows/{workflow_id}` | Partial update (title, description, status) |
| `DELETE` | `/workflows/{workflow_id}` | Delete workflow + cascade tasks |

#### ✅ Task CRUD Routes (`/workflows/{workflow_id}/tasks`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/workflows/{workflow_id}/tasks` | List tasks for a workflow (paginated) |
| `GET` | `/workflows/{workflow_id}/tasks/with-dependencies` | List tasks with their prerequisite IDs |
| `POST` | `/workflows/{workflow_id}/tasks` | Create a task manually |
| `GET` | `/workflows/{workflow_id}/tasks/{task_id}` | Get a single task |
| `PATCH` | `/workflows/{workflow_id}/tasks/{task_id}` | Partial update (title, status, priority, etc.) |
| `PATCH` | `/workflows/{workflow_id}/tasks/{task_id}/status` | Update a task's status |
| `DELETE` | `/workflows/{workflow_id}/tasks/{task_id}` | Delete a task |

#### ✅ Dependency Routes (`/workflows/{workflow_id}/tasks/{task_id}/dependencies`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/workflows/{workflow_id}/tasks/{task_id}/dependencies` | List prerequisites for one task |
| `POST` | `/workflows/{workflow_id}/tasks/{task_id}/dependencies` | Add a prerequisite edge between two tasks |
| `DELETE` | `/workflows/{workflow_id}/tasks/{task_id}/dependencies/{depends_on_task_id}` | Remove a dependency edge |

#### ✅ Scheduling Route (`/workflows/{workflow_id}/schedule`)

- `POST` endpoint computes the **earliest-start schedule** for a workflow
- Uses **NetworkX topological sort** on the task dependency DAG
- Returns per-task `earliest_start_hour`, `earliest_finish_hour`, and `total_duration_hours`
- Validates: unique IDs, non-negative durations, valid dependency references, no self-dependencies, no cycles

#### ✅ AI Generation Route (`/workflows/generate`)

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/workflows/generate` | Generate a workflow proposal from a text goal |
| `POST` | `/workflows/proposals/commit` | Validate + atomically persist an approved proposal |

#### ✅ AI Generator Service (`backend/app/services/ai_generator.py`)

- Abstract `AIWorkflowProvider` interface for swappable providers
- `NvidiaWorkflowGenerator` calls **NVIDIA NIM Chat Completions API** (OpenAI-compatible)
- Structured system prompt forces JSON output with task refs, priorities, durations, and dependency edges
- User prompt carries: goal, experience level, deadline days, hours/day, additional context
- JSON extraction handles markdown code-fence-wrapped responses
- Pydantic `WorkflowProposal` model validation of AI output
- Full error taxonomy: `AIServiceNotConfiguredError`, `AIRateLimitError`, `AITimeoutError`, `AIProviderError`, `AIParsingError`

#### ✅ Proposal Validator (`backend/app/services/proposal_validator.py`)

- Task count: 1–30 tasks max
- Unique task `ref` values (e.g. T1, T2…)
- Non-empty task titles
- Positive estimated durations (≤ 10,000 h)
- Valid dependency references (no unknown refs)
- No self-dependencies
- Max 30 dependencies per task; max 200 total
- **Cycle detection** via NetworkX `find_cycle`

#### ✅ Proposal Committer (`backend/app/services/proposal_committer.py`)

- Validates proposal before touching the database
- Creates `Workflow`, all `Task` rows, and all `TaskDependency` edges in a **single transaction** (flush → commit)
- Maps temporary proposal refs (T1, T2…) → actual database primary key IDs
- Re-runs scheduler with database IDs after commit
- Full rollback on any error (no orphaned records)
- Returns full `WorkflowProposalCommitResponse` with schedule embedded

#### ✅ Security Middleware

- **`RequestSizeLimitMiddleware`** — ASGI middleware rejecting payloads > configured byte limit (HTTP 413)
- **SlowAPI rate limiting** — per-IP limits on `/auth/register` and `/auth/login`
- **CORS** — explicit environment-driven allowlist (never wildcard with credentials)
- **Global exception handler** — prevents leaking server internals (generic 500 response with structured logging)

#### ✅ Health Checks

| Endpoint | Description |
|---|---|
| `GET /` | Root liveness ping |
| `GET /health` | Service health status |
| `GET /health/db` | Database connectivity check (`SELECT 1`) |

---

### Frontend

#### ✅ Authentication (`src/context/AuthContext.tsx`, `src/pages/`)

- `AuthContext` with `useAuth()` hook managing JWT token in `localStorage`
- Auto-restore session on page load
- `ProtectedRoute` wrapper redirecting unauthenticated users to `/login`
- **LoginPage** — email/password form, JWT token exchange
- **RegisterPage** — registration form with validation

#### ✅ Dashboard Page (`src/pages/DashboardPage.tsx`)

- Lists all user's workflows in a responsive card grid
- Concurrently fetches task counts per workflow and computes **real progress %**
- Animated progress bar per workflow card (gradient → green at 100%)
- Workflow status badge, creation date, and "View Details →" link
- Empty state with CTA to create first workflow
- Refresh button

#### ✅ AI Workflow Builder Page (`src/pages/WorkflowBuilderPage.tsx`)

**Step 1 — Prompt Form:**
- Large goal textarea with example prompt chips (one-click fill)
- Optional planning constraints: target deadline (days), available hours/day, familiarity level (beginner / intermediate / advanced)
- Optional free-text additional constraints field
- Submits to `/workflows/generate` and enters review stage

**Step 2 — Human Review & Edit:**
- Editable workflow title and description
- **Live DAG visualizer** (canvas-based, pan & zoom)
- **Earliest-Start Schedule Timeline** with deadline warning indicator
- Editable task list: inline title, description, priority selector, duration input
- **Prerequisite dependency toggle chips** per task (click to add/remove)
- Add task / delete task buttons
- **"Approve & Commit Workflow"** → confirmation modal → `POST /workflows/proposals/commit` → redirect to `/workflows/:id`
- "Discard & Start Over" to reset

#### ✅ Workflow Detail Page (`src/pages/WorkflowDetailPage.tsx`)

- Loads workflow + tasks + dependency edges from API
- Displays workflow metadata (title, description, status)
- Task list with status/priority badges
- Status update per task (pending → in_progress → completed)
- Dependency graph visualization

#### ✅ Common UI Components (`src/components/common/`)

| Component | Description |
|---|---|
| `Button` | Variants: primary, secondary, outline, ghost; sizes; loading state; left/right icon slots |
| `Card` | Base card container with optional `hoverable` prop |
| `Badge` | Status and priority badges with color coding |
| `Input` | Labeled input with hint text |
| `Textarea` | Labeled textarea |
| `Modal` | Portal-rendered modal with header, body, footer slots |
| `Loader` | Centered spinner with optional message |
| `EmptyState` | Empty screen with icon, title, description, action |
| `ErrorAlert` | Dismissible inline error banner |

#### ✅ Workflow-Specific Components (`src/components/workflow/`)

| Component | Description |
|---|---|
| `DependencyGraph` | Canvas-based interactive DAG visualization; pan, zoom; color-coded by priority |
| `ScheduleTimeline` | Gantt-style earliest-start timeline; deadline warning banner |
| `TaskCard` | (Used in detail page) per-task card with status controls |

#### ✅ API Layer (`src/api/`)

| File | Endpoints covered |
|---|---|
| `client.ts` | Axios instance with `Authorization: Bearer` interceptor and 401 logout |
| `auth.ts` | register, login, getMe |
| `workflows.ts` | list, summary, getById, create, update, delete |
| `tasks.ts` | listByWorkflow, withDependencies, create, update, updateStatus, delete, manage dependencies |
| `generation.ts` | generate (POST /workflows/generate) |
| `proposals.ts` | commit (POST /workflows/proposals/commit) |
| `scheduling.ts` | getSchedule (POST /workflows/{workflow_id}/schedule) |

#### ✅ TypeScript Types (`src/types/`)

- `auth.ts` — `UserResponse`, `TokenResponse`
- `workflow.ts` — `Workflow`, `WorkflowStatus`
- `task.ts` — `Task`, `TaskStatus`, `TaskPriority`
- `proposal.ts` — `WorkflowGenerateRequest`, `WorkflowProposal`, `GeneratedTaskProposal`, `WorkflowGenerationResponse`
- `schedule.ts` — `ScheduleItem`, `ScheduleResult`

#### ✅ Frontend Tests (`src/test/`)

- `auth.test.tsx` — Login and Register page rendering + form interaction
- `dashboard.test.tsx` — Dashboard workflow loading and empty state
- `workflow_builder.test.tsx` — Builder form validation and generation flow
- `workflow_detail.test.tsx` — Detail page task status updates
- `api_client.test.ts` — Axios client token injection and 401 handling

---

## Project Structure

```
FlowPilot/
├── backend/
│   ├── app/
│   │   ├── core/
│   │   │   ├── auth.py              # JWT Bearer dependency
│   │   │   ├── config.py            # Settings (env vars)
│   │   │   ├── middleware.py        # Request size limit middleware
│   │   │   ├── rate_limiter.py      # SlowAPI limiter
│   │   │   └── security.py          # Argon2id hashing, JWT sign/verify
│   │   ├── db/
│   │   │   ├── base.py              # SQLAlchemy declarative Base
│   │   │   └── session.py           # DB session factory + get_db
│   │   ├── models/
│   │   │   ├── user.py
│   │   │   ├── workflow.py
│   │   │   ├── task.py
│   │   │   └── task_dependency.py
│   │   ├── routes/
│   │   │   ├── auth.py              # /auth/*
│   │   │   ├── workflows.py         # /workflows/*
│   │   │   ├── tasks.py             # /workflows/{workflow_id}/tasks/*
│   │   │   ├── dependencies.py      # /workflows/{workflow_id}/tasks/{task_id}/dependencies/*
│   │   │   ├── scheduling.py        # /workflows/{workflow_id}/schedule
│   │   │   ├── generation.py        # /workflows/generate
│   │   │   └── dependencies.py      # Route-level auth dependency helpers
│   │   ├── schemas/                 # Pydantic request/response schemas
│   │   └── services/
│   │       ├── ai_generator.py      # NVIDIA NIM integration
│   │       ├── proposal_validator.py# DAG + structural validation
│   │       ├── proposal_committer.py# Atomic DB persistence
│   │       └── scheduler.py         # Earliest-start topological scheduler
│   ├── migrations/                  # Alembic migration scripts
│   ├── requirements.txt
│   └── alembic.ini
│
└── frontend/
    ├── src/
    │   ├── api/                     # Axios API client modules
    │   ├── components/
    │   │   ├── common/              # Shared UI components
    │   │   ├── layout/              # AppLayout, Navbar, ProtectedRoute
    │   │   └── workflow/            # DAG graph, timeline, task cards
    │   ├── context/
    │   │   └── AuthContext.tsx
    │   ├── pages/
    │   │   ├── LoginPage.tsx
    │   │   ├── RegisterPage.tsx
    │   │   ├── DashboardPage.tsx
    │   │   ├── WorkflowBuilderPage.tsx
    │   │   ├── WorkflowDetailPage.tsx
    │   │   └── NotFoundPage.tsx
    │   ├── types/                   # TypeScript interfaces
    │   └── test/                    # Vitest test files
    ├── package.json
    └── vite.config.ts
```

---

## API Reference

### Base URL
```
http://localhost:8000
```

### Authentication
All protected endpoints require:
```
Authorization: Bearer <jwt_token>
```

### Key Endpoints

```
POST   /auth/register
POST   /auth/login
GET    /auth/me

GET    /workflows
GET    /workflows/summary
POST   /workflows
GET    /workflows/{workflow_id}
PATCH  /workflows/{workflow_id}
DELETE /workflows/{workflow_id}

GET    /workflows/{workflow_id}/tasks
GET    /workflows/{workflow_id}/tasks/with-dependencies
POST   /workflows/{workflow_id}/tasks
GET    /workflows/{workflow_id}/tasks/{task_id}
PATCH  /workflows/{workflow_id}/tasks/{task_id}
PATCH  /workflows/{workflow_id}/tasks/{task_id}/status
DELETE /workflows/{workflow_id}/tasks/{task_id}

GET    /workflows/{workflow_id}/tasks/{task_id}/dependencies
POST   /workflows/{workflow_id}/tasks/{task_id}/dependencies
DELETE /workflows/{workflow_id}/tasks/{task_id}/dependencies/{depends_on_task_id}

POST   /workflows/{workflow_id}/schedule

POST   /workflows/generate
POST   /workflows/proposals/commit

GET    /health
GET    /health/db
```

Interactive docs available at: `http://localhost:8000/docs`

---

## Getting Started

### Backend

```bash
cd backend

# Create virtual environment
python -m venv .venv
.venv\Scripts\activate        # Windows
source .venv/bin/activate     # Linux/macOS

# Install dependencies
pip install -r requirements.txt

# Configure environment
cp .env.example .env
# Configure JWT_SECRET_KEY and your AI provider key.
# Set MIGRATION_DATABASE_URL for Alembic and DATABASE_URL for the API.

# Run migrations as the schema owner
alembic upgrade head

# Before first startup, provision the runtime role as described below.

# Start dev server
uvicorn app.main:app --reload
```

After migration, a database administrator can apply [create_runtime_role.sql](backend/sql/create_runtime_role.sql) once in the target PostgreSQL database and configure authentication for `flowpilot_runtime`. Point the API's `DATABASE_URL` at that role. Supply `MIGRATION_DATABASE_URL` only to the migration process in production. On databases that grant `CREATE` on schema `public` to `PUBLIC`, remove that shared grant to keep schema creation restricted to the owner.

Rate limits use the ASGI client address. Behind a reverse proxy, configure the proxy to overwrite incoming `X-Forwarded-For` with the connecting client's address. Start Uvicorn with `--proxy-headers --forwarded-allow-ips 127.0.0.1` for a loopback proxy, or substitute the actual trusted proxy IP. Restrict backend access to that proxy. For direct deployments use `--no-proxy-headers`.

### Frontend

```bash
cd frontend

# Install dependencies
npm install

# Configure environment
# Create .env with:
# VITE_API_BASE_URL=http://localhost:8000

# Start dev server
npm run dev

# Run tests
npm run test

# Build for production
npm run build
```

---

## Environment Variables

### Backend (`.env`)

| Variable | Description | Default |
|---|---|---|
| `DATABASE_URL` | API connection using the limited runtime role | — |
| `MIGRATION_DATABASE_URL` | Alembic connection using the schema owner | — |
| `JWT_SECRET_KEY` | Random signing key (at least 32 bytes for HS256) | — |
| `JWT_ALGORITHM` | JWT signing algorithm | `HS256` |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Token expiry | `60` |
| `NVIDIA_API_KEY` | NVIDIA NIM API key | — |
| `NVIDIA_MODEL` | Model name | `minimaxai/minimax-m3.1-flash` |
| `NVIDIA_BASE_URL` | API base URL | `https://integrate.api.nvidia.com/v1` |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed origins | Development localhost only |
| `FRONTEND_ORIGIN` | Trusted HTTPS frontend origin for reset links, without a trailing slash | — |
| `RESET_FROM_EMAIL` | Verified sender email address without a display name | — |
| `BREVO_API_KEY` | Server-only Brevo transactional email API key | — |
| `RESEND_API_KEY` | Alternative for a verified Resend domain when Brevo is unset | — |
| `MAX_REQUEST_BODY_SIZE_BYTES` | Payload size limit | `1048576` (1 MB) |

### Frontend (`.env`)

| Variable | Description |
|---|---|
| `VITE_API_BASE_URL` | Backend API base URL |

### Release and recovery

For a Windows checkout inside a synced directory, keep backend credentials outside
that directory. Store them in `%LOCALAPPDATA%\FlowPilot\backend.env` with access
limited to your Windows account. Put the absolute path of this checkout's backend
directory in `%LOCALAPPDATA%\FlowPilot\checkout.txt` (UTF-8). The API and Alembic
use this file only for the registered checkout. Use the same private environment
path as the first argument to the scheduled backup script. Keep the checkout
path up to date if you move the project.

Apply the Alembic migrations with the migration role before switching the API to the new build.
Revision `aa5e818d0ac4` adds completion criteria and `ef8924a01b30` adds password recovery
and session revocation. Both upgrades preserve existing accounts and tasks. Downgrading
removes the new columns and their contents. Rotate the JWT signing key if rolling back
session revocation to avoid accepting previously revoked tokens.

For Brevo, verify a sender in [Senders](https://app.brevo.com/senders), enable transactional
email and create an API key. In Render's backend Environment set `BREVO_API_KEY`,
`RESET_FROM_EMAIL` (the verified address) and `FRONTEND_ORIGIN` (the HTTPS website
origin without a trailing slash). Save and redeploy. Keep keys out of frontend builds.
Disable email click tracking for reset links. Configure the frontend static host
to rewrite unmatched paths to `/index.html` so email links open the reset page.
Test with a mailbox you control. Links expire in 15 minutes and work once. Delivery
failures log an error type without the recipient, message or link. Monitor these events.
The public `/sample` page uses the rate-limited `POST /workflows/sample` calculator,
which makes no AI calls or database writes. The privacy notice is at `/privacy`.

### Encrypted PostgreSQL backups

Use a trusted backup host outside the web service. Install a compatible PostgreSQL
client and [age](https://github.com/FiloSottile/age). Configure a libpq service
for the direct Neon endpoint with TLS verification, read access to the complete
database and a protected password file. Set `PGSERVICE` to the service name,
`BACKUP_DIRECTORY` to a private existing folder outside this checkout and
`BACKUP_RECIPIENT` to the public age recipient. Store the private identity separately.

Schedule `python backend/scripts/backup.py` daily on that host, monitor exit status
and copy successful archives to protected off-host storage with an expiry policy.
The script streams a [custom-format dump](https://www.postgresql.org/docs/current/app-pgdump.html)
directly to age. It publishes an archive only after both commands succeed.
No schedule is enabled by checking out this repository.

The Windows alternative is `python backend/scripts/daily_backup.py backend/.env`.
Use the backend virtual environment with age, age-keygen, pg_dump and pg_restore on PATH.
It reads only `MIGRATION_DATABASE_URL` for a read-only dump over verified TLS. Under
`%LOCALAPPDATA%\FlowPilot`, restrict access to your Windows account, create a dedicated
`Backups` folder and generate `Keys\backup.agekey` with age-keygen. Keep a separate
offline copy of the key. This mode decrypts and reads the archive with pg_restore
without connecting to a restore target. Only after success does it expire timestamped
FlowPilot archives older than 14 days. This check does not replace a restore drill.

In Windows Task Scheduler check **FlowPilot Daily Backup** for a last result of 0
and a recent archive. The local task runs at 09:00 while signed in, catches up on missed
runs and retries failures three times at 15-minute intervals. It uses private copies of
both scripts in `%LOCALAPPDATA%\FlowPilot\runner\backend\scripts`. Refresh those copies
after reviewing updates. Moving the checkout or changing the Python or PostgreSQL
installation can break the task. Local copies alone cannot protect against device loss.

An optional second argument to `daily_backup.py` is a dedicated OneDrive backup
folder. Only verified age archives are copied. The script compares the files
before expiring copies older than 14 days. Verify cloud sync separately and keep
another copy of the decryption identity offline, away from the archives.

For a restore drill, decrypt a copy on an isolated host using the separate identity,
inspect the archive with `pg_restore --list`, and restore with `--no-owner --no-acl --exit-on-error`
to an empty disposable database. Verify revision, table counts, dependencies and app
access with delivery disabled. Record the outcome and securely dispose of test copies.
Before a real recovery, reconcile account deletions since the backup and invalidate
old sessions and reset links.

If stock PostgreSQL rejects Neon's `pg_attver` column setting, restore into a fresh
isolated database in three parts. Use `pg_restore --no-owner --no-acl` each time.
Render `--section=pre-data -f -` to SQL and pipe through
`python backend/scripts/portable_schema.py` into `psql -X -v ON_ERROR_STOP=1 -1 -f -`.
Restore `--section=data` directly with pg_restore to that same database. Repeat
the schema pipeline with `--section=post-data`. Decrypt a fresh stream for each
part, check every process exit code and discard the drill database on failure.
Never pipe row data through the schema filter.

### Production monitoring

The public repository runs **FlowPilot production checks** hourly and on manual
dispatch. It checks the site, reset page, API health, browser origin and a
stateless 43-hour schedule. It sends no email. Review failures in GitHub Actions
and check the backend's Render logs. The `recent_failure` flag indicates an HTTP
5xx, unhandled exception or reset delivery error in the last two hours on the
current process. It resets when that process restarts. The scheduled check cannot
detect every short outage or verify actual delivery. Review the restricted
Brevo key monthly and rotate before its expiry or 90 days of inactivity.

