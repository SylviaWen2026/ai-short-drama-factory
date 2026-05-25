# AI Short Drama Factory

Windows local web-style AI short drama production tool.

The app helps solo creators import episodic scripts, split an episode into editable storyboards, generate prompts, bind character reference images and cloned voices, batch-generate shot videos, and assemble a full MP4 episode with subtitles, voiceover, background music, and transitions.

## Tech Plan

- Desktop shell: Electron
- Frontend: React + TypeScript + Vite
- Backend: Node.js + TypeScript
- Runtime: Node.js 24+
- Database: SQLite
- Video processing: FFmpeg in a later phase
- Package manager: npm workspaces

## Project Structure

```text
/
|-- apps/
|   |-- desktop/          # Electron desktop shell and Windows packaging entry
|   |-- web/              # React frontend UI
|   `-- server/           # Local Node.js backend service
|-- packages/
|   |-- shared/           # Shared types and constants
|   |-- providers/        # API adapters for GPT, Gemini, Doubao, Jimeng, Grok, voice services
|   `-- ffmpeg/           # FFmpeg command helpers and video assembly utilities
|-- docs/                 # Product docs, PRD, API notes, delivery notes
|-- scripts/              # One-off scripts and developer automation
|-- tests/                # Unit, integration, and workflow tests
|-- cache/                # Local project caches, must stay on D drive and out of git
|   |-- npm/              # npm cache
|   |-- pip/              # pip cache
|   `-- temp/             # temporary files
|-- workspace/            # User project files, generated media, local outputs
|-- AGENTS.md             # Instructions for AI agents entering this project
|-- .editorconfig         # Editor formatting basics
|-- .gitignore            # Files that must stay out of git
|-- .npmrc                # npm cache and install behavior
|-- .prettierrc           # Prettier formatting rules
|-- eslint.config.js      # ESLint rules for JS/TS code
|-- package.json          # Root workspace scripts and shared dev tools
`-- tsconfig.base.json    # Shared TypeScript compiler options
```

## Directory Rules

- Put Electron shell code in `apps/desktop`.
- Put user-facing React pages and components in `apps/web`.
- Put local API routes, task queue logic, database access, and file management in `apps/server`.
- Put shared product types in `packages/shared`.
- Put model/provider API adapters in `packages/providers`.
- Put FFmpeg command construction and video assembly helpers in `packages/ffmpeg`.
- Put documentation in `docs`.
- Put disposable developer scripts in `scripts`.
- Put tests in `tests`.
- Put generated media and user project output in `workspace`.
- Keep caches in `cache`.

Do not commit API keys, local databases, generated videos, cache files, or customer project data.

## Common Commands

```bash
npm run dev:web
npm run dev:server
npm run dev:desktop
npm run build
npm run typecheck
npm run lint
npm run format
```

Dependencies are installed with npm. npm should use:

```text
D:/vscode作品集/ai-short-drama-factory/cache/npm
```

## Local Server

The first backend service lives in `apps/server`.

Current endpoints:

```text
GET  /health      # service status, project root, workspace, cache, database path
GET  /settings    # current local settings
POST /settings    # update workspaceDir, databasePath, cacheDir, or ffmpegPath
GET  /projects    # list imported projects
GET  /episodes    # list episodes by projectId query
POST /scripts/parse
POST /scripts/import
GET  /storyboards
POST /storyboards/generate
POST /storyboards/update
```

Default port:

```text
http://127.0.0.1:48180
```

Runtime files created by the local server:

```text
.local/settings.json
workspace/.app/factory.sqlite
workspace/projects/
workspace/media/
workspace/exports/
```

## Script Import

Phase 4 supports paste input and `.txt` / `.md` file upload from the web UI.

Supported episode markers:

```text
第1集
第一集
第 01 集
EP01
Episode 1
```

Parsing can preview detected episodes without saving. Importing creates a project and saves each episode into SQLite.

## Storyboards

Phase 5 supports a local mock storyboard generator with the same output shape planned for GPT, Gemini, and Doubao.

Current storyboard flow:

```text
Select project -> select episode -> choose prompt model -> generate storyboards -> edit fields -> save or confirm
```

Editable fields include source segment, visual description, characters, scene, camera language, mood, dialogue, subtitle, voiceover text, video prompt, duration, style, reference image, regeneration flag, and status.

## Production Pipeline Skeleton

Phases 6-14 now provide a runnable local product skeleton:

- Character library with seven reference image slots per character.
- Voice records for cloned voice samples.
- API credential records for GPT, Gemini, Doubao, Jimeng 2.0, Grok Imagine, and voice clone providers.
- Mock video generation tasks for each storyboard.
- Mock episode assembly that writes placeholder MP4, SRT, and CSV files into `workspace/exports`.
- Task center with pause, resume, and retry status updates.
- Electron desktop shell.
- Windows NSIS installer build.

The current provider behavior is intentionally mock/local. Real GPT, Gemini, Doubao, Jimeng 2.0, Grok Imagine, voice cloning, lip sync, and FFmpeg execution should be implemented behind the existing provider/task interfaces after API keys and provider docs are available.

## Windows Installer

Build command:

```bash
npm run package:win
```

Generated installer:

```text
release/AI Short Drama Factory-0.1.0-setup.exe
```

The installer is unsigned. Windows may show a warning until code signing is configured.
