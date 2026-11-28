# ADR-0010: lefthook for Git hooks

- **Status:** accepted (2026-10-13, decided in Phase 0; ADR written 2026-10-25,
  Phase 7 doc pass — the decision was already implemented and only its
  written record was owed)
- **Decider:** yassine808 + agent, per PLAN §3 ("Git hooks: lefthook …
  cross-platform (Windows-friendly, Go binary) — husky/shell hooks are
  flaky on Windows")

## Context

The repo is developed on Windows and built on Linux CI, so the hook runner
has to behave identically in both shells. The gate that CI enforces
(lint → typecheck → vitest → check:env → build) should fail locally at the
commit itself, not a push later. Husky's hook scripts are POSIX-shell based
and historically awkward on Windows (PATH quoting, `sh` availability,
CRLF), which is exactly the failure mode the plan's risk register R7 calls
out.

## Decision

**lefthook (Go binary, installed via pnpm and `lefthook install` from the
`prepare` script) runs two hooks:**

- `pre-commit` — `next typegen && tsc --noEmit`, plus lint-staged
  (Prettier) on the staged files. Typegen-first matters: route types live
  in `.next/types` and do not exist on a fresh clone, so a bare `tsc`
  would fail for the wrong reason.
- `commit-msg` — commitlint with the conventional config, so history stays
  machine-readable (`feat:`, `fix:`, `docs:`, …).

CI remains the authority: hooks are a developer-loop convenience and can
be bypassed with `--no-verify`, so every check is repeated in the 9-check
workflow.

## Alternatives considered

- **husky:** the default choice, but shell-script hooks on Windows were
  the exact problem this repo had already been warned about, and the repo
  has Windows as its only dev machine. Rejected.
- **No hooks (CI only):** every style/type error costs a full CI round
  trip (~minutes) instead of ~5 seconds locally. Rejected.
- **Node-based custom runners:** one more dependency class to keep
  cross-platform. Rejected.

## Consequences

- Every commit runs typecheck; a broken type cannot be committed by
  accident (this caught several real mistakes during Phases 1–5).
- New contributors need `pnpm install` (the `prepare` script installs the
  hooks) — documented in the README quickstart.
- Bypassing the gate requires an explicit `--no-verify`, which is a
  deliberate, greppable act rather than an oversight.
