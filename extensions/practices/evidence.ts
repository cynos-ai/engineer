import { existsSync } from "node:fs";
import { resolve } from "node:path";

import type { CapturedToolResult, WorkState } from "../core/types";
import {
  bashLooksFailedDespiteSuccess,
  cleanVerificationResult,
  commandMentionsPath,
  isAdHocCheckCommand,
  isBrowserAttemptBashCommand,
  isBrowserBashCommand,
  isLikelyReadOnlyOrWriteOnlyShell,
  isTestExecutionCommand,
  isTestOrVerificationCommand,
  isVerificationCommand,
} from "./commands";
import {
  commandDeletesOrMovesPath,
  commandLooksLikeUiProductionMutation,
  commandLooksLikeUnsafeUiDeliverableWrite,
} from "./git";
import {
  normalizePath,
  pathLooksLikeEvidenceOrScratchArtifact,
  pathLooksLikeTestAsset,
  pathLooksLikeUiProductionArtifact,
  pathLooksLikeUnsafeUiDeliverableArtifact,
  sameProjectPath,
  stripChangeAnnotation,
} from "./paths";

// JSON accessors, capturedToolResults evidence lookup, browser/subagent evidence helpers, and timing/order queries.

export function existingOnboardAuditDocs(cwd?: string): string[] {
  if (!cwd) return [];
  return [
    "PROJECT.md",
    "AGENT.md",
    "AGENTS.md",
    "README.md",
    "docs/testing.md",
    "docs/release.md",
    "docs/architecture.md",
    "docs/api.md",
    "docs/design.md",
  ].filter((file) => existsSync(resolve(cwd, file)));
}

export function findReadEvidenceForPath(work: WorkState, expectedPath: string): CapturedToolResult | undefined {
  const expected = normalizePath(expectedPath);
  // A directory target (ending in /) allows ls/find as read evidence; a file target does not (listing a file is not reading its content).
  const dirTarget = expectedPath.endsWith("/");
  const bashReadPattern = dirTarget
    ? /\b(cat|sed|head|tail|rg|grep|awk|less|more|bat|ls|find)\b/
    : /\b(cat|sed|head|tail|rg|grep|awk|less|more|bat)\b/;
  return (work.capturedToolResults ?? []).find((result) => {
    if (result.isError) return false;
    if (result.toolName === "read") {
      const actual = normalizePath(extractToolPath(result));
      if (work.cwd && actual) return sameProjectPath(actual, expectedPath, work.cwd);
      return actual === expected || actual.endsWith(`/${expected}`);
    }
    if (result.toolName === "bash") {
      const command = String(result.input.command ?? "");
      const mentionsPath = commandMentionsPath(command, expectedPath, work.cwd);
      const readsFile = bashReadPattern.test(command);
      return mentionsPath && readsFile;
    }
    return false;
  });
}

export function findCompleteReadEvidenceForPath(work: WorkState, expectedPath: string): CapturedToolResult | undefined {
  const expected = normalizePath(expectedPath);
  return (work.capturedToolResults ?? []).find((result) => {
    if (result.isError || result.toolName !== "read") return false;
    if (isPartialReadResult(result)) return false;
    const actual = normalizePath(extractToolPath(result));
    if (work.cwd && actual) return sameProjectPath(actual, expectedPath, work.cwd);
    return actual === expected || actual.endsWith(`/${expected}`);
  });
}

export function isPartialReadResult(result: CapturedToolResult): boolean {
  return result.toolName !== "read" || isPartialReadInput(result.input) || Boolean(result.fullOutputRef);
}

function isPartialReadInput(input: Record<string, unknown>): boolean {
  const offset = input.offset;
  const limit = input.limit;
  if (typeof offset === "number" && offset > 1) return true;
  if (typeof limit === "number" && limit > 0) return true;
  return false;
}

export function findAnyReadEvidence(work: WorkState): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find((result) => {
    if (result.isError) return false;
    if (result.toolName === "read") return true;
    if (result.toolName === "bash") {
      const command = String(result.input.command ?? "");
      return /\b(cat|sed|head|tail|rg|grep|awk|less|more|bat|git\s+(show|diff))\b/.test(command);
    }
    return false;
  });
}

// Debug red/reproduction: normal path accepts any genuinely failed bash (broader than develop's
// TDD red). See-through path accepts only test/verification-shaped echo-masked failures, to avoid
// treating an arbitrary successful command whose output contains "FAIL" as reproduction evidence.
export function isFailedBashResult(result: CapturedToolResult): boolean {
  if (result.toolName !== "bash") return false;
  if (result.isError) return true;
  return isTestOrVerificationCommand(String(result.input.command ?? "")) && bashLooksFailedDespiteSuccess(result);
}

export function findFailedBash(work: WorkState): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find(isFailedBashResult);
}

// Develop TDD red: must be a failed test/verification command, not any failed bash (git rebase
// conflict, npm install network error, a typo, etc.). Echo-masked failures are accepted by the same
// see-through rule as debug, but only after the command-shape guard.
export function isFailedVerificationBashResult(result: CapturedToolResult): boolean {
  if (result.toolName !== "bash" || !isTestOrVerificationCommand(String(result.input.command ?? ""))) return false;
  return result.isError || bashLooksFailedDespiteSuccess(result);
}

export function findFailedVerificationBash(work: WorkState): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find(isFailedVerificationBashResult);
}

// Green/final verification: require a successful, recognized test/verification command with clean
// output. This rejects echo-masked pseudo-greens: a failing `npm test; echo "exit:1"` has
// isError=false, but cleanVerificationResult catches the failure signals in output.
export function isSuccessfulCleanVerificationBashResult(result: CapturedToolResult): boolean {
  return result.toolName === "bash"
    && !result.isError
    && isTestOrVerificationCommand(String(result.input.command ?? ""))
    && cleanVerificationResult(result).ok;
}

export function findSuccessfulVerificationBash(work: WorkState): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find(isSuccessfulCleanVerificationBashResult);
}

export function findAnyTestExecution(work: WorkState): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find((result) => {
    if (result.toolName !== "bash") return false;
    return isTestExecutionCommand(String(result.input.command ?? ""));
  }) ?? findBrowserEvidence(work)[0];
}

export function findSuccessfulCleanTestExecution(work: WorkState): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find((result) => {
    if (result.toolName !== "bash" || result.isError) return false;
    const command = String(result.input.command ?? "");
    return isTestExecutionCommand(command) && cleanVerificationResult(result).ok;
  }) ?? findBrowserEvidence(work)[0];
}

// Shared no-runner-project recognition: a successful, clean, substantive check command that need
// NOT be a recognized test runner. Used by BOTH requireSuccessfulVerification's noTestSuite branch
// (common.ts) and test-assets-passed-if-written's noTestSuite accommodation (test-assets.ts), so the
// two checkpoints agree on what counts as verification in a project with no automated runner.
// Keeping this logic in one shared helper prevents the asymmetry that previously deadlocked F6
// (verification-command-passed accepted python3 -c, but test-assets demanded pytest).
export function findSuccessfulSubstantiveCheck(work: WorkState, afterIndex = -1): CapturedToolResult | undefined {
  return [...(work.capturedToolResults ?? [])].reverse().find((result) => {
    if (result.toolName !== "bash" || result.isError) return false;
    if (capturedIndex(work, result) <= afterIndex) return false;
    const command = String(result.input.command ?? "");
    return (isVerificationCommand(command) || isAdHocCheckCommand(command)) && cleanVerificationResult(result).ok;
  });
}

// Diagnostic helper: commands that LOOK like test/verification intent (command or output contains
// test/verify/check/PASS/FAIL) but were NOT recognized by the canonical function. Used by rejection
// messages to NAME the almost-recognized command ("saw X but didn't recognize it") — materially
// better than a generic "no verification found" hint. isSuccess filters success vs failure side
// (green detectors want success; red detectors want failure-ish signals).
export function findSuspectedUnrecognizedCommands(work: WorkState, options: { isSuccess: boolean }): CapturedToolResult[] {
  return (work.capturedToolResults ?? [])
    .filter((result) => result.toolName === "bash" && (options.isSuccess ? !result.isError : (result.isError || bashLooksFailedDespiteSuccess(result))))
    .filter((result) => {
      const command = String(result.input.command ?? "");
      const looksLikeVerify = /\b(test|verify|check|lint|build|vet|smoke|validate|spec|ci|unit|integration)\b|\bPASS(ed)?\b|\bFAIL\b/i.test(`${command} ${result.outputSummary ?? ""}`);
      return looksLikeVerify && !isLikelyReadOnlyOrWriteOnlyShell(command) && !isTestOrVerificationCommand(command);
    });
}

export function stringList(value: unknown): string[] {
  return arrayAt(value).map((item) => {
    if (typeof item === "string") return item.trim();
    const object = objectAt(item);
    return stringAt(object?.path ?? object?.file ?? object?.to ?? object?.command ?? object?.name);
  }).filter(Boolean);
}

export function findCaptured(work: WorkState, toolCallId: string): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find((result) => result.toolCallId === toolCallId);
}

export function isWriteLike(result: CapturedToolResult): boolean {
  return result.toolName === "write" || result.toolName === "edit";
}

export function findWriteEditsForPath(work: WorkState, expectedPath: string): CapturedToolResult[] {
  const expected = stripChangeAnnotation(expectedPath);
  return (work.capturedToolResults ?? []).filter((result) => {
    if (!isWriteLike(result) || result.isError) return false;
    const actualPath = extractToolPath(result);
    if (!actualPath) return expected === "PROJECT.md" && result.outputSummary.includes("PROJECT.md");
    if (work.cwd) return sameProjectPath(actualPath, expected, work.cwd);
    return normalizePath(actualPath).endsWith(normalizePath(expected));
  });
}

export function findWriteEditForPath(work: WorkState, expectedPath: string): CapturedToolResult | undefined {
  return findWriteEditsForPath(work, expectedPath)[0];
}

export function findDeleteMoveEvidenceForPath(work: WorkState, expectedPath: string): CapturedToolResult | undefined {
  const expected = stripChangeAnnotation(expectedPath);
  return (work.capturedToolResults ?? []).find((result) => {
    if (result.toolName !== "bash" || result.isError) return false;
    return commandDeletesOrMovesPath(String(result.input.command ?? ""), expected, work.cwd);
  });
}

export function extractToolPath(result: CapturedToolResult): string {
  const metadataPath = result.metadata?.path;
  if (typeof metadataPath === "string" && metadataPath.trim()) return metadataPath.trim();
  for (const key of ["path", "filePath", "filename", "target"]) {
    const value = result.input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function findUiLikeProductionWrites(work: WorkState): CapturedToolResult[] {
  return (work.capturedToolResults ?? []).filter((result) => {
    if (result.isError) return false;
    if (isWriteLike(result)) {
      const path = extractToolPath(result);
      return Boolean(path) && pathLooksLikeUiProductionArtifact(path, work.cwd);
    }
    if (result.toolName !== "bash") return false;
    return commandLooksLikeUiProductionMutation(String(result.input.command ?? ""), work.cwd);
  });
}

export function findUnsafeUiDeliverableWrites(work: WorkState): CapturedToolResult[] {
  return (work.capturedToolResults ?? []).filter((result) => {
    if (result.isError) return false;
    if (isWriteLike(result)) {
      const path = extractToolPath(result);
      return Boolean(path) && pathLooksLikeUnsafeUiDeliverableArtifact(path, work.cwd);
    }
    if (result.toolName !== "bash") return false;
    return commandLooksLikeUnsafeUiDeliverableWrite(String(result.input.command ?? ""), work.cwd);
  });
}

// Whether a single result constitutes direct browser evidence.
// Two routes:
//   1. @cynos-ai/tools cynos_browser_inspect with action snapshot/screenshot/console/requests/eval (preferred)
//   2. legacy Playwright CLI bash evidence (fallback, still supported)
// cynos_browser_navigate / cynos_browser_interact / cynos_browser_close are intentionally
// NOT evidence on their own — they are setup steps. Shared by findBrowserEvidence and tools.ts.
const BROWSER_EVIDENCE_ACTIONS = new Set(["snapshot", "screenshot", "console", "requests", "request", "eval"]);

function cynosBrowserInspectAction(input: unknown): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const action = (input as { action?: unknown }).action;
  return typeof action === "string" ? action : undefined;
}

export function isBrowserEvidenceResult(result: CapturedToolResult): boolean {
  if (result.isError) return false;
  // Route 1: @cynos-ai/tools cynos_browser_inspect with an evidence-grade action.
  if (result.toolName === "cynos_browser_inspect") {
    const action = cynosBrowserInspectAction(result.input);
    return !!action && BROWSER_EVIDENCE_ACTIONS.has(action);
  }
  // Route 2: legacy Playwright CLI bash evidence.
  if (result.toolName !== "bash") return false;
  return isBrowserBashCommand(String(result.input.command ?? ""));
}

export function isFailedBrowserAttemptResult(result: CapturedToolResult): boolean {
  if (!result.isError) return false;
  // Route 1: a failed cynos_browser_navigate or cynos_browser_inspect proves the browser environment is blocked.
  if (result.toolName === "cynos_browser_navigate" || result.toolName === "cynos_browser_inspect") {
    return true;
  }
  // Route 2: legacy failed Playwright CLI open/goto/evidence/install-browser attempts.
  if (result.toolName !== "bash") return false;
  return isBrowserAttemptBashCommand(String(result.input.command ?? ""));
}

export function findBrowserEvidence(work: WorkState): CapturedToolResult[] {
  return (work.capturedToolResults ?? []).filter((result) => isBrowserEvidenceResult(result));
}

export function findFailedBrowserAttempts(work: WorkState): CapturedToolResult[] {
  return (work.capturedToolResults ?? []).filter((result) => isFailedBrowserAttemptResult(result));
}

export function browserBlockedFallback(work: WorkState): string {
  const surfaceVerification = objectAt(work.completionEvidence?.surfaceVerification);
  if (!surfaceVerification) return "";
  const reason = stringAt(surfaceVerification.blockedReason);
  const alternative = stringAt(surfaceVerification.alternativeVerification);
  const degraded = stringAt(surfaceVerification.degradedEvidence);
  const attempts = stringList(surfaceVerification.attemptedApproaches);
  if (!reason || !alternative || !degraded || attempts.length < 2) return "";
  if (findFailedBrowserAttempts(work).length < 2) return "";
  return reason;
}

export function capturedResultIndex(work: WorkState, result: CapturedToolResult): number {
  return (work.capturedToolResults ?? []).indexOf(result);
}

export function hasBrowserEvidenceBefore(work: WorkState, boundaryIndex: number): boolean {
  return findBrowserEvidence(work).some((result) => capturedResultIndex(work, result) >= 0 && capturedResultIndex(work, result) < boundaryIndex);
}

export function hasBrowserEvidenceAfter(work: WorkState, boundaryIndex: number): boolean {
  return findBrowserEvidence(work).some((result) => capturedResultIndex(work, result) > boundaryIndex);
}

// Debug models a single bug per work. Multi-bug lists must be split into separate debug works.
export function debugBlock(work: WorkState): Record<string, any> | undefined {
  return objectAt(work.completionEvidence?.debugging);
}

export function objectAt(value: unknown): Record<string, any> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : undefined;
}

export function arrayAt(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

export function stringAt(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// Original-prompt authorization recognition. Shared by the ui confirmation gate (ui.ts) and
// the commit not-committed gate (change.ts). Detects phrases where the user pre-stated
// authorization/delegation in the original task prompt, so the agent need not ask again.
// Covers both general delegation (you decide / 自主设计) and commit-specific authorization
// (don't commit / review-only / show me the diff) — the latter is the commit-gate escape path
// for the common "帮我改一下别提交" class of requests.
export function mentionsOriginalPromptAuthorization(summary: string): boolean {
  return /original\s*prompt|原始\s*prompt|explicitly\s+(delegated|authorized|approved)|用户.*(授权|确认|委托|不用.*问|无需.*确认|你决定|自主设计)|(do\s+not|don'?t|不用|别|无需)\s*(commit|提交|git\s+commit)|(review[-\s]?only|只\s*看|仅\s*看|不\s*动\s*git|show\s+(me\s+)?the\s+diff|给我看\s*diff)/i.test(summary);
}

// Subagent identity is determined ONLY by the agent field (input.agent for single mode,
// tasks[].agent for parallel mode), never by scanning outputSummary text.
// Runtime invariant: runSingleAgent uses agents.find(c => c.name === agentName) exact match,
// unknown agent -> exitCode:1 + isError. So a successful subagent call's input.agent is
// guaranteed to be exactly one of the 5 fixed names. No outputSummary fallback is needed or
// wanted (scanning it caused false positives, e.g. an explorer mentioning 'review' counted as
// reviewer). Use the deterministic agent field rather than scanning result text.
export function isSubagentResult(result: CapturedToolResult, expectedAgent: "reviewer" | "challenger"): boolean {
  if (result.toolName !== "cynos_subagent" || result.isError) return false;
  const agent = stringAt(result.input.agent);
  if (agent.toLowerCase() === expectedAgent) return true;
  const tasks = Array.isArray(result.input.tasks) ? result.input.tasks : [];
  if (tasks.some((task) => stringAt(objectAt(task)?.agent).toLowerCase() === expectedAgent)) return true;
  return false;
}

export function failedSubagentResults(work: WorkState, expectedAgent: "reviewer" | "challenger"): CapturedToolResult[] {
  return (work.capturedToolResults ?? []).filter((result) => {
    if (result.toolName !== "cynos_subagent" || !result.isError) return false;
    const agent = stringAt(result.input.agent);
    if (agent.toLowerCase() === expectedAgent) return true;
    const tasks = Array.isArray(result.input.tasks) ? result.input.tasks : [];
    if (tasks.some((task) => stringAt(objectAt(task)?.agent).toLowerCase() === expectedAgent)) return true;
    return false;
  });
}

// ─── Timing/order helpers (capturedToolResults index by toolCallId) ──────────────
// Support "sequence gates": proving a subagent (e.g. challenger) ran BEFORE the first production
// write, not after. capturedToolResults is append-ordered and each entry carries a toolCallId, so
// index-by-toolCallId is robust to object-reference differences (works across filter boundaries).
export function capturedIndex(work: WorkState, result: CapturedToolResult): number {
  const id = result?.toolCallId;
  if (!id) return -1;
  return (work.capturedToolResults ?? []).findIndex((item) => item.toolCallId === id);
}

export function minIndex(work: WorkState, results: CapturedToolResult[]): number {
  return Math.min(...results.map((item) => capturedIndex(work, item)).filter((index) => index >= 0));
}

export function maxIndex(work: WorkState, results: CapturedToolResult[]): number {
  return Math.max(...results.map((item) => capturedIndex(work, item)).filter((index) => index >= 0));
}

export function subagentForEvidence(work: WorkState, expectedAgent: "reviewer" | "challenger", predicate: (item: CapturedToolResult) => boolean = () => true): CapturedToolResult | undefined {
  return (work.capturedToolResults ?? []).find((item) => isSubagentResult(item, expectedAgent) && predicate(item));
}

// Index of the first PRODUCTION write (code/config/docs), excluding evidence/scratch artifacts
// (.cynos, screenshots, browser-evidence, cache, tmp). Used by sequence gates to answer "did the
// challenger run before implementation started?". Returns +Infinity when there is no production
// write (pure-investigation work) — gates treat that as "implementation never started".
// options.excludeTests: also exclude test files. Used by the TDD-red sequence gate, where the
// first write must be the first IMPLEMENTATION write (TDD legitimately writes the test file,
// runs red, then implements — so the test-file write must not count as "implementation started").
export function firstProductionWriteIndex(work: WorkState, options: { excludeTests?: boolean } = {}): number {
  const writes = productionWrites(work, options);
  return writes.length > 0 ? minIndex(work, writes) : Number.POSITIVE_INFINITY;
}

/** Return the index of the last successful production write, or -1 when none exists. */
export function lastProductionWriteIndex(work: WorkState, options: { excludeTests?: boolean } = {}): number {
  const writes = productionWrites(work, options);
  return writes.length > 0 ? maxIndex(work, writes) : -1;
}

function productionWrites(work: WorkState, options: { excludeTests?: boolean }): CapturedToolResult[] {
  return (work.capturedToolResults ?? []).filter((result) => {
    if (result.isError || !isWriteLike(result)) return false;
    const path = extractToolPath(result);
    if (!path || pathLooksLikeEvidenceOrScratchArtifact(path, work.cwd)) return false;
    if (options.excludeTests && pathLooksLikeTestAsset(path)) return false;
    return true;
  });
}
