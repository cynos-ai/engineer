import { commandMentionsPath, commandSegments } from "./commands";
import {
  pathLooksLikeUiProductionArtifact,
  pathLooksLikeUnsafeUiDeliverableArtifact,
  stripChangeAnnotation,
} from "./paths";

// Git command detection, release side-effect classification, and shell filesystem mutation targets.

export type ReleaseOperation = "push" | "tag" | "npm-publish" | "deploy" | "github-release" | "ci-trigger";

export function isReleaseSideEffectCommand(command: string): boolean {
  // Precisely match real external side-effect commands. Do not match read-only text like `cat docs/deploy.md` / `grep deploy README.md`.
  return classifyReleaseSideEffectCommand(command).length > 0;
}

export function classifyReleaseSideEffectCommand(command: string): ReleaseOperation[] {
  const operations = new Set<ReleaseOperation>();
  for (const segment of commandSegments(command)) {
    if (/^git\s+push\b/.test(segment)) operations.add("push");
    if (/^git\s+tag\s+(?!(?:-l|--list)\b)\S+/.test(segment)) operations.add("tag");
    if (!/\s--dry-run\b/.test(segment) && (/^(npm|pnpm)\s+publish\b/.test(segment) || /^yarn\s+npm\s+publish\b/.test(segment) || /^cargo\s+publish\b/.test(segment))) operations.add("npm-publish");
    if (/^gh\s+release\s+create\b/.test(segment)) operations.add("github-release");
    if (/^gh\s+workflow\s+run\b/.test(segment) && /(^|\s)(release|deploy|publish)[\w.-]*\.ya?ml\b|(^|\s)(release|deploy|publish)\b/i.test(segment)) operations.add("ci-trigger");
    if (/^docker\s+push\b/.test(segment)
      || (/^vercel\b/.test(segment) && /(^|\s)(--prod|deploy\s+--prod)\b/.test(segment))
      || /^fly\s+deploy\b/.test(segment)
      || /^railway\s+up\b/.test(segment)
      || /^wrangler\s+deploy\b/.test(segment)
      || /^netlify\s+deploy\s+--prod\b/.test(segment)) {
      operations.add("deploy");
    }
  }
  return [...operations];
}

export function isGitCommitCommand(command: string): boolean {
  return commandSegments(command).some((segment) => /^git\s+commit\b/.test(segment));
}

export function isGitStatusCommand(command: string): boolean {
  return commandSegments(command).some((segment) => /^git\s+status\b/.test(segment));
}

export function commandDeletesOrMovesPath(command: string, expectedPath: string, cwd?: string): boolean {
  const expected = stripChangeAnnotation(expectedPath);
  if (!expected) return false;
  return commandSegments(command).some((segment) => {
    if (!/^(rm\s|git\s+rm\b|mv\s)/.test(segment)) return false;
    return commandMentionsPath(segment, expected, cwd);
  });
}

export function commandLooksLikeUiProductionMutation(command: string, cwd?: string): boolean {
  return commandSegments(command).some((segment) => uiProductionMutationTargets(segment, cwd).length > 0);
}

export function commandLooksLikeUnsafeUiDeliverableWrite(command: string, cwd?: string): boolean {
  return commandSegments(command).some((segment) => unsafeUiDeliverableWriteTargets(segment, cwd).length > 0);
}

function uiProductionMutationTargets(segment: string, cwd?: string): string[] {
  return shellMutationTargets(segment, { includeRemove: true }).filter((target) => pathLooksLikeUiProductionArtifact(target, cwd));
}

function unsafeUiDeliverableWriteTargets(segment: string, cwd?: string): string[] {
  return shellMutationTargets(segment, { includeRemove: false }).filter((target) => pathLooksLikeUnsafeUiDeliverableArtifact(target, cwd));
}

function shellMutationTargets(segment: string, options: { includeRemove: boolean }): string[] {
  const targets: string[] = [];
  for (const match of segment.matchAll(/(?:^|\s)(?:\d?>{1,2})\s*([^\s;&|]+)/g)) {
    targets.push(cleanShellPathToken(match[1]));
  }

  const tee = segment.match(/(?:^|\|\s*)tee\s+([^|;&]+)/);
  if (tee) targets.push(...shellishPathArgs(tee[1]).filter((token) => !token.startsWith("-")));

  const copyMove = segment.match(/^(?:mv|cp)\s+(.+)$/);
  if (copyMove) targets.push(...shellishPathArgs(copyMove[1]).filter((token) => !token.startsWith("-")));

  if (options.includeRemove) {
    const remove = segment.match(/^(?:rm|git\s+rm)\s+(.+)$/);
    if (remove) targets.push(...shellishPathArgs(remove[1]).filter((token) => !token.startsWith("-")));
  }

  return targets;
}

function shellishPathArgs(value: string): string[] {
  return value.split(/\s+/).map(cleanShellPathToken).filter(Boolean);
}

function cleanShellPathToken(value: string): string {
  return value.trim().replace(/^['"`]+|['"`;:,)]+$/g, "");
}
