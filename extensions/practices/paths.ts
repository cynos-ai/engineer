import { isAbsolute, relative, resolve } from "node:path";

import type { PracticeId } from "../core/types";

// Path normalization, project-boundary checks, and practice-ownership classification.

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\//, "");
}

export function stripTrailingPathSep(value: string): string {
  return value.replace(/\/+$/, "") || value;
}

export function stripChangeAnnotation(value: string): string {
  // Tolerate annotations agents add after delete/move declarations, e.g. `path (删除)` / `path (bash rm -rf 删除)`.
  // No longer used as a gate; it just lets annotated paths still match real write/edit/rm/mv evidence.
  // Note: you cannot wrap CJK keywords with \b (\b only recognizes ASCII word characters), so \b is only used on rm.
  return normalizePath(value).replace(/\s*\([^)]*(?:删除|已删除|deleted|removed|delete|remove|\brm\b)[^)]*\)\s*$/i, "").trim();
}

// Strictly normalize against cwd, without expanding `~`: paths outside the project (~/.pi, ~/.config, etc.) should not be matched by the generic path gate.
// By design, outside-project = user environment, free to read/write, not going through a practice (see no-work-gate). Persisting Cynos
// preferences (such as onboardMode) always goes through the /cynos-config config layer; a practice never writes outside-project config files directly.
export function absoluteComparablePath(path: string, cwd: string): string {
  const normalized = normalizePath(stripChangeAnnotation(path));
  return isAbsolute(normalized) ? resolve(normalized) : resolve(cwd, normalized);
}

export function isRootFile(value: string, fileName: string, cwd?: string): boolean {
  // Determine whether path points to fileName under the project root.
  // With cwd, strictly compare against the real project root to avoid misjudging /other/project/docs/PROJECT.md as a root file.
  if (cwd) return sameProjectPath(value, fileName, cwd);
  const normalized = normalizePath(value);
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (base !== fileName) return false;
  // Legacy/test compat without cwd: a bare filename or ./file counts as root; subdirectory relative paths are rejected.
  if (!normalized.includes("/")) return true;
  if (normalized.startsWith("./")) return !normalized.slice(2).includes("/");
  return normalized.startsWith("/");
}

export function sameProjectPath(actualPath: string, expectedPath: string, cwd: string): boolean {
  const actual = absoluteComparablePath(actualPath, cwd);
  const expected = absoluteComparablePath(expectedPath, cwd);
  return actual === expected;
}

// Determine whether a path falls outside the project (cwd). Used to bounce back in failure messages: outside-project config changes should not be routed through a practice.
// A path starting with `~` is the user's home directory and counts as outside the project (not expanded; only classified).
export function isOutsideProjectPath(path: string, cwd?: string): boolean {
  if (!cwd) return false;
  if (path === "~" || path.startsWith("~/") || path.startsWith("~\\")) return true;
  const target = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  const rel = relative(resolve(cwd), target);
  return rel === "" ? false : (rel.startsWith("..") || isAbsolute(rel));
}

export function toProjectRelativePath(value: string, cwd?: string): string {
  const normalized = normalizePath(stripChangeAnnotation(value)).replace(/^\.\//, "");
  if (!cwd || !normalized || !isAbsolute(normalized)) return normalized;
  const relativePath = relative(resolve(cwd), resolve(normalized));
  if (relativePath === "") return ".";
  if (relativePath.startsWith("..") || isAbsolute(relativePath)) return normalized;
  return normalizePath(relativePath);
}

export function pathLooksLikeProjectMemory(value: string): boolean {
  return /(^|\/)PROJECT(\.changes)?\.md$/.test(normalizePath(value));
}

export function pathLooksLikeUiArtifact(value: string): boolean {
  const normalized = normalizePath(value);
  return /\.(tsx?|jsx?|css|scss|html|vue|svelte)$/.test(normalized)
    || normalized.startsWith("src/")
    || normalized.startsWith("app/")
    || normalized.startsWith("components/")
    || normalized.startsWith("pages/")
    || normalized.startsWith("assets/")
    || normalized.includes("prototype")
    || normalized.includes("design");
}

export function pathLooksLikeStrongUiArtifact(value: string): boolean {
  const normalized = normalizePath(value);
  return /\.(tsx|jsx|css|scss|html|vue|svelte)$/.test(normalized)
    || normalized.startsWith("app/")
    || normalized.startsWith("pages/")
    || normalized.startsWith("components/")
    || /(^|\/)(ui|design|prototype)(\/|$)/i.test(normalized);
}

export function pathLooksLikeUiProductionArtifact(value: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(value, cwd);
  if (!normalized || isOutsideProjectPath(normalized, cwd)) return false;
  if (pathLooksLikeEvidenceOrScratchArtifact(normalized, cwd)) return false;
  if (pathLooksLikeTestAsset(normalized)) return false;
  return pathLooksLikeStrictUiArtifact(normalized);
}

export function pathLooksLikeEvidenceOrScratchArtifact(value: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(value, cwd).replace(/^\.\//, "");
  if (!normalized) return false;
  if (/^\.cynos(\/|$)/.test(normalized)) return true;
  if (/^\.playwright-cli(\/|$)/.test(normalized)) return true;
  if (/^node_modules(\/|$)/.test(normalized)) return true;
  if (/(^|\/)(\.cache|cache|tmp|temp|scratch)(\/|$)/i.test(normalized)) return true;
  if (/(^|\/)browser-evidence(\/|$)/i.test(normalized)) return true;
  if (/\.(png|jpe?g|gif|webp|avif|svg|pdf)$/i.test(normalized) && /(^|\/)(screenshots?|browser-evidence|evidence)(\/|$)/i.test(normalized)) return true;
  return false;
}

function pathLooksLikeStrictUiArtifact(value: string): boolean {
  const normalized = normalizePath(value).replace(/^\.\//, "");
  return /\.(tsx|jsx|css|scss|html|vue|svelte)$/.test(normalized)
    || /^(src|app|components|pages)\//.test(normalized)
    || /^(prototype|design)\//i.test(normalized);
}

export function pathLooksLikeUnsafeUiDeliverableArtifact(value: string, cwd?: string): boolean {
  const normalized = normalizePath(stripChangeAnnotation(value));
  if (!normalized) return false;
  if (!pathLooksLikeStrictUiArtifact(normalized)) return false;
  return isOutsideProjectPath(normalized, cwd) || pathLooksLikeEvidenceOrScratchArtifact(normalized, cwd);
}

export function pathLooksLikeTestAsset(value: string): boolean {
  const normalized = normalizePath(value).replace(/^\.\//, "");
  if (!normalized) return false;
  if (/^(tests?|__tests__|spec)\//i.test(normalized)) return true;
  if (/^packages\/[^/]+\/(tests?|__tests__|spec)\//i.test(normalized)) return true;
  if (/\.(test|spec|e2e)\.[cm]?[jt]sx?$/i.test(normalized)) return true;
  if (/_(test|spec)\.py$/i.test(normalized) || /(^|\/)test_[^/]+\.py$/i.test(normalized)) return true;
  if (/(_test\.go|Test\.java|Test\.kt|Spec\.scala)$/i.test(normalized)) return true;
  if (normalized.startsWith("e2e/")) return true;
  if (/(^|\/)(playwright|cypress)\.(config|e2e)\./i.test(normalized)) return true;
  return false;
}

export function pathLooksLikePackageOrBehavioralConfig(path: string): boolean {
  return /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.toml|Cargo\.lock|go\.mod|go\.sum|requirements\.txt|pyproject\.toml|poetry\.lock|tsconfig[^/]*\.json|jsconfig[^/]*\.json|vite\.config\.[cm]?[jt]s|vitest\.config\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|playwright\.config\.[cm]?[jt]s|cypress\.config\.[cm]?[jt]s|eslint\.config\.[cm]?[jt]s|prettier\.config\.[cm]?js|\.prettierrc[^/]*|\.eslintrc[^/]*|Dockerfile|docker-compose\.ya?ml|Makefile)$/i.test(path);
}

export function pathLooksLikeReleaseOwned(value: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(value, cwd).replace(/^\.\//, "");
  if (!normalized) return false;
  if (normalized === "docs/release.md") return true;
  if (normalized === "docs/release") return true;
  if (/^docs\/release\//.test(normalized)) return true;
  if (/^\.github\/workflows\/(release|publish)[\w.-]*\.ya?ml$/i.test(normalized)) return true;
  if (/^\.github\/workflows\/deploy[\w.-]*\.ya?ml$/i.test(normalized)) return true;
  if (/^scripts\/release\.[\w.-]+$/i.test(normalized)) return true;
  if (/^scripts\/.*(release|changelog|version|publish|deploy|pack)[\w.-]*\.(mjs|cjs|js|ts|sh|py)$/i.test(normalized)) return true;
  if (/^(docs\/)?(deploy|rollback)[\w.-]*\.md$/i.test(normalized)) return true;
  return false;
}

export function pathLooksLikeSourceOrTest(path: string): boolean {
  if (/^(src|lib|server|client|app|pages|components|tests?|__tests__|spec|packages\/[^/]+\/(src|test|tests))\//.test(path)) return true;
  if (/(^|\/)[^/]+\.(test|spec)\.[cm]?[jt]sx?$/.test(path)) return true;
  return /\.(tsx?|jsx?|mjs|cjs|py|pyx|go|rs|java|kt|rb|php|cs|fs|fsx|cpp|cc|cxx|c|hpp|hxx|h|hh|swift|scala|vue|svelte|dart|lua|pl|pm|r|jl|ex|exs|erl|hs|ml|mli|clj|cljs|cljc|lisp|el|elm|nim|v|d|zig)$/i.test(path);
}

export function pathLooksLikeRuntimeConfig(value: string): boolean {
  const normalized = normalizePath(value).replace(/^\.\//, "");
  if (!normalized) return false;
  if (/^\.env(?:\..+)?$/i.test(normalized) && !/^\.env\.example$/i.test(normalized)) return true;
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/i.test(normalized)) return true;
  if (pathLooksLikePackageOrBehavioralConfig(normalized)) return true;
  if (/(^|\/)(Dockerfile|docker-compose[^/]*\.ya?ml|compose\.ya?ml)$/i.test(normalized)) return true;
  if (/(^|\/)(nginx\.conf|nginx\/|conf\.d\/.*\.conf$)/i.test(normalized)) return true;
  if (/(^|\/)(k8s|kubernetes|helm|terraform)\//i.test(normalized)) return true;
  if (/\.(tf|tfvars|hcl)$/i.test(normalized)) return true;
  return false;
}

export function pathLooksLikeDocumentationAsset(value: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(value, cwd);
  if (!normalized) return false;
  if (/^README(?:\.[^/]*)?$/i.test(normalized)) return true;
  if (/^AGENTS?\.md$/i.test(normalized)) return true;
  if (normalized === ".env.example") return true;
  return /\.(md|mdx|txt|rst|adoc)$/i.test(normalized);
}

export function pathLooksLikeDefaultMetadata(path: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(path, cwd);
  if (!normalized || isOutsideProjectPath(path, cwd)) return false;
  if (/^LICENSE(?:\.[^/]*)?$/i.test(normalized)) return true;
  return normalized === ".gitignore" || normalized === ".editorconfig";
}

export type DefaultBoundaryDecision =
  | { allowed: true; kind: "default-hint" | "unknown-fallback"; reason: string }
  | { allowed: false; targetPractice: PracticeId | "none"; reason: string };

export function classifyDefaultBoundary(path: string, cwd?: string): DefaultBoundaryDecision {
  const normalized = toProjectRelativePath(path, cwd).replace(/^\.\//, "");
  if (!normalized) return { allowed: false, targetPractice: "none", reason: "empty path" };
  if (isOutsideProjectPath(path, cwd)) return { allowed: false, targetPractice: "none", reason: "project-external path; no project practice should own this mutation" };

  if (pathLooksLikeReleaseOwned(normalized)) {
    return { allowed: false, targetPractice: "release", reason: "release-system file; use release maintain mode" };
  }
  if (pathLooksLikeProjectMemory(normalized)) {
    return { allowed: false, targetPractice: "onboard", reason: "project memory belongs to onboard" };
  }
  if (pathLooksLikeTestAsset(normalized)) {
    return { allowed: false, targetPractice: "test", reason: "test asset belongs to test when testing is the deliverable, or develop when part of implementation" };
  }
  if (pathLooksLikeRuntimeConfig(normalized) || pathLooksLikePackageOrBehavioralConfig(normalized) || pathLooksLikeDefaultDeniedRepoConfig(normalized)) {
    return { allowed: false, targetPractice: "develop", reason: "runtime/package/build/test/CI config belongs to develop unless release-owned" };
  }
  if (pathLooksLikeSourceOrTest(normalized)) {
    return { allowed: false, targetPractice: "develop", reason: "source/runtime code belongs to develop, debug, or refactor depending on intent" };
  }
  if (pathAllowedForDocs(normalized, cwd)) {
    return { allowed: false, targetPractice: "docs", reason: "documentation/report file belongs to docs" };
  }
  if (pathLooksLikeDefaultMetadata(normalized, cwd)) {
    return { allowed: true, kind: "default-hint", reason: "repo metadata strongly suggests default" };
  }
  return { allowed: true, kind: "unknown-fallback", reason: "unknown/gray project maintenance path not clearly owned by another practice" };
}

function pathLooksLikeDefaultDeniedRepoConfig(path: string): boolean {
  return /(^|\/)(\.npmignore|\.nvmrc|\.node-version|\.tool-versions|\.python-version)$/i.test(path);
}

export function pathAllowedForDocs(path: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(path, cwd);
  if (!normalized) return false;
  if (/^LICENSE(?:\.[^/]*)?$/i.test(normalized)) return false;
  if (normalized === ".gitignore" || normalized === ".editorconfig") return false;
  if (pathLooksLikeReleaseOwned(normalized)) return false;
  if (/^\.npmignore$/i.test(normalized) || /^\.nvmrc$/i.test(normalized) || /^\.prettierrc[^/]*$/i.test(normalized)) return false;
  if (pathLooksLikeRuntimeConfig(normalized)) return false;
  if (pathLooksLikeTestAsset(normalized)) return false;
  if (pathLooksLikeSourceOrTest(normalized)) return false;
  if (pathLooksLikeStrongUiArtifact(normalized)) return false;
  return pathLooksLikeDocumentationAsset(normalized);
}

export function pathAllowedForTest(path: string, cwd?: string): boolean {
  const normalized = toProjectRelativePath(path, cwd);
  if (!normalized) return false;
  if (normalized === ".cynos" || normalized.startsWith(".cynos/")) return true;
  if (pathLooksLikeRuntimeConfig(normalized) || pathLooksLikePackageOrBehavioralConfig(normalized)) return false;
  return pathLooksLikeTestAsset(normalized);
}
