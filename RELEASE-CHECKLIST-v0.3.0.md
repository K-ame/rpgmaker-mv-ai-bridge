# v0.3.0 Release Checklist

This package is a source update for review and GitHub push. It has not been pushed or published.

## Before pushing

Run from a clean checkout of the updated source:

```bash
npm ci
npm run build
npm test
npm pack --dry-run
git diff --check
```

Confirm:
- `package.json`, `package-lock.json`, `src/cli/constants.ts`, and `plugin/MV_AI_Bridge.js` all report `0.3.0`.
- `PROTOCOL_VERSION` remains `1`.
- The package dry run includes `dist/`, `plugin/`, README files, LICENSE and `skills/rpgmaker-mv-player/`.
- No `.env`, token, local session file, `node_modules`, or test-only generated output is committed.
- `test/bridge.test.js` expects 21 tools and validates the new MCP registrations.
- All automated tests pass in a fully installed environment.

## Real-game smoke tests

Use at least one stock RPG Maker MV game and one game with custom event/UI behavior.

1. Start the bridge and confirm the plugin handshake is `ready`.
2. Open an ordinary multi-page dialogue. Call `progress`; verify all readable pages are returned and it stops at the next choice.
3. Confirm `progress` does not select a choice or issue a battle command.
4. Start a battle. Verify `progress` advances action/log/victory processing but stops at the actor/party command window.
5. Verify map overlay menus and non-map menu scenes stop for explicit agent input.
6. Query `game_data` for `enemies`, `states`, and `skills`; compare the returned configured database information with the MV editor/runtime.
7. Start a default campaign, append a fact and verified rule, restart the MCP client, and resume the campaign.
8. Start a second named campaign for the same game; verify it does not overwrite the default campaign's shared `observe.objective`.
9. Force an `advance` timeout or disconnect; verify `progress` returns `outcome_unknown` and does not retry the action.
10. Load a checkpoint and verify the agent reconciles campaign facts with the restored state.

## Release notes

- `progress` and `playthrough` are bridge-side MCP features.
- `game_data` enemy/state/skill descriptions read RPG Maker MV database definitions. Plugins may alter runtime behavior; these records are evidence, not guarantees.
- The WebSocket protocol remains version 1. No game-plugin protocol handshake migration is required.
- The portable Agent Skill is included under `skills/rpgmaker-mv-player/`.
- Create a GitHub release only after the full automated suite and real-game smoke tests pass.
