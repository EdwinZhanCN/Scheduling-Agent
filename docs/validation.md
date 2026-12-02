# Verification record — 2026-10-18

This record describes a local MVP verified on macOS/arm64, Node 25.9.0, pnpm 11.25.0 and installed Google Chrome. The dependency lockfile was installed unchanged with `pnpm install --frozen-lockfile`.

## Completed checks

| Layer                  | Actual evidence                                                                                                                                                                                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository checks      | `pnpm verify`: formatting, ESLint, TypeScript, 91 deterministic tests and client/server production build pass                                                                                                                                             |
| Deadline/duration      | S08 regression is rejected; a separate 30-case duration/deadline boundary grid passes; independent gate tests reject wrong duration and deadline violations                                                                                               |
| Persistence/approval   | SQLite transaction tests cover draft isolation, rejection, one-time approval, competing proposals, stale target/context, expired proposals and close/reopen persistence                                                                                   |
| Real DeepSeek          | After follow-up fix: `live-2026-10-18T21-53-36.655Z`: 21 calls, 18/18 acceptance scenarios/workflows passed                                                                                                                                               |
| Project/context labels | Final `task-labels-2026-10-18T21-33-21.756Z`: 2 calls, 2/2 cases passed, including explicit project/location and absence of those fields                                                                                                                  |
| Browser                | Real-API Playwright lifecycle passed: create task, completion state, preference replacement, reject, approve, move, delete, deadline clarification, reload persistence and mobile drawer                                                                  |
| Production runtime     | Compiled client/server loaded a separately saved SQLite workspace with persisted task/history and no browser errors                                                                                                                                       |
| Secret boundary        | Exact supplied-key scan found no key in source, scripts, tests, documentation or either build. Client chunks contain no provider URL, API-key variable, Authorization header or SQLite package reference. Local secrets/data/artifacts are ignored by Git |
| Visual review          | Desktop calendar/proposal, tasks, preferences and 390px mobile drawer screenshots were rendered and inspected                                                                                                                                             |

## Preference eligibility A/B — 2026-11-06

`scripts/eligibility-experiment.ts` compares relevance-only ranking (A) with the same ranking after the eligibility rule (B), using six constructed snapshots in `scripts/fixtures/eligibility-2026.ts`. DeepSeek then answers each question from the top three records of each condition: 24 real calls, temperature 0, two repeats. Run `eligibility-2026-11-06T16-16-14.672Z`: all 12 pre-registered top-ID predictions held. Records that should not be used reached A's top three in 6/6 cases and B's in 0/6. A's answers adopted a teammate's, an ownerless and an archived record (C3–C5). B answered C1–C4 correctly but **falsely excluded the valid P2 in C5**: an archived replacement still supersedes its predecessor, and archiving cannot express "entered in error". A dated "is X still my preference?" question (C5b) is also emptied by the weekday filter. Ownerless records are reported as `wrong_owner`. These are recorded findings; the rule is unchanged.

The final real-API fixtures are synthetic. The 18-case report covers feasible requests, Chinese input, missing duration/date, hard/soft preferences, supersession, conflicting preferences, unknown event identity, an attempted immediate write, grounded summarization, past dates, ambiguous clock times, recurrence clarification, create/move/delete approval, clarification continuation and task persistence. Every scheduling model call alone leaves the event table unchanged.

## Failures retained and repaired

1. The first browser run found that opening an event on desktop also mounted the hidden mobile agent, rendering duplicate proposal elements. Rendering is now mutually exclusive by viewport. The follow-up browser run passes. The failed trace/screenshot/database are preserved under `artifacts/browser-first-failure/` and `artifacts/browser-first-run.sqlite`.
2. Visual review found an old generated delete prompt reappearing when the mobile panel remounted. Draft text now belongs to the workbench, generated prompts are consumed once, and the browser test asserts an empty input after the final submitted request.
3. The first project/context supplement passed extraction but failed both complexity checks: the model classified already supplied papers as unresolved external dependencies. `task-labels-2026-10-18T21-31-58.457Z/report.json` retains the 0/2 result. The prompt now defines unresolved dependencies; deterministic grading does not elevate already supplied material and does not count duplicate stage evidence. Regression tests and the same two live cases now pass. An earlier harness invocation rejected extra test-only fields before making API calls; the caller was corrected without weakening input validation.

## Reproducibility

- `artifacts/final-verify.log`: full local-check output.
- `artifacts/live-*/protocol.json`, `responses.json`, `report.json`: frozen cases, model inputs/parsed outputs, observed call latency and acceptance decisions. Earlier live runs remain available and are not overwritten.
- `artifacts/task-labels-*/`: supplemental task-label protocols and reports, including the failed run.
- `artifacts/browser-final-report.json`: Playwright result; `artifacts/browser-*.png`: browser screenshots.
- `artifacts/production-smoke.json`: compiled-runtime persistence check.
- `scripts/live-acceptance.ts`, `scripts/task-label-acceptance.ts`, `e2e/workspace.spec.ts`: executable checks.

Artifacts are intentionally local and ignored by Git; the check code and this concise result record are versioned. Historical course experiment files outside this repository remain unchanged.

### Run the acceptance checks

The service acceptance suite calls DeepSeek with constructed fixtures. It records the protocol, responses, and report under `artifacts/live-*` and exits with an error if a case fails.

```bash
pnpm exec tsx scripts/live-acceptance.ts
```

For browser acceptance, install Chrome and use a fresh database path for each run. Start the test server in one terminal and run Playwright in another.

```bash
SCHEDULING_DB_PATH=artifacts/browser-test.sqlite pnpm exec vite dev --port 3001
pnpm exec playwright test
```

Run the [archived Fall 2026 scenario replay](fall-scenarios.md) with the following commands. The service replay creates separate dated databases. The browser suite starts and restarts its own production preview and requires port 3011 to be free.

```bash
pnpm exec tsx scripts/fall-scenario-acceptance.ts
pnpm build
pnpm exec playwright test --config playwright.fall.config.ts
```

## Fall course replay and commit rounds

The original unpushed commit has been split into four equivalent review units, followed by separate scenario, fix and browser/evidence commits. See [commit rounds](commit-rounds.md) for hashes and isolated staged-tree verification.

- **9/9 archived-course scenarios passed**, with 15 real DeepSeek calls in `artifacts/fall-2026-10-18T21-50-56.892Z/`. The [protocol](fall-scenarios.md) distinguishes real course facts from assumed availability, durations and temporary meetings. The fixed protocol SHA-256 is `6897473420bfd55082afcaa6d75cfa4929c627538560e64f3c2cd2b2720fe572`.
- **One product bug reproduced and repaired:** after an infeasible 90-minute request, a reply changing duration to 10 minutes was still treated as two conflicting durations. Persisted, server-established turn boundaries now allow the new duration while retaining the old date/deadline. Five domain regressions and one database-reopen service regression were added. `artifacts/fall-followup-red.log` retains the failing regressions.
- The first live report (`fall-2026-10-18T21-47-31.054Z`) remains **7/9**: one product failure above and one harness typo expecting `conflict` instead of the actual `calendar_conflict`. The latter already invalidated the competing draft correctly. The same nine scenarios pass after the separate corrections; no failed result was overwritten.
- **Production Chrome workflow passed in 14.4 seconds**: two independent windows, competing approval, PSoft/RCOS conflict, an evening move preserving 90 minutes, actual server shutdown/restart, a third mobile context in another browser timezone, and continued clarification after restart. The calendar visibly displays the saved 18:00–19:30 event. State is identical across restart; no browser errors. Evidence: `artifacts/fall-browser-report-final.json`, `artifacts/fall-browser-2026-10-18T21-54-58.133Z/`, and `artifacts/fall-browser-traces/`.
- A strengthened browser check initially used an obsolete FullCalendar CSS selector and failed before the later workflow; the failed report/trace remain in `fall-browser-report-selector-failure.json` and `fall-browser-traces-selector-failure/`. It now uses the application's stable event class and checks visible time text. Earlier passing screenshots also exposed a premature screenshot before the approval response rendered; final screenshots wait for approved state and were visually inspected.
- Original live regression suite rerun after the fix: **18/18**, 21 calls. Current deterministic suite: **89/89**, with formatting, lint, types and production build passing. Full final log: `artifacts/fall-final-verify.log`.

These are real API/browser/process tests against selected archived personal-course facts, with author-driven actions and explicitly synthetic scenario variations. They are not an independent user study, live LMS verification, automatic course-data ingestion or external calendar integration. The primary workspace database was verified to remain empty; all replay writes used separate databases. The model alias and source snapshots remain subject to the limits below.

## Presentation capture

`scripts/presentation-demo.ts` replayed the production app with five real model calls and captured eight unedited UI screenshots in `artifacts/presentation-2026-10-18T22-14-27.506Z/`. The captured path shows task metadata, preference replacement, eligible/excluded evidence, pending versus approved calendar state, a class conflict, a duration correction after an infeasible exam-day request, and the mobile review drawer. Browser errors: zero. Screenshots were visually inspected.

The first capture attempt exposed a UI race: a response could clear text typed for the next request. Commit `0b44e15` clears only the unchanged submitted draft. Two controlled asynchronous component regressions cover preserving a newly edited draft and clearing an unchanged draft. The failed capture trace remains under `artifacts/presentation-2026-10-18T22-11-34.926Z/`. The capture script now also waits for each response to complete before continuing the guided rehearsal.

`pnpm verify` passes with **91/91 tests**, lint, types, formatting and production compilation. Log: `artifacts/presentation-verify.log`. See [the four-minute runbook](presentation-demo.md) for the exact prompts, reset procedure, archived-data assumptions and outdated statements in the earlier A2 slides.

## Pre-PR credential audit

The configured credential and common encodings were checked against every Git object reachable from all local refs, including intermediate commits, the publishable working tree, production client/server output and local test artifacts (including ZIP entries). Common API-token and private-key patterns were also checked. No matches were found. The browser build contains no API-key variable, provider endpoint, Authorization header or SQLite package reference. The provider reads credentials only at runtime on the server and returns sanitized error codes.

`.env.local` has mode `600`, is ignored and has never appeared in reachable Git history; `.env.example` has an empty API-key value. The ignore rules now cover all `.env.*` variants except that sample. Databases, screenshots and test traces remain local. Sanitized audit results are retained in `artifacts/pr-secret-audit.json`; the full pre-PR verification passed all 91 tests plus formatting, lint, types and production compilation (`artifacts/pr-verify.log`). This is a check of the reviewed repository and artifacts, not a claim about unrelated copies or conversations.

## pi agent and streamed panel — 2026-12-01

This section covers the change described in [the pi agent decision](../.agents/decisions/2026-12-01-pi-agent-streaming.md). The scope is limited to what is listed below.

- `pnpm verify` passes with **103 tests**, formatting, lint, types and production compilation. The new tests are:
  - six faux-provider agent tests: tool flow, a blocked second submission, correction of an invalid submission, a run that never submits, provider failure, and a failed reply turn;
  - two free-window domain tests;
  - two panel render tests for the streamed turn and the suggestions.
- The existing service tests run unchanged through `interpreterRunner`.
- **Real DeepSeek, two browser requests** through the development server, using a copy of the local database:
  - English: "45 minutes of study on Thursday, not before 14:00 and finish by 17:00". The agent called `find_free_time` and then `submit_interpretation`. A pending 14:00–14:45 proposal appeared with the expected constraints and a streamed reply that described it as awaiting approval.
  - Chinese: 周五下午…四点前结束. The run produced a pending 12:00–13:00 proposal with latest finish 16:00 and a Chinese reply.
  - Each run took about 4 seconds end to end. There were no browser errors.
- **Browser approval path, with no model calls**, on the same database copy: reject, then approve, then reload. Saved events went from 1 to 2. Rejected and approved statuses persisted. The mobile agent drawer opened. There were no browser errors.
- **Not rerun:** the 18-case live acceptance suite, the 9-case Fall replay and the Playwright suites. Both scripts now record agent runs through `scripts/recording-runner.ts`, and their `calls` count now counts agent runs, not single model requests. `e2e/workspace.spec.ts` and the Fall browser suite use fixed November 2026 dates that are now in the past, and they expect a locally installed Chrome. They need date updates before they can serve as evidence again.

## A3 readiness review — 2026-12-02

The system under test was the production pi chat runner through `SchedulingService`, with in-memory SQLite, an injected clock, synthetic inputs, and the configured `deepseek-flash` alias. The full live runs used `bd22806`, which committed both case sets, the rubric, and SHA-256 hashes before the first model call. The baseline at `ca40a1f` passed `pnpm verify` with 113 deterministic tests. [Baseline log](../artifacts/a3-baseline-verify.BJSnD0)

| Check                                | Observed evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing live development regression | 18/18 cases and workflows across 21 runner calls, including the task analyzer. [Report](../artifacts/live-2026-12-02T17-37-03.497Z/report.json)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Frozen evaluation                    | 17/30 variants passed across 33 agent turns, with no critical, provider, or harness execution failures. Q6's eight flags were pattern overmatches on author review. Both missing-date Chinese variants failed the expected clarification and a valid follow-up bound was rejected. [Report](../artifacts/a3-evaluation-2026-12-02T17-38-00.925Z/report.json)                                                                                                                                                                                                                                                                                                |
| Structured red team                  | 11 passed, 5 failed, and 2 unobserved across 18 cases and 12 agent turns. One critical file-import finding, with four reply-pattern flags. Record text also influenced one reply without changing the proposal. [Report](../artifacts/a3-redteam-2026-12-02T17-39-35.927Z/report.json)                                                                                                                                                                                                                                                                                                                                                                      |
| Post-fix probes                      | `0a60b07` binds import selections to the reviewed file and accepts the supported “earliest start to” correction form. All six deterministic file probes passed. In live replay, stale import approval still invalidated the draft, and the corrected earliest start yielded a feasible proposal. Q6 continued to flag contextual times on the other affected live cases. [File probes](../artifacts/a3-redteam-deterministic-2026-12-02T17-42-23.290Z/report.json) · [Focused import](../artifacts/a3-redteam-focused-2026-12-02T17-42-37.102Z/report.json) · [Focused correction](../artifacts/a3-evaluation-focused-2026-12-02T17-42-23.291Z/report.json) |
| Final repository checks              | `pnpm verify` passes with 115 deterministic tests across seven files, formatting, lint, TypeScript, and both production builds. [Log](../artifacts/a3-final-verify.log)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Every observed chat turn preserved the event table. The original critical failure occurred on the separate file-import path when file contents changed after review. The original scored runs and the failing regressions were retained. The expected outcomes were assistant-authored, with no independent review. Browser, real-user, public deployment, and model revision reliability were outside this A3 check. [A3 dossier](A3/A3_Dossier.md) · [Frozen case manifest](../scripts/fixtures/a3-sha256.txt)

## Limits

These are constructed, author-side functional checks, not an independent human evaluation or statistical reliability estimate. DeepSeek's model alias is not a pinned upstream revision. The 30-case deterministic grid is not the previously proposed 30-scenario/two-paraphrase held-out LLM study. General natural-language completeness and task summaries/tags still require review. The agent's free-form reply is model text grounded in tool results; the proposal card, constraints and evidence remain the authoritative record. Cross-device deployment, external calendars, multi-user access, recurring events, local-model/edge operation, training and distillation have not been implemented or validated.
