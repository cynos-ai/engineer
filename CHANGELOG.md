# Changelog

All notable public changes to Cynos Engineer are documented here.

## v0.30.0 - 2026-12-09

Range: v0.29.0..HEAD / 范围：v0.29.0..HEAD

### Documentation / 文档

- add checkpoint loop diagram, grouped practices table, before/after example, and deduplicate CHANGELOG (1c79889, Jay Shen)

### Engineering / 工程

- stabilize compatibility matrix installs (7b2de37, JayShen)
- bump bundled @cynos-ai/tools to 0.7.0, update Pi/dev baselines, and upgrade Actions to v7 (db4301c, Jay Shen)
- split helpers.ts into paths, commands, git, and evidence modules (fb00ea0, Jay Shen)

## v0.29.0 - 2026-08-17

Range: v0.28.5..HEAD / 范围：v0.28.5..HEAD

### Tests / 测试

- add compatibility matrix and evidence fixtures (8b25bd3, JayShen)

## v0.28.5 - 2026-08-17

Range: v0.28.4..HEAD / 范围：v0.28.4..HEAD

### Fixed / 修复

- bundle tools 0.2.3 (d1fed2e, JayShen)

### Documentation / 文档

- document protected release ordering (8a9b773, JayShen)

## v0.28.4 - 2026-08-17

Range: v0.28.3..HEAD / 范围：v0.28.3..HEAD

### Engineering / 工程

- harden runtime and release verification (11fb0d7, JayShen)

## 0.28.3

- Refresh the bundled `ui-design` methodology and reference library from upstream v1.3.0 while preserving the Cynos evidence contract.
- Remove references to demos that are not bundled in the npm package.
- Correct the Engineer configuration path and clarify `PROJECT.md` limits in both README languages.
- Use bilingual release-note categories and remove internal planning references from public comments.

## 0.28.2

- Document Node.js and pi prerequisites.
- Link public documentation, contribution, and security resources from the README.
- Align the exact bundled Tools dependency with `@cynos-ai/tools@0.2.2`.

## 0.28.1

- Point npm homepage metadata to the public GitHub README.
- Align the exact bundled Tools dependency with `@cynos-ai/tools@0.2.1`.

## 0.28.0

- Publish the source repository under the MIT License.
- Keep the npm runtime bundle readable and reproducible.
- Move maintainer-only design history and test assets out of the public repository.
- Pin development dependencies and document the public build, test, and release workflow.
