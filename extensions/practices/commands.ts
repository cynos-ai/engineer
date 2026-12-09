import type { CapturedToolResult } from "../core/types";
import {
  absoluteComparablePath,
  escapeRegExp,
  normalizePath,
  stripChangeAnnotation,
  stripTrailingPathSep,
} from "./paths";

// Shell command segmentation, test/verification/browser command classification,
// exit-code masking detection, and verification output cleanliness checks.

// ─── Test / verification command recognition family ─────────────────────────────
// Three judgments, each with a defined consumer class (see unify-test-command-recognition-plan.md):
//   isTestOrVerificationCommand(c) — Class A canonical entry point: "find a test/verification command"
//                                    detectors (develop red/green, common final-verify, refactor,
//                                    review read-only guard). Composes the two halves below.
//   isTestExecutionCommand(c)      — Class C: "did a TEST run" detectors (test-only, MUST exclude
//                                    lint/build/tsc). test.ts, surface.ts, test-assets keep this.
//   isVerificationCommand(c)       — decomposition half (runners+checkers). Kept for structure;
//                                    no narrow-only call site remains after Problem 3.
// Pattern lists — NOT a clean superset/subset; each has exclusive members:
//   VERIFICATION_COMMAND_PATTERNS  = package-manager scripts + per-stack runners + type/lint checkers
//                                    (tsc/ruff/mypy/shellcheck/py_compile) + build + project verify-scripts.
//                                    (NO bare <lang> <testfile>.)
//   TEST_EXECUTION_COMMAND_PATTERNS = per-stack runners + bare <lang> <testfile>
//                                    (node/python/ruby/php/lua). (NO lint/type-check/build.)
//   The runner sets mostly overlap but are NOT identical. The unified function is A || B.
// ─── end family header ───────────────────────────────────────────────────────────

const VERIFICATION_SCRIPT_NAME = "(?:test(?::\\S+)?|e2e(?::\\S+)?|verify(?::\\S+)?|build(?::\\S+)?|lint(?::\\S+)?|smoke(?::\\S+)?|check(?::\\S+)?|validate(?::\\S+)?|spec(?::\\S+)?|ci(?::\\S+)?|unit(?::\\S+)?|integration(?::\\S+)?)";

const PACKAGE_MANAGER_FLAGS = "(?:\\s+(?:--prefix|--cwd|-C|--filter|--workspace)\\s+\\S+|\\s+--(?:prefix|cwd|filter|workspace)=\\S+)*";

const packageManagerVerificationPattern = new RegExp(`^(npm|pnpm|yarn|bun)${PACKAGE_MANAGER_FLAGS}\\s+(run\\s+)?${VERIFICATION_SCRIPT_NAME}(?=$|\\s|:)`);

const VERIFICATION_COMMAND_PATTERNS: ReadonlyArray<RegExp> = [
  // JS/TS package-manager scripts: npm/pnpm/yarn/bun run test|e2e|verify|build|lint|smoke|check|validate|...
  packageManagerVerificationPattern,
  // TS type checking
  /^(npx\s+(--yes\s+)?|pnpm\s+|yarn\s+|bunx\s+)?tsc\b/,
  // frontend e2e/unit runners
  /^(npx\s+(--yes\s+)?|pnpm\s+exec\s+|yarn\s+|bunx\s+)?playwright\s+test\b/,
  /^(npx\s+(--yes\s+)?|pnpm\s+(exec\s+)?|yarn\s+|bunx\s+)?(vitest|jest)\b/,
  // Python
  /^pytest\b/,
  /^python3?\s+(-m\s+)?(py_compile|compileall)\b/,
  /^python3?\s+-m\s+pytest\b/,
  /^(ruff|mypy|flake8|pylint)\b/,
  // Go: test/vet/build are all standard verifications
  /^go\s+(test|vet|build)\b/,
  // Rust：cargo test/check/build/clippy
  /^cargo\s+(test|check|build|clippy)\b/,
  // .NET
  /^dotnet\s+(build|test)\b/,
  // Java/JVM
  /^(mvn|gradle)\s+test\b/,
  // Shell static analysis
  /^shellcheck\b/,
  // Make standard targets (only recognize semantically clear test/check/verify/build)
  /^make\s+(test|check|verify|build)\b/,
  // Bun native
  /^bun\s+test\b/,
  // node syntax check (real compiler check, not ad-hoc eval)
  /^node\s+--check\b/,
  // Project-defined verification scripts: ./verify.sh / ./scripts/check.sh / bash ./test.sh / node scripts/verify.mjs
  // Anchored at the start of the segment with a real runner, so that `cat ./verify.sh` / `echo ./verify.sh` are not misjudged.
  /^(\.\/|bash\s+\.\/)(scripts\/)?(verify|check|test|smoke|validate)[\w.-]*\.sh\b/,
  /^node\s+(scripts\/)?(verify|check|test|smoke|validate)[\w.-]*\.[cm]?js\b/,
  /^python3?\s+(scripts\/)?(verify|check|test|smoke|validate)[\w.-]*\.py\b/,
];

const TEST_EXECUTION_COMMAND_PATTERNS: ReadonlyArray<RegExp> = [
  /^(npm|pnpm|yarn|bun)\s+(run\s+)?(test(?::\S+)?|e2e)\b/,
  /^(npx\s+(--yes\s+)?|pnpm\s+(exec\s+)?|yarn\s+|bunx\s+)?(vitest|jest)\b/,
  /^(npx\s+(--yes\s+)?|pnpm\s+exec\s+|yarn\s+|bunx\s+)?playwright\s+test\b/,
  /^(npx\s+(--yes\s+)?|pnpm\s+exec\s+|yarn\s+|bunx\s+)?cypress\b/,
  /^pytest\b/,
  /^python3?\s+-m\s+pytest\b/,
  /^go\s+test\b/,
  /^cargo\s+test\b/,
  /^dotnet\s+test\b/,
  /^mvn\s+test\b/,
  /^gradle\s+test\b/,
  /^make\s+test\b/,
  /^bun\s+test\b/,
  /^(\.\/|bash\s+\.\/)(scripts\/)?test[\w.-]*\.sh\b/,
  // Bare "<lang> <testfile>": a legitimate way to run standalone test files in tiny/no-runner
  // repos (e.g. python3 test_add.py, node tests/x.test.js). Guarded by test-file-path heuristics
  // (test_*, *_test.*, *.test.*) to avoid over-matching arbitrary scripts (node random.js).
  /^python3?\s+\S*(test_[\w.-]*\.py|test\w*\.py|[\w.-]*_test\.py)\b/,
  /^node\s+\S*([\w.-]*\.test\.[mc]?js|[\w.-]*\.spec\.[mc]?js|test[\w.-]*\.js)\b/,
  // Bare <lang> <testfile> for other script stacks (same guard shape: require a test-file path,
  // so ruby app.rb / php index.php / lua script.lua are NOT matched). Compiled languages
  // (go/rust/java/c#) have no bare-run convention and are intentionally omitted.
  /^ruby\s+\S*([\w./-]*_(test|spec)\.rb|test[\w.-]*\.rb)\b/,
  /^php\s+\S*([\w./-]*Test\.php)\b/,
  /^lua\s+\S*([\w./-]*_(test|spec)\.lua|test[\w.-]*\.lua)\b/,
];

// dead code — zero call sites repo-wide; kept for potential future family-based hints;
// do not consume without a separate revive-vs-delete decision (see unify plan What NOT to change).

// Used by checkpoint failure feedback: lists the command families currently recognized, so the agent can see the boundary
// and is not misled by narrow hints like "please run npm test" in non-JS projects into fabricating a package.json.
export const TEST_EXECUTION_COMMAND_FAMILIES = [
  "npm/pnpm/yarn/bun test, run test* scripts, or e2e scripts",
  "vitest / jest",
  "playwright test / cypress",
  "pytest / python -m pytest",
  "go test / cargo test / dotnet test",
  "mvn test / gradle test / make test / bun test",
  "./test*.sh or ./scripts/test*.sh (including bash ./...)",
] as const;

export const VERIFICATION_COMMAND_FAMILIES = [
  "npm/pnpm/yarn/bun run test|e2e|verify|build|lint|smoke|check|validate|spec|ci|unit|integration",
  "npx/pnpm/yarn/bunx tsc / vitest / jest",
  "npx/pnpm/yarn playwright test",
  "pytest / python -m pytest",
  "python -m py_compile | compileall",
  "ruff / mypy / flake8 / pylint",
  "go test | go vet | go build",
  "cargo test | check | build | clippy",
  "dotnet build | test",
  "mvn test / gradle test",
  "make test | check | verify | build",
  "bun test",
  "shellcheck",
  "./<verify|check|test|smoke|validate>.sh、node/python scripts/<verify|check|test|smoke|validate>.*",
] as const;

export function commandSegments(command: string, options: { splitPipe?: boolean } = {}): string[] {
  const separator = options.splitPipe ? /&&|\|\||[;|()\n]/ : /&&|\|\||[;()\n]/;
  return command.split(separator).map((segment) => segment.trim()).filter(Boolean);
}

function segmentIsHelpOrVersion(segment: string): boolean {
  return /(^|\s)(--help|-h|--version|-V)(\s|$)/.test(segment);
}

export function commandUsesUnsafeFailureSwallowingPipeline(command: string): boolean {
  if (/\bset\s+-o\s+pipefail\b/.test(command)) return false;
  return /\|\s*(tail|head|grep)\b/.test(command);
}

export function isBrowserBashCommand(command: string): boolean {
  // Direct Playwright CLI browser evidence via bash: recognize actions that capture page/browser state.
  // Management commands like help/version/install/list/open/goto/close do not count as successful evidence.
  // Project test runners (npx playwright test, npm run e2e) are intentionally NOT browser evidence.
  return commandSegments(command).some((segment) => {
    if (segmentIsHelpOrVersion(segment)) return false;
    if (!/^(npx\s+(--yes\s+)?@playwright\/cli|playwright-cli)\b/.test(segment)) return false;
    if (/\b(install|install-browser|install-deps|list|open|goto|close|close-all|kill-all|run-code)\b/.test(segment)) return false;
    return /\b(snapshot|screenshot|console|eval|requests?)\b/.test(segment);
  });
}

export function isBrowserAttemptBashCommand(command: string): boolean {
  // Failed open/goto can prove browser launch/connect is blocked, even though successful open/goto is not evidence.
  // Failed install-browser is also a browser-environment attempt. Help/version/list/close are management only.
  return commandSegments(command).some((segment) => {
    if (segmentIsHelpOrVersion(segment)) return false;
    if (!/^(npx\s+(--yes\s+)?@playwright\/cli|playwright-cli)\b/.test(segment)) return false;
    if (/\b(list|close|close-all|kill-all|run-code)\b/.test(segment)) return false;
    return /\b(open|goto|snapshot|screenshot|console|eval|requests?|install-browser)\b/.test(segment);
  });
}

export function isVerificationCommand(command: string): boolean {
  // Only match real executed command segments, to avoid text searches like `cat package.json | grep "tsc"` being misjudged as verification.
  // commandSegments splits by && / || / ; / () / newlines, so read-only segments starting with cat/echo/grep
  // do not match any of the `^...`-anchored patterns below.
  // Supported (excerpt): `npm run build`, `npm test -- file.test.ts`, `cd app && npx tsc --noEmit`,
  // `npx playwright test`、`npx vitest run`、`(cd src-tauri && cargo check)`、
  // `go vet ./...`、`go test ./...`、`ruff check .`、`mypy app`、`make verify`、
  // `./scripts/verify.sh`、`python3 -m py_compile`、`dotnet build`、`shellcheck *.sh`。
  return commandSegments(command).some((segment) => {
    if (segmentIsHelpOrVersion(segment)) return false;
    if (isBrowserBashCommand(segment)) return true;
    return VERIFICATION_COMMAND_PATTERNS.some((pattern) => pattern.test(segment));
  });
}

export function isTestExecutionCommand(command: string): boolean {
  return commandSegments(command).some((segment) => {
    if (segmentIsHelpOrVersion(segment)) return false;
    if (/\s--list(\s|$)/.test(segment)) return false;
    return TEST_EXECUTION_COMMAND_PATTERNS.some((pattern) => pattern.test(segment));
  });
}

// The canonical "is this a test/verification command?" entry point. Use this in any detector that
// wants to recognize ANY legitimate test/verification run (Class A callers — see
// unify-test-command-recognition-plan.md: develop red/green, common final-verify, refactor,
// review guard). Composes the two decomposition halves: runners+checkers (isVerificationCommand)
// OR bare <lang> <testfile> (isTestExecutionCommand).
// (Class C test-only callers — test.ts, surface.ts, test-assets — keep isTestExecutionCommand
// directly, because they must EXCLUDE lint/build/tsc. The suspected-diagnostic uses THIS unified
// function via Problem 3.)
export function isTestOrVerificationCommand(command: string): boolean {
  return isVerificationCommand(command) || isTestExecutionCommand(command);
}

// Generic shell classifier: is the first real (non-cd) segment a read-only or write-only
// operation (cat/grep/echo>/file/...)? Used by the suspected-command diagnostic to exclude
// shell ops that merely reference verification keywords in text (e.g. `cat package.json | grep test`).
export function isLikelyReadOnlyOrWriteOnlyShell(command: string): boolean {
  const first = commandSegments(command).find((segment) => !/^cd\b/.test(segment)) ?? "";
  if (/^(cat|grep|rg|sed|awk|head|tail|less|more|bat|ls|find)\b/.test(first)) return true;
  if (/^(echo|printf)\b/.test(first) && />/.test(command)) return true;
  return false;
}

// A command that ENDS in `echo "...$?"` swallows the real exit code (shell: the last command in
// a ;-chain determines exit). Only a TRAILING echo masks the exit; an echo earlier in the chain
// (e.g. `echo "start"; npm test`) leaves the real command's exit intact, so it is NOT matched.
// Used by the red detectors to see through this masking, rather than reject the command (which
// would force a costly re-run). See smoke-fix-plan-2026-06-30-followups.md Problem 2.
export function commandMasksExitCodeWithEcho(command: string): boolean {
  const trimmed = command.trim();
  return /(?:;|&&|\|\|)\s*echo\s+["'][^"']*\$\?[^"']*["']\s*$/.test(trimmed)
    || /^echo\s+["'][^"']*\$\?[^"']*["']\s*$/.test(trimmed);
}

// Recovers a real failure from a bash whose exit code was masked by a trailing echo. PRIMARY
// signal = test-framework / crash signature (robust; the echoed exit code format varies wildly
// and may be truncated out of outputSummary, so do NOT rely on it alone). SECONDARY = an echoed
// non-zero exit code (EXIT:1 / RED_EXIT:1 / exit code: 1). The Error: signal is anchored to
// start-of-line (^Error:\s/m) to stay symmetric with the Bug 2 fix in cleanVerificationResult
// (a bare /Error:\s/ false-positives on ValueError:/TypeError: in passing error-path tests).
// Shared by findFailedVerificationBash (develop) and findFailedBash (debug) so the red/green
// failure-signature logic is defined once.
export function bashLooksFailedDespiteSuccess(result: CapturedToolResult): boolean {
  if (!commandMasksExitCodeWithEcho(String(result.input.command ?? ""))) return false;
  const output = String(result.outputSummary ?? "");
  const primaryFailure = /\b(FAIL|FAILED|AssertionError)\b/i.test(output)
    || /Traceback \(most recent call last\)/m.test(output)
    || /^Error:\s/m.test(output);
  const echoedExit = /\b[A-Z_]*EXIT[:_\s]+[1-9]\d*|exit\s+code[:\s]+[1-9]\d*/i.test(output);
  return primaryFailure || echoedExit;
}

export function cleanVerificationResult(result: { outputSummary?: string; input?: Record<string, unknown> }): { ok: true } | { ok: false; reason: string } {
  const command = String(result.input?.command ?? "");
  if (commandUsesUnsafeFailureSwallowingPipeline(command)) {
    return { ok: false, reason: "the command uses a pipe that may swallow the failure exit code (tail/head/grep without set -o pipefail), so it cannot serve as a clean final verification" };
  }
  const output = String(result.outputSummary ?? "");
  // Anchor error signals to runner/stack-trace shapes. Do NOT substring-match a bare "Error:\s",
  // because code under test legitimately prints "*Error:" messages on passing error-path
  // assertions (e.g. "ValueError: ..." in a successful `python3 -c` that asserts a function raises).
  // A bare /Error:\s/ would false-positive on those and cause a gate-level downgrade: the selector
  // skips the full error-path run and lands on a weaker import-only check (observed in smoke).
  if (/^Error:\s/m.test(output) || /Traceback \(most recent call last\)/m.test(output) || /\n\s*at\s+[\w.<>/$]+\s+\(/m.test(output) || /TEST FAILED|FAIL:\s|Command failed|npm ERR!|Unhandled 'error'|EADDRINUSE|command not found|EXIT:\s*[1-9]\d*/i.test(output)) {
    return { ok: false, reason: "the output contains obvious failure/stack-trace signals, so it cannot serve as a clean final verification" };
  }
  return { ok: true };
}

export function validateRootRunnableCurrentCommand(command: string, testingSignals: string[]): { ok: true } | { ok: false; reason: string } {
  const trimmed = command.trim();
  if (!trimmed) return { ok: false, reason: "empty command" };
  if (/\|\|\s*true\b|;\s*true\b|\bset\s+\+e\b/.test(trimmed) || commandUsesUnsafeFailureSwallowingPipeline(trimmed)) return { ok: false, reason: `the command will swallow the failure exit code: '${trimmed}'` };
  if (/^(above|same|manual\b|manual:|review\s+only\b|review-only\b|n\/a|none)\b/i.test(trimmed) || /\babove\b|\bsame\b/i.test(trimmed)) {
    return { ok: false, reason: `the command is not a copy-runnable complete command: '${trimmed}'` };
  }
  const hasRootCargo = testingSignals.includes("Cargo.toml");
  const nestedCargo = testingSignals.find((signal) => /(^|\/)Cargo\.toml$/.test(signal) && signal !== "Cargo.toml");
  if (!hasRootCargo && nestedCargo && /(^|[;&|()])\s*cargo\s+(build|test|check|clippy)\b/.test(trimmed)) {
    const manifestDir = nestedCargo.replace(/\/Cargo\.toml$/, "");
    const usesManifestPath = trimmed.includes(`--manifest-path ${nestedCargo}`) || trimmed.includes(`--manifest-path=${nestedCargo}`);
    const changesDir = new RegExp(`(^|[;&|()])\\s*(cd|pushd)\\s+${escapeRegExp(manifestDir)}\\b`).test(trimmed);
    if (!usesManifestPath && !changesDir) {
      return { ok: false, reason: `detected ${nestedCargo} but there is no root Cargo.toml, so a bare command '${trimmed}' cannot be used; write 'cd ${manifestDir} && cargo ...' or 'cargo ... --manifest-path ${nestedCargo}'` };
    }
  }
  return { ok: true };
}

// Ad-hoc check recognition for the no-test bypass. Unlike isVerificationCommand, this only accepts commands that "really load/compile/check
// a file or package", to block unrelated no-ops like `node -e "1"` / `python -c "print(1)"` / `pip list`.
// Used together with verification.noTestSuite=true + a reason, only via the no-test bypass, not the normal verification path.
export function isAdHocCheckCommand(command: string): boolean {
  const segments = commandSegments(command);
  if (segments.some((segment) => segmentIsHelpOrVersion(segment))) return false;
  // Substance of node -e / python -c: directly extract the code inside the quotes from the whole command to test (do not go through commandSegments,
  // because splitting on () would break require(). The code must contain require/import, to block no-ops like `node -e "1"`,
  // and to block `echo "require" && node -e "1"` (the node -e code itself has no require).
  const nodeECode = command.match(/node\s+-e\s+(["'])([\s\S]*?)\1/)?.[2];
  if (nodeECode !== undefined && /\b(require\(|import\s|import\()/.test(nodeECode)) return true;
  // node --check / python -m py_compile / compileall: real syntax check, must take a file argument
  if (segments.some((segment) => /^node\s+--check\s+\S/.test(segment))) return true;
  if (segments.some((segment) => /^python3?\s+-m\s+(py_compile|compileall)\s+\S/.test(segment))) return true;
  const pyCCode = command.match(/python3?\s+-c\s+(["'])([\s\S]*?)\1/)?.[2];
  if (pyCCode !== undefined && /\bimport\s/.test(pyCCode)) return true;
  // pip show <pkg>: an existence check for a specific package (pip list does not count, no specific target)
  if (segments.some((segment) => /^(python3?\s+-m\s+)?pip\s+show\s+\S/.test(segment))) return true;
  // test -f/-s/-d <file>: file existence/non-empty check
  if (segments.some((segment) => /^(test|\[)\s+-[fsd]\s+\S/.test(segment))) return true;
  return false;
}

// commandMentionsPath only covers the in-project case, with path-boundary matching (`src/foo` does not hit `src/foobar`).
// It does not handle the `~` form — outside-project paths are already rejected by policy at the find* entry points.
export function commandMentionsPath(command: string, expectedPath: string, cwd?: string): boolean {
  const normalizedCommand = normalizePath(command);
  const expected = stripTrailingPathSep(stripChangeAnnotation(expectedPath));
  if (pathTokenInCommand(normalizedCommand, expected)) return true;
  if (!cwd) return false;
  const expectedAbs = normalizePath(stripTrailingPathSep(absoluteComparablePath(expected, cwd)));
  return pathTokenInCommand(normalizedCommand, expectedAbs);
}

function pathTokenInCommand(command: string, token: string): boolean {
  if (!token) return false;
  // The token before must be at a start or a "non-word and non-/" character (to avoid bar/src/foo being treated as a declared src/foo);
  // the token after must be at an end or a non-word character (/ counts as non-word, so src/foo/ still hits src/foo).
  const re = new RegExp(`(^|[^\\w/]|(?<=\\.)/)${escapeRegExp(token)}(?=[^\\w]|$)`, "i");
  return re.test(command);
}
