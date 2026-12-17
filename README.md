# Kindling

A study tracker built with Django REST Framework and React. It keeps subjects, focus sessions, tasks, notes and past question papers in one place and calculates weekly stats from your activity.

Live demo: https://kindling-jet.vercel.app (demo account: `demo` / `KindleDemo2026!`)

![Dashboard](docs/screenshots/dashboard.png)

## Features

- **Dashboard**: daily focus goal, weekly minutes, streak, XP and levels, badges, subject progress, exam countdowns and recent activity.
- **Focus timer**: 15/25/45/60 minute presets or a custom length. The countdown uses a saved end time, so it keeps running across refreshes and tab switches. Sessions can also be logged manually.
- **Subjects**: weekly targets, exam dates, colour labels and links to related sessions, tasks and library items.
- **Tasks**: three-column board (To do / In progress / Done) with drag and drop, priority, due dates and filters.
- **Library**: notes with markdown-lite text, tags, pinning, links and attachments; past papers with exam type, year, tags and downloads. Uploads are limited to 10 MB and an allow-list of file extensions.
- **Study coach**: rule-based recommendations and chat built from your logged data. You can optionally connect Google Gemini or any OpenAI-compatible API for rephrased replies. Without a key the local rules coach is used.
- **Account**: JWT login and registration, profile settings, demo account and global search with `Ctrl/Cmd + K`.

| Focus room | Tasks | Library | Study coach |
| --- | --- | --- | --- |
| ![Focus room](docs/screenshots/focus.png) | ![Tasks](docs/screenshots/tasks.png) | ![Library](docs/screenshots/library.png) | ![Coach](docs/screenshots/coach.png) |

## Tech stack

- **Backend**: Python 3.10+, Django 5.2, Django REST Framework, SimpleJWT, drf-spectacular, Pillow
- **Database**: SQLite locally, or PostgreSQL through `DATABASE_URL`
- **Frontend**: React 19, Vite 6, React Router 7, Recharts, lucide-react
- **Styling**: custom CSS with design tokens in `frontend/src/styles/`

## Project structure

```text
backend/
  config/       Django settings and root URLs
  accounts/     User model, auth and profile endpoints
  study/        Subjects, sessions, tasks, analytics and search
  library/      Notes, question papers, tags and uploads
  coach/        Rules engine, optional AI client and chat threads
  media/        Local uploads (not committed)
frontend/
  src/
    components/  Shared UI components
    context/     Auth, study data and toast providers
    lib/         API client, formatters, constants and helpers
    pages/       Dashboard, Focus, Subjects, Tasks, Library, Coach, Auth, 404
    styles/      CSS tokens and page styles
docs/screenshots/
```

## Local development

### Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py seed_demo --fresh
.\.venv\Scripts\python.exe manage.py runserver
```

On macOS or Linux, use `python -m venv .venv`, `source .venv/bin/activate`, `pip install -r requirements.txt` and `cp .env.example .env`.

The API runs at `http://127.0.0.1:8000/`. API docs are at `/api/docs/`.

### Frontend

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173/`. Vite proxies `/api` and `/media` to Django during development.

If `npm` is blocked by PowerShell execution policy, use `npm.cmd`.

### Demo account

| Field | Value |
| --- | --- |
| Username | `demo` |
| Password | `KindleDemo2026!` |
| Email | `maya@kindling.app` |

`seed_demo --fresh` creates six weeks of sample data for the demo user only: subjects, focus sessions, tasks, notes, question papers and a sample coach conversation.

## Environment variables

### Backend (`backend/.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `DJANGO_SECRET_KEY` | development fallback | Set a random value in production |
| `DJANGO_DEBUG` | `1` | Set to `0` in production |
| `DJANGO_ALLOWED_HOSTS` | `127.0.0.1,localhost,testserver` | Comma-separated allowed hosts |
| `DJANGO_TIME_ZONE` | `Asia/Kolkata` | Timezone for dates, streaks and weekly totals |
| `DATABASE_URL` | SQLite `backend/db.sqlite3` | PostgreSQL or other `dj-database-url` URL |
| `CORS_ALLOWED_ORIGINS` | local Vite origins | Origins allowed to call the API |
| `CSRF_TRUSTED_ORIGINS` | empty | Trusted origins for Django admin over HTTPS |
| `AI_PROVIDER` | `auto` | `auto`, `rules`, `gemini` or `openai` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | empty, `gemini-2.5-flash` | Gemini configuration |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | empty, OpenAI URL, `gpt-4o-mini` | OpenAI-compatible API configuration |
| `AI_TIMEOUT_SECONDS` | `20` | Provider request timeout |
| `DJANGO_MEDIA_ROOT` | `backend/media` | Upload directory |

### Frontend (`frontend/.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_API_URL` | empty | Full API origin when frontend and API are on different domains. Leave empty when they share an origin. |
| `VITE_PROXY_TARGET` | `http://127.0.0.1:8000` | Dev server proxy target |

## Tests

```powershell
cd backend
.\.venv\Scripts\python.exe manage.py test

cd ..\frontend
npm.cmd run build
```

The backend test suite covers auth, analytics rules, per-user data isolation, uploads, the coach rules engine and the optional AI client.

## API overview

All endpoints except `health`, `register`, `login` and `refresh` require `Authorization: Bearer <access>`.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health/` | Health check |
| `POST` | `/api/auth/register/` | Create an account |
| `POST` | `/api/auth/login/` | Sign in with username or email |
| `POST` | `/api/auth/refresh/` | Refresh access token |
| `POST` | `/api/auth/logout/` | Blacklist refresh token |
| `GET`, `PATCH` | `/api/auth/me/` | Read or update profile |
| `GET` | `/api/dashboard/` | Dashboard data |
| `GET` | `/api/search/?q=` | Search subjects, tasks, notes and papers |
| `GET`, `POST` | `/api/subjects/`, `/api/sessions/`, `/api/tasks/` | List or create items |
| `GET`, `PATCH`, `DELETE` | `/api/subjects/<id>/`, `/api/sessions/<id>/`, `/api/tasks/<id>/` | Retrieve, update or delete an item |
| `GET`, `POST` | `/api/library/notes/`, `/api/library/papers/` | List or create notes and papers |
| `GET`, `PATCH`, `DELETE` | `/api/library/notes/<id>/`, `/api/library/papers/<id>/` | Retrieve, update or delete library items |
| `GET` | `/api/library/notes/<id>/download/`, `/api/library/papers/<id>/download/` | Download an attachment or paper |
| `GET` | `/api/library/tags/` | List tags |
| `GET` | `/api/coach/status/` | Coach provider status |
| `GET` | `/api/coach/recommendations/` | Coach suggestions |
| `GET`, `POST` | `/api/coach/conversations/` | List or create chat threads |
| `GET`, `DELETE` | `/api/coach/conversations/<id>/` | Read or delete a thread |
| `POST` | `/api/coach/conversations/<id>/messages/` | Send a message |

## Deployment

`vercel.json` deploys the Vite frontend and the Django API as two Vercel Services in one project. Requests to `/api`, `/admin` and `/static` go to Django, and all other paths go to the frontend.

Serverless functions do not keep local files, so the production deployment needs:

- A PostgreSQL database (`DATABASE_URL`), for example from Neon, Supabase or Vercel Marketplace.
- Backend environment variables: `DJANGO_SECRET_KEY`, `DJANGO_DEBUG=0`, `DJANGO_ALLOWED_HOSTS` (include your `.vercel.app` domain), `CORS_ALLOWED_ORIGINS` (your Vercel URL) and optionally the AI provider keys.
- `VITE_API_URL` left empty because frontend and API share the same domain.

Run migrations against the production database before the first use:

```powershell
cd backend
$env:DATABASE_URL = "postgres://..."
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py seed_demo --fresh
```

Uploads to the local filesystem are not persistent on serverless hosting. Use object storage or a server with a persistent disk if production file uploads are needed.
