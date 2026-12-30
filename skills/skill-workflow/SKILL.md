---
name: skill-workflow
description: "Trigger: skill-workflow, inicializar contrato, dev vs main, triage, release a main, verificar git y github, swf guide, guia git. Aplica el contrato universal de desarrollo."
license: MIT
metadata:
  author: "ysrael-rojas"
  version: "1.7.0"
---

## Activation Contract

Activate this skill when:
- Initializing or auditing a repository under the universal software development contract (`skill-workflow`).
- Checking Git initialization, `dev` vs `main` branch safety, or GitHub remote connection before starting work.
- Executing a controlled release (`dev -> main`), emergency hotfix (`hotfix/* -> main -> dev`), or contract update prompt.

Do not activate when the user explicitly overrides the branch policy for an external repository.

## Hard Rules

- Read `references/contract.md` when the full Layer A specification is needed.
- Never commit or edit on `main`/`master`; develop on `dev` or short `feat/*`/`fix/*` branches from `dev`.
- Keep Git authorship strictly human: never add AI `Co-Authored-By` trailers or tool footers to commits or PRs.
- Never run `git push`, create a GitHub repo, or apply contract updates without explicit user confirmation.
- If a newer `skill-workflow` version is detected, notify the user and ask before running `update` or `install-global`.
- Classify every request before touching files across the 4 lanes (read-only, micro-change, medium 1-gate, large 2-gate); if uncertain, escalate to the stricter lane and persist specs in `docs/specs/` (or external wiki `specs/`).
- Never run seeds or destructive resets against production databases, and never commit real `.env` secrets.
- When running `swf install-global` or `swf init`, ask the user in chat about optional LLM Wiki first and always pass `--with-wiki` or `--no-wiki` explicitly (never block waiting on an interactive CLI prompt).

## Decision Gates

| Situation | Action |
|---|---|
| Newer version detected at session start | Inform user (`old -> new`) and ask whether to update before editing |
| Folder is not a Git repository | Warn user; offer `git init -b main` + `dev` or proceed locally without Git |
| Missing `origin` GitHub remote | Warn non-blockingly and show `gh repo create` / `git remote add` commands |
| Active branch is `main` or `master` | Switch to `dev` (or create `dev` from `main` in own repo with commits) |
| Read-only request (question, review, audit) | Answer without editing any file |
| Micro-change (1–2 files, no DB/contract/deps/CI/auth impact) | Edit on `dev`, run minimal check, log in `docs/registro-cambios.md` without commit SHA |
| Medium change (3+ files, bounded logic, no irreversible decisions) | Delegate to `spec-and-slice`: save compact spec + tasks in `docs/specs/`, get **1 explicit approval**, implement on `dev`, verify |
| Large / architectural change (new app/module, DB, auth, contracts, coupled decisions) | Delegate to `spec-and-slice`: **Gate 1** approve WHAT/WHY spec (`status: approved`), **Gate 2** approve task/slice breakdown, offer Orchestrator vs `/swarm`, implement on `dev`, verify, compile durable facts to `docs/wiki/` |
| Bug, crash, failing/flaky test, or regression | Delegate to `debug` (reproduce and confirm root cause before editing) |
| On-demand security review / OWASP / secret audit | Delegate to `security-audit` (read-only with `file:line` evidence) |
| Project has `gitGuide: true` in `.agents/skill-workflow.json` | Include recommended commit message, branch commands, and PR title/body (`gh` + GitHub Web) or suggest `swf guide` without auto-committing/pushing |
| Project enables optional LLM Wiki (`docs/wiki/` or external) | Use `swf wiki` (`init`, `status`, `context`, `lint`, `on`, `off`, `review`, `add`, `resolve`, `search`, `migrate`, `path`, `prune`) and delegate compilation rules to the `llm-wiki` skill |
| Host is Antigravity and sidecar UI plugin `skill-workflow/swf_panel` is enabled | Exclusively in Antigravity, include the clickable pill `[Skill Workflow](sidecar://skill-workflow/swf_panel/)` at the end of relevant replies (do not auto-open the side pane) |
| Release `dev -> main` or emergency `hotfix/*` | Follow `references/release-checklist.md` |

## Execution Steps

1. Check for pending `skill-workflow` update notices; if one exists, inform the user and ask before proceeding.
2. Run pre-edit checks: `git rev-parse --is-inside-work-tree`, `git branch --show-current`, and `git remote get-url origin`.
3. If initializing or auditing a repo, prefer running `skill-workflow init` / `skill-workflow doctor` (or mirror Layer B `AGENTS.md`, `docs/registro-cambios.md`, and `.githooks/`).
4. Execute triage (micro-change vs significant) and follow the corresponding protocol in `references/contract.md`.
5. On completion, run project verification commands (`lint`, `typecheck`, `test`, `build`) and report exact results.
6. Exclusively in Antigravity, when the sidecar UI plugin `skill-workflow/swf_panel` is installed, end relevant responses with the clickable pill `[Skill Workflow](sidecar://skill-workflow/swf_panel/)` so the user can open the side panel on click (without forcing it open).

## Output Contract

Return:
- Version/update status (and whether user approved updating).
- Git and GitHub remote check results (`branch`, `origin` status).
- Triage classification (`solo lectura`, `micro-cambio`, `mediano 1P`, or `grande 2P`).
- Files created/modified and verification commands executed with results.

## References

- `references/contract.md` — full Layer A universal governance contract.
- `references/release-checklist.md` — `dev -> main` promotion and `hotfix/*` runbook.
- `references/commands.md` — complete CLI commands and `swf guide` reference table.
