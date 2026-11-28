# Exploration and rule reasoning

## Evidence hierarchy

1. Current runtime state and action results.
2. Current event-page conditions and current switch/variable/item/actor values.
3. Game database descriptions, skill/effect definitions, enemy patterns and state definitions.
4. Dialogue, signs, quest markers and event logs.
5. Agent hypotheses.

The hierarchy is not absolute: narrative text can reveal intended mechanics that are not encoded in standard event conditions. Preserve the source and distinguish what the game explicitly said from what the agent inferred.

## Event investigation

1. Use `list_events` to identify event ID, trigger, active page, page conditions and destination.
2. If a page is gated, read the named switch/variable and current inventory/party state with `game_data` or `observe`.
3. Compare required and current values. A standard condition shown as unmet is evidence; a plugin script or hidden condition remains unknown.
4. After satisfying a condition, re-run `list_events` or `observe` to verify the active page changed.
5. If the event still does not respond, inspect `talk_to.effect.stage`, event context and recent `log` entries before retrying.

## Route planning

- Use `go_to` with known event IDs or coordinates; use `dry_run` when route cost or passability is uncertain.
- Treat route preview as a snapshot. Dynamic events, transfer triggers and map changes can invalidate it.
- A successful arrival does not prove that the event triggered. Inspect `events_at_target` / `arrived_event`, then interact only if appropriate.
- Distinguish a blocked route, a transfer destination, a trigger requirement and an unreachable target.

## Rule records

A useful rule record should include:
- concise statement;
- scope (map/event/enemy/skill/state/phase);
- status (`observed`, `hypothesis`, `verified`, `contradicted`, `stale`);
- evidence (tool result, log sequence, event ID/page, or state field);
- conditions under which it should be rechecked.

Do not generalize a single observation beyond its scope. Do not store a guessed switch ID or hidden plugin condition as fact.
