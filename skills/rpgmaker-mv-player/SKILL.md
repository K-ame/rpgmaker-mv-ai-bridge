---
name: rpgmaker-mv-player
description: Play existing RPG Maker MV games through the mv-ai-bridge MCP server. Use for autonomous exploration, story progression, combat, puzzle solving, campaign continuity, and evidence-based completion.
---

# RPG Maker MV Player

Use the `mv-ai-bridge` MCP server to play the running RPG Maker MV game as a player. The objective is to make measurable progress toward the campaign goal and, by default, complete the main story. Treat the bridge as the authoritative source for game state and action results.

## Operating principles

1. **Play to complete the goal.** Prefer the main objective. Explore side content when it supplies required progress, meaningful resources, or information that materially improves the chance of success.
2. **Use `progress` as the normal transition between decisions.** It advances ordinary dialogue and battle resolution/log windows, then stops when the agent must choose, issue a battle command, operate a UI, or act on the map.
3. **Make decisions from current evidence.** Use `observe` and relevant focused tools. Do not treat old state, guesses, or one-off observations as current facts.
4. **Separate facts from hypotheses.** Store evidence-backed facts and verified rules separately from untested explanations.
5. **Change strategy after informative failure.** Do not repeat the same action under materially unchanged conditions unless there is a reason to expect a different result.
6. **Verify outcomes.** A successful tool call means the input was accepted or the action completed; it does not by itself prove that a quest, stage, or game was completed.
7. **Protect irreversible progress.** Before risky actions, consider `checkpoint` on a settled map. Never blindly repeat a timed-out action with possible side effects.

## Start or resume a campaign

1. Call `playthrough` with `action: "resume"` and the game title if the current game is not yet connected.
2. If no campaign exists, establish a goal with `playthrough` `action: "start"`. Use the user's explicit objective when supplied; otherwise use a main-story completion goal.
3. Read the campaign's `goal`, `objectives`, `knowledge`, `failed_approaches`, `attempts`, and `next_step`.
4. Use the live observation returned by `resume` when `live_state_fresh` is true. Otherwise call `observe`.
5. Keep the top-level goal concise. Update it through `playthrough` so it is also reflected in `observe.effect.objective`.

## Standard decision loop

At the beginning of each decision cycle:

1. Call `progress`.
2. Read `effect.decision`, `effect.pages`, `effect.advanced_text`, `state`, `new_log`, and `warnings`.
3. If it stops at a decision point, choose the next action:
   - `choice_required`: inspect the choices and use `select`.
   - `battle_command_required`: inspect `state.battle` and use `battle` for one deliberate command.
   - `map_action_required`: inspect the current objective, nearby events, quest markers, threats and route.
   - `map_ui_required` or `scene_action_required`: inspect visible windows and use `select`, `input`, `title`, or another appropriate tool.
   - `number_input_required`: the current bridge has no dedicated numeric-entry action; inspect the game context and report/handle the limitation rather than guessing.
   - `unreadable_message`: inspect `message.image_text` and `message.pictures`; if the text remains inaccessible, record the limitation.
   - `progress_budget_exhausted` or `scene_still_running`: call `observe`, then resume with a suitable budget. Do not assume the game is idle.
4. Execute one meaningful action or a deliberately bounded sequence.
5. Verify the resulting state with `observe`, `progress`, or a focused read tool.
6. Update the campaign when a goal, rule, important fact, failure pattern, or next step changes.

`progress` never selects story options, battle commands, menu entries, movement targets, or raw inputs. The agent retains control of meaningful gameplay decisions.

## Exploration and rules

- Use `observe` first for scene, map, player, message, nearby events, quest balloons, threats, inventory, party and UI.
- Use `look` for local map geometry and directional passability. Use `overview: true` only when a whole-map view is useful.
- Use `list_events` to inspect event IDs, trigger types, page conditions, action-button behavior and transfer destinations.
- Use `game_data` to inspect named switches/variables and database definitions. For enemy and state mechanics, query `kind: "enemies"` and `kind: "states"`; for skills, inspect costs, scope, hit/damage type, element and effects.
- Use `go_to` for route planning and movement toward known coordinates/events. Use `talk_to` for a known event that should respond to the action button. Use `interact` only when the player is already positioned correctly.
- If an event is blocked by a standard condition, inspect its page conditions and current flag values before trying another interaction.
- Treat plugin-driven conditions, scripts, and hidden mechanics as unknown unless the bridge exposes direct evidence.
- After a failed action, distinguish `blocked`, `unreachable`, `busy`, `no_response`, a stale target, and `outcome_unknown`. Refresh state before changing the plan.

See [exploration-and-rules.md](references/exploration-and-rules.md).

## Combat

- `progress` advances battle animations and result/log windows but stops when a command is required.
- Before choosing, inspect the inputting actor, actor commands, usable skills/items, target lists, party condition, enemy HP/states and battle log.
- Query `game_data` enemies/states when database mechanics can change the decision. Database action patterns are clues, not guaranteed runtime behavior when plugins modify combat.
- Use `battle` with an explicit single-turn action (`attack`, `skill`, `guard`, `item`, or `escape`) and the relevant selector/target. Then call `progress` to reach the next decision point.
- `battle` action `auto` is a command repeater with a simple attack or skill-first policy; it is not the engine's adaptive auto-battle. Use it only when the encounter is low-risk and the simple policy is appropriate.
- Consider healing, guarding, status effects, weakness exploitation, escape and resource conservation. Do not spend rare items for negligible gains.
- Verify victory, rewards, level changes and party condition before leaving the encounter.

See [combat.md](references/combat.md).

## Campaign memory

Use `playthrough` as the structured long-term campaign record:

- `goal`: final objective and status (`active`, `completed`, `blocked`, `failed`, `unknown`) with evidence.
- `objectives`: stage goals and their status.
- `knowledge.facts`: directly observed game facts.
- `knowledge.rules`: verified rules with scope and evidence.
- `knowledge.hypotheses`: explanations that still need testing.
- `failed_approaches`: actions/strategies that failed, their conditions and reason.
- `attempts`: meaningful strategy trials and outcomes.
- `next_step`: the next concrete action or investigation.

Use `append` for individual facts/rules/hypotheses/failures/attempts; reuse an entry `id` to update it. Use `update` for replacing a collection or changing the goal/next step. Keep records concise and include evidence references such as map/event IDs, log sequence numbers, observed state fields, or tool results.

Do not record an inferred condition as a verified fact. A rule may be local to one map, event page, enemy phase, difficulty or party state. Mark its scope and invalidate/recheck it when the relevant state changes.

## Recovery and completion

- On `timeout`, treat the action result as unknown. Call `observe` and inspect late-result warnings before retrying a side-effecting action.
- Use `checkpoint` only when the game is on a settled map. Checkpoints are in-memory snapshots, not disk save files.
- After loading a checkpoint, re-observe and reconcile the campaign memory with the restored game state. Facts that refer to later progress may need to be marked stale.
- If a strategy repeatedly fails under unchanged conditions, record it and choose a different approach.
- Mark a stage or campaign `completed` only when the game's state, event log, quest status, or ending provides sufficient evidence. If completion is inferred but not explicit, retain `unknown` or describe the evidence and uncertainty.

See [recovery-and-memory.md](references/recovery-and-memory.md).
