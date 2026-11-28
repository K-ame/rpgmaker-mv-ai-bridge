# Combat decisions

## Read the current decision

At each battle command point, inspect:
- `state.battle.phase`, `turn`, `inputting`, `waiting` and active window;
- current actor, HP/MP/TP, states and available commands;
- usable skills, costs, target indexes and item counts;
- enemy IDs, HP, states and recent battle log.

Use `game_data(kind="enemies", ids=[...])` for enemy database parameters, drops and action patterns. Use `game_data(kind="states", ids=[...])` for restrictions and removal rules. Use `game_data(kind="skills", ids=[...])` for scope, damage type, element and effects.

## Select a command

- Use `battle` for one explicit command. For a skill, specify the skill type/list index and target index from the current observation.
- Re-observe after a committed action or call `progress` to reach the next input point.
- Re-check target indexes after deaths, state changes or a new round; target lists can change.
- Consider healing and recovery before an ally is close to defeat. Consider guarding when a known enemy action is dangerous and no better action is available.
- Use escape when the expected cost of continuing exceeds the cost/risk of retreating.

## Limits

Database enemy action patterns describe configured MV behavior, not certainty about plugins or random/action-condition logic. Element and state traits can also be modified at runtime. Use battle logs and actual results to update hypotheses.

The `battle` `auto` action is a simple command repeater, not adaptive tactical planning. It does not make context-sensitive healing, weakness analysis or resource decisions. Use only when simple repeated actions are safe.
