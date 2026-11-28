# Recovery and campaign memory

## Unknown outcomes

A timeout can happen after the game has already accepted an action. On timeout:
1. Do not repeat a side-effecting action immediately.
2. Call `observe`.
3. Inspect late-result warnings and current scene/state.
4. Determine whether the action completed, was interrupted or remains unknown.
5. Retry only when the new state proves it is safe.

## Checkpoints

- Save only on a settled map.
- Checkpoints are in-memory snapshots and disappear when the game process/plugin restarts.
- Loading replaces runtime state. Re-observe immediately and reconcile campaign progress.
- A campaign record can outlive a checkpoint, so mark facts and objectives from later states as stale after rollback.

## Campaign operations

- `resume`: read campaign and, if connected, fetch a fresh live observation.
- `start`: create a campaign with a non-empty goal. Use `replace:true` only when intentionally overwriting an existing campaign ID.
- `update`: merge goal, objectives, knowledge, failures, next step or attempts. Arrays supplied in a patch replace that collection.
- `append`: add one objective/fact/rule/hypothesis/failed approach/attempt. Supply a stable `id` when the entry may later be updated.
- `reset`: requires `confirm:true`; use only when intentionally discarding that campaign.

Campaigns are separated by game title and campaign ID. Pass `game` explicitly when the game is disconnected and the title cannot be detected.

## Performance discipline

Evaluate strategies by task completion first, then reliability, recovery, resource use and tool/model cost. A lower call count is not an improvement if it lowers the chance of completion. Record failed approaches only when their preconditions and failure reason are clear enough to avoid repeating them.
