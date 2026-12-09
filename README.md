# Cynos

> **Languages:** English · [简体中文](./README-zh-CN.md)

Cynos is an autonomous AI engineering runtime for the [pi](https://github.com/earendil-works/pi-coding-agent) coding agent. It lets an agent work freely, then verifies completion with **evidence-based checkpoints** instead of trusting a plain "done" message.

The name **Cynos** comes from **cynosure** — the North Star: a guiding point for agents to navigate complex engineering work without losing the evidence trail.

[![npm version](https://img.shields.io/npm/v/@cynos-ai/engineer.svg)](https://www.npmjs.com/package/@cynos-ai/engineer)
[![GitHub release](https://img.shields.io/github/v/release/cynos-ai/engineer.svg)](https://github.com/cynos-ai/engineer/releases)

## Requirements

- Node.js 22 or newer
- [pi](https://github.com/earendil-works/pi-coding-agent) installed and available as `pi`
- Engineer bundles `@cynos-ai/tools`, providing the shared search, vision, and browser tools

---

## Why Cynos

AI agents are great at producing convincing completion summaries. The hard part is trusting them.

- "I fixed the bug" — did it actually reproduce first?
- "Tests pass" — did it run the real test suite, or summarize from memory?
- "I updated the docs" — did it really write the file?

Cynos changes the trust model. The agent works however it wants; before it claims done, Cynos checks the claim against **captured tool results** — the actual reads, writes, bash commands, search/fetch results, and subagent calls that happened in the session. No captured evidence, no completion.

### Evidence Checkpoint Loop

```text
  User Task ──▶ cynos_start_work (routes to 1 of 12 practices)
                        │
                        ▼
             Agent works freely (read / edit / bash / subagent)
                        │   ▲
   every tool call      │   │  FAIL: work stays active with
   auto-captured into   │   │  actionable missing evidence
   capturedToolResults  ▼   │
             cynos_check_completion(completionEvidence)
                        │
                        │  PASS: claim matches captured tool results
                        ▼
               Archived in .cynos/archive/
```

### Before vs. After

| | Without Cynos | With Cynos (`develop` practice) |
| --- | --- | --- |
| **Agent behavior** | Edits `src/app.ts`, skips running tests, writes *"Added `multiply()` and verified all tests pass."* | Edits `src/app.ts`, calls `cynos_check_completion` claiming tests passed without a captured test run |
| **Outcome** | False **"done"** shipped silently to the user | **Blocked** — `verification-command-passed` fails (`no clean test/verification bash result captured after last production write`); agent runs real `npm test`, re-checks, and only then completes |

## Quick start

Install Cynos into pi (global, for the current user):

```bash
pi install npm:@cynos-ai/engineer
```

Or install it project-locally (writes to `.pi/settings.json`, shareable with your team):

```bash
pi install npm:@cynos-ai/engineer -l
```

Open pi in any project and just describe the work in natural language:

```text
> Add a multiply function to src/app.ts and verify it works.
```

Cynos routes the request to the right practice (here: `develop`), lets the agent implement, then runs `cynos_check_completion`. If a checkpoint finds missing real evidence, the work stays active with an actionable reason — not a false "done". When all checkpoints pass, the work is archived under `.cynos/archive/`.

Upgrade or remove:

```bash
pi update --extensions       # upgrade all installed packages
pi remove npm:@cynos-ai/engineer
```

## Core model

```text
practice = methodology skill + completion checkpoints
work     = objective + acceptanceCriteria + status + completionEvidence + capturedToolResults
```

There is no activity state machine and no per-step ceremony. The agent starts a work item, explores/edits/tests normally, then calls `cynos_check_completion`. If checkpoints fail, the work stays active with actionable missing evidence. If they pass, the work is archived under `.cynos/archive/`.

## Practices

Cynos includes **12 specialized practices** grouped across the full engineering lifecycle. Users can describe work naturally or invoke slash commands (`/develop`, `/debug`, `/review`, `/test`, `/release`, `/onboard`, etc.):

| Category | Practice | Purpose & Key Evidence Gate |
| --- | --- | --- |
| **Core Engineering** | `develop` | Implement features, runtime config, and general changes (requires captured clean verification after final write) |
| | `debug` | Reproduce, diagnose, fix, and verify bugs (requires captured failure reproduction + clean post-fix verification) |
| | `refactor` | Behavior-preserving structural changes (requires baseline & post-refactor verification + reviewer check) |
| **Quality & Review** | `review` | Read-only assessment of code, PRs, commits, or docs (blocks stray production writes; requires read evidence) |
| | `test` | Run real tests/checks and report an evidenced `PASS` / `FAIL` / `FLAKE` / `BLOCKED` verdict |
| | `usability` | Frontend usability observation, fix, and re-verification (requires before/after browser evidence) |
| **Design & Docs** | `ui-design` | Visual UI, design-system, and styling work (requires browser render evidence + design alignment) |
| | `docs` | Documentation and report-only changes (enforces docs-only path boundary; no runtime behavior edits) |
| **Lifecycle** | `onboard` | Explore an existing repository and create/refresh durable project memory (`PROJECT.md`, `docs/testing.md`) |
| | `init` | Scaffold and verify a brand-new project from scratch |
| | `release` | Push, tag, publish, deploy, and post-release CI/CD validation (gates external side-effect commands) |
| | `default` | Narrow fallback for repo metadata maintenance when no specialized practice applies |

## Tools

Work lifecycle:

- `cynos_start_work` · `cynos_work_status` · `cynos_check_completion`
- `cynos_ask_user` · `cynos_resume_work` · `cynos_abandon_work`

Capabilities:

- `cynos_subagent` · `cynos_search` · `cynos_fetch`

## State and configuration

Project state lives in the target project:

```text
.cynos/
  work.json
  last-outcome.json
  archive/
```

User configuration lives in:

```text
~/.pi/agent/cynos-engineer.json
```

The `/cynos-config` command edits common settings: language, onboard mode, subagent timeout, `PROJECT.md` injection limits, and work-aware compaction. Search API keys, vision model, and browser options live in `@cynos-ai/tools` — edit them via `/cynos-tools-config`.

## Documentation and maintenance

- [Documentation index](./docs/README.md)
- [Architecture](./docs/architecture.md)
- [Installation](./docs/installation.md)
- [Development](./docs/development.md)
- [Testing](./docs/testing.md)
- [Release](./docs/release.md)
- [Contributing](./CONTRIBUTING.md)
- [Security policy](./SECURITY.md)
- [Changelog](./CHANGELOG.md)

## License

Cynos Engineer is licensed under the [MIT License](./LICENSE).

The bundled `skills/ui-design/` material retains its upstream MIT attribution;
see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) and
[`skills/ui-design/SOURCE.md`](./skills/ui-design/SOURCE.md).
