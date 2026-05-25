# AI Short Drama Factory - Agent Guide

## Project Purpose

This project is a Windows local web-style AI short drama production tool.

The target user is a solo creator who has some basic AI experience, understands prompts, and can configure API keys. The product should help them import already-written episodic scripts, choose an episode, auto-split it into storyboards, generate editable prompts, bind character reference images and cloned voices, batch-generate shot videos, and assemble a complete episode with subtitles, voiceover, background music, and transitions.

The first delivery target is a one-off custom Windows installer, not a public SaaS product.

## Core Product Flow

1. Configure local workspace directory.
2. Configure user-owned API keys.
3. Import scripts that already contain episode structure.
4. Select an episode.
5. Auto-split the episode into editable storyboards.
6. Generate prompts for each storyboard.
7. Preview, edit, and confirm storyboard details.
8. Configure characters, voice, style, subtitles, BGM, and transitions.
9. Batch-generate shot videos.
10. Retry failed shots without stopping the whole task.
11. Assemble all shots into a full MP4 episode.
12. Optionally export SRT subtitles and Excel/CSV storyboard sheets.

## Expected Tech Stack

Prefer this stack unless there is a strong reason to change it:

- Frontend: React or Next.js with TypeScript.
- Backend: Local service with Node.js/TypeScript or Python/FastAPI.
- Desktop packaging: Windows installer, likely Electron or Tauri.
- Database: Local database such as SQLite.
- Background jobs: Local task queue with persistent task state.
- Video processing: FFmpeg.
- File storage: User-selected project workspace on D drive by default.

All project-generated caches should stay under:

```text
D:\vscode作品集\ai-short-drama-factory\cache
```

Use these cache folders when relevant:

```text
D:\vscode作品集\ai-short-drama-factory\cache\npm
D:\vscode作品集\ai-short-drama-factory\cache\pip
D:\vscode作品集\ai-short-drama-factory\cache\temp
```

## API Integrations

The product should be designed around pluggable providers.

Prompt/storyboard models:

- GPT
- Gemini
- Doubao

Video generation models:

- Jimeng 2.0
- Grok Imagine

Voice features:

- Voice cloning
- Automatic voiceover
- Subtitle alignment

Advanced lip sync is planned for later and is not required in the first version.

Do not hardcode personal API keys. Test keys may be used locally during development, but they must never be committed and must be removed before delivery. The final product should let the customer enter their own API keys in a settings page.

## Code Style Preferences

- Prefer TypeScript for frontend and Node backend code.
- Keep modules small and named by product concepts: projects, episodes, storyboards, characters, voices, tasks, exports, providers.
- Use explicit types for persisted data and API boundaries.
- Keep provider-specific code behind adapter interfaces.
- Keep UI copy concise and practical.
- Prefer predictable, utilitarian UI over marketing-style pages.
- Use clear file and folder names in English.
- Avoid unnecessary abstractions until there are at least two real implementations.
- Add comments only where they explain non-obvious decisions.
- Keep generated files, caches, API responses, videos, and temporary media out of source control.

## Commit Message Style

Commit messages should be readable and describe the real user-facing or developer-facing change in plain language.

Use this format:

```text
type: 中文说明
```

Good examples:

```text
fix: 修复登录后页面闪一下的问题
feat: 添加导出 CSV 功能
refactor: 拆分超长的 UserProfile 组件
docs: 补充分镜编辑字段说明
chore: 更新项目基础配置
```

Preferred types:

- `feat`: new feature
- `fix`: bug fix
- `refactor`: code restructuring without behavior changes
- `docs`: documentation
- `test`: tests
- `style`: formatting or UI styling only
- `chore`: maintenance or tooling

Avoid vague messages such as `update`, `fix bug`, `change files`, or `wip`.

## Product Priorities

P0:

- Script import, episode management, auto-storyboarding, editable prompts.
- Batch shot video generation with retry, pause, resume, and per-shot failure handling.
- Full episode assembly with subtitles, voiceover, BGM, transitions, and MP4 export.

P1:

- Project-level character library with multiple reference images per character.
- Model selection for GPT, Gemini, Doubao, Jimeng 2.0, and Grok Imagine.
- Style presets and style reference images.
- Voice cloning and automatic narration.
- Project package export.

P2:

- Advanced lip sync.
- Team accounts and permissions.
- Cloud sync.
- Publishing to social platforms.
- Professional multi-track video editing.

## Things Not To Touch

- Do not move this project outside `D:\vscode作品集\ai-short-drama-factory`.
- Do not store project caches on the system drive unless explicitly requested.
- Do not commit API keys, access tokens, private credentials, generated videos, cache files, or local databases.
- Do not remove user-created files or generated media unless the user explicitly asks.
- Do not introduce cloud dependencies that are required for local startup.
- Do not build account systems, SaaS billing, or team permissions in the first version.
- Do not promise perfect character consistency; the app should pass reference images to providers, but final consistency depends on provider capabilities.
- Do not treat this as a generic video editor. The main workflow is script-to-storyboard-to-AI-video-to-episode.

## Development Notes

The app must support long-running jobs. Users should be able to start generating episode one, then continue preparing episode two while the first task is still running.

Every long task should persist status and expose progress:

- waiting
- running
- paused
- completed
- failed
- retrying

Errors should be visible to the user and actionable. A failed shot should not fail the entire episode generation task.
