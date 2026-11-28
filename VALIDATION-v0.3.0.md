# v0.3.0 Validation Notes

## Source baseline

The uploaded archive identifies itself as `0.2.0` in `package.json`, `package-lock.json`, `src/cli/constants.ts` and `plugin/MV_AI_Bridge.js`. This update is based on that uploaded source snapshot. It does not contain the separate local `0.2.1` iteration previously discussed.

## Implemented

- Bridge-side `progress` orchestration over the existing `observe` and `advance` actions.
- Structured `playthrough` campaigns stored in the existing atomic Notes file.
- Portable Agent Skill and focused reference files.
- `game_data` support for enemy and state database entries, plus richer skill mechanics and enemy/state trait descriptors.
- Version metadata, package inclusion, English/Chinese/Japanese changelogs and README updates.
- Regression tests for progress stops, unknown timeout handling, campaign persistence/isolation and database lookups.

## Validation performed in this environment

- `node --test test/plugin.test.js`: 38 passed.
- `node --test test/core-workflow.test.js`: 5 passed.
- `node --test test/version.test.js`: 3 passed.
- Strict TypeScript check of the modified `core.ts` and `mcp.ts` paths passed using temporary ambient declarations for unavailable external packages.
- JavaScript syntax checks passed for the edited test files.
- `git diff --check` passed.

## Validation not performed

The full dependency installation did not complete in this environment. Therefore:
- `npm run build` with the real installed SDK/Zod/WebSocket type packages was not run.
- The complete `npm test` suite, including the live MCP HTTP integration tests in `test/bridge.test.js`, was not run.
- No real RPG Maker MV game was connected for a gameplay smoke test.

The temporary type declarations and local `node_modules` stubs used for isolated checks are not part of the source update package.

## Required before release

Follow `RELEASE-CHECKLIST-v0.3.0.md`: run `npm ci`, `npm run build`, `npm test`, `npm pack --dry-run`, then test the new workflow in at least one real MV game. Do not publish a GitHub Release until those checks pass.
