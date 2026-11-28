# Gameplay loop

## Decision-point contract

`progress` is a bounded orchestrator. It may:
- advance ordinary map dialogue while collecting pages;
- advance battle log/animation and victory result windows;
- wait briefly while a map event, transfer or movement is still resolving.

It stops at:
- a story choice, number/item prompt;
- a battle command or target decision;
- a visible menu or custom UI;
- a settled map where a player action is needed;
- a budget limit, hidden message or unknown outcome.

It never selects a branch, issues a battle command, moves the player or confirms a menu entry.

## Suggested cycle

1. `playthrough.resume`
2. `progress`
3. Interpret the returned decision and all collected pages/logs.
4. Read only the additional state needed for the next decision.
5. Perform a deliberate action.
6. Verify the resulting state.
7. Update the campaign record when the plan or knowledge changes.

Do not call `observe` repeatedly without a reason. `progress` already returns a final observation; use focused reads (`look`, `list_events`, `game_data`, `log`) when they answer a specific question.

## Budget handling

- Increase `max_pages` for long cutscenes, but inspect collected pages before continuing if they contain important choices or clues.
- Increase `max_wait_ms` for known long event sequences; do not use a large unbounded wait.
- If `progress` returns `partial`, inspect its reason and final state before calling it again.
- If it returns `outcome_unknown`, observe first. Never replay an action solely because the wrapper timed out.
