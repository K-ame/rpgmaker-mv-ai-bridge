import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { VERSION } from './cli/constants.js';
import { BridgeCore } from './core.js';
import { Envelope } from './protocol.js';

const timeout = z
  .number()
  .int()
  .min(1000)
  .max(600000)
  .optional()
  .describe('Hard limit for this call in milliseconds. The action returns status "partial" instead of hanging.');

const radius = z.number().int().min(0).max(50).optional().describe('Only include events within this Manhattan distance.');

function result(env: Envelope) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(env, null, 2) }],
    structuredContent: env as unknown as Record<string, unknown>,
    isError: env.ok === false,
  };
}

const ENVELOPE_NOTE =
  'Every action returns the same envelope: {ok, status, action, action_id, effect, interrupted_by, reason, tick, state, new_log, warnings}. ' +
  'status is "done" (goal reached or the action naturally stopped), "partial" (budget ran out or movement was blocked), ' +
  '"interrupted" (a message, choice, battle, transfer or scene change took control), or "error". ' +
  'Interrupted and partial are normal gameplay outcomes, not tool failures. Read state and new_log before deciding what to do next. ' +
  'reason "game_not_ready" means the socket is connected but the plugin has not completed a compatible handshake ' +
  '(see effect.connection); "game_not_connected" means no plugin socket at all. ' +
  'reason "timeout" is not proof the action did not run: effect carries action_id, outcome "unknown" and retry_safe. ' +
  'A game result that arrives after the bridge gave up is reported once in warnings of the next call.';

export function createMcpServer(core: BridgeCore): McpServer {
  const server = new McpServer({ name: 'mv-ai-bridge', version: VERSION });

  // Every tool declares a full annotation set, so clients can classify tools
  // without guessing from names. wait/note mutate via time or persistence.
  const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const MUTATING = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

  const register = (
    name: string,
    title: string,
    description: string,
    inputSchema: Record<string, z.ZodTypeAny>,
    annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean },
  ) => {
    server.registerTool(name, { title, description, inputSchema, annotations }, async (args: Record<string, unknown>) =>
      result(await core.run(name, args || {})),
    );
  };

  register(
    'observe',
    'Observe',
    'Read the current structured game state: scene, map, player tile and facing, open message text, choice window, ' +
      'party HP/gold, a compact inventory summary (state.party.inventory: key_items first, then items, with totals; ' +
      'manage roster has the complete lists), battle status, and nearby events. state.nearby lists the five closest events with distance and ' +
      'kind ("action" responds to the action button, "touch" triggers when stepped on, "transfer" is a door or stairs, ' +
      '"shop" opens a shop), including decorative zero-command events such as beds, so a trigger is not hidden just ' +
      'because it has no commands. state.message_history keeps the last three lines the frame loop saw, including ' +
      'lines of a cutscene that auto-advanced between calls, each with the context it was seen in. "objective" echoes the note you stored under key "objective" ' +
      '(set it with note {"action":"set","key":"objective","text":"..."}): keep a one-line current goal there and read ' +
      'it back on every observe so you do not drift into reacting only to what is on screen. "threats" lists nearby ' +
      'battle-capable events (roaming monsters) with distance, whether they move, and whether their move route chases ' +
      'the player, so you can engage or keep clear. "balloons" lists nearby quest markers ("!" / "?" overlays) with ' +
      'distance, balloon id and source image, so the first call already shows where the story continues. ' +
      'state.world_frozen is true while the optional FreezeWhileThinking mode is holding the map still between calls. ' +
      'state.message.context appears while a map event is running and reports map_id, event_id, common_event_id and ' +
      'command_index when the runtime can supply them (fields are omitted, never guessed, for plugin-driven dialogue). ' +
      'When a message is open but text is empty, the scene draws it as an image: message.image_text carries the ' +
      'DTextPicture string when the game uses it, message.pictures lists visible picture names, and text_source is ' +
      '"image_text" or "picture" so unreadable text is explained instead of looking like a blank message. ' +
      'In battle it exposes party_commands, actor_commands, the inputting actor, that actor\'s skill types with every ' +
      'skill (MP/TP cost and usable flag included), battle items, and enemy_targets/actor_targets with the indexes ' +
      'target_index expects — all available throughout the input phase, even when the plugin keeps only one window ' +
      'focused; skill_window/item_window themselves appear only once that command is chosen. battle.log carries the ' +
      'last Window_BattleLog lines (<...の攻撃！>, damage, state changes) when the scene has one, so battle narration ' +
      'is readable without pixels. In menus, shops and other non-map scenes it lists every visible window with its ' +
      'active cursor, items and shop prices, so base and custom screens can be navigated with input; save/load screens ' +
      'add a per-slot list with exists, timestamp and playtime so you never overwrite a save blindly. On the map, ' +
      'state.ui lists custom overlay windows (a world-map destination list, a HUD menu) when one is open; the stock ' +
      'dialogue and map-name windows are excluded because state.message/state.map already cover them. This is the ' +
      'primary perception tool; use it before and after every meaningful action. ' +
      ENVELOPE_NOTE,
    {
      radius,
      detail: z.enum(['brief', 'full']).optional().describe('"full" adds inventory, actor states and equipment-level detail.'),
    },
    READ_ONLY,
  );

  register(
    'progress',
    'Progress to next decision',
    'Advance deterministic game flow until the next point that needs an agent decision. It automatically advances ordinary map dialogue and battle resolution/log windows, collecting every readable message page, but never chooses story options, battle commands, menu entries or raw inputs. It stops at choices, number/item input, battle command selection, menus/custom UI, or a settled map. Use it at the start of a gameplay loop; then decide what to do from effect.decision and state. max_steps limits advance calls, max_pages limits collected message pages, and max_wait_ms bounds polling while an event, transfer or movement is still running. A timeout or unknown outcome requires observe before any retry. ' +
      ENVELOPE_NOTE,
    {
      max_steps: z.number().int().min(1).max(50).optional().describe('Maximum internal advance calls. Default 12.'),
      max_pages: z.number().int().min(1).max(200).optional().describe('Maximum message/battle-log pages collected across the call. Default 40.'),
      max_wait_ms: z.number().int().min(0).max(60000).optional().describe('Maximum polling time while the game is between decision points. Default 10000 ms.'),
      page_delay_ms: z.number().int().min(0).max(10000).optional().describe('Display time for each dialogue page while advancing. Default 1200 ms.'),
      auto_advance_dialogue: z.boolean().optional().describe('Advance ordinary message pages automatically. Default true. Choices and input prompts always stop.'),
      auto_advance_battle: z.boolean().optional().describe('Advance battle animations/logs and victory windows, but never choose a battle command. Default true.'),
      radius,
    },
    MUTATING,
  );

  register(
    'look',
    'Look around',
    'Return a local map grid around the player as a compact character map: "@" you, "E" event, "." walkable, "#" blocked. ' +
      'The "origin" field is the map coordinate of the top-left character, and "events" lists event ids on occupied ' +
      'cells. detail "full" replaces this with per-cell objects carrying per-direction tile passability ("UDLR" with "-" ' +
      'for blocked). Cells outside the map are cropped and an oversized radius is clamped to the map, so the result is ' +
      'never silently empty; effect.radius is the radius actually used. overview:true returns the whole map in one call. ' +
      'Outside the map scene it fails with reason "bad_scene" and the current scene name. ' +
      'Use this to explore rooms, find doors and avoid dead ends. ' +
      ENVELOPE_NOTE,
    {
      radius: z.number().int().min(1).max(500).optional().describe('Grid radius in tiles. Default 5 (11x11 cells); clamped to the map size.'),
      overview: z.boolean().optional().describe('Return the entire map, ignoring radius.'),
      detail: z.enum(['brief', 'full']).optional().describe('"full" returns per-cell passability objects instead of the character map.'),
    },
    READ_ONLY,
  );

  register(
    'list_events',
    'List events',
    'List map events with id, name, position, facing, distance, trigger type and how the action button reaches them: ' +
      'interact_from "adjacent" (face it from a neighbouring tile) or "here" (stand on its tile; MV priority 0/2). ' +
      'action_trigger is false when the page does not respond to the action button at all; commands is how many ' +
      'commands the active page holds, and empty=true means the page is a placeholder that does nothing when pressed. ' +
      'balloon is the quest marker id shown above the event (1 "!", 2 "?", 0 none), detected from the overlay charset ' +
      'or a live balloon; page gives the active page index and total, note is the event note, and page_note is the ' +
      'comment commands of the active page (where note-driven plugins keep their tags) — all only present when used. ' +
      'pages lists the conditional page rules when the event has any: index, active, trigger, and conditions for ' +
      'switches (id, name, on), a variable minimum (id, name, needs, value), self switch (key, on), a required item ' +
      '(id, name, held) and a required actor (id, name, in_party). This answers "why is this NPC/door not responding" ' +
      'and what the next story state depends on. destination on a transfer event resolves its 201 command to ' +
      'map_id/x/y/name (active page first, otherwise another page with page_index and conditions), so a door does not ' +
      'need map JSON to inspect. If the result is empty, effect.diagnostic says whether the map has no events, the ' +
      'radius excluded them, or a transfer/message is in progress. hazard=true means the ' +
      'event\'s active page can start a battle, either directly or through a common event it calls, which is how ' +
      'roaming monsters are usually implemented; treat those events as dangerous. chases=true means the event moves ' +
      'toward the player. Erased (spent) events are omitted. ' +
      ENVELOPE_NOTE,
    { radius },
    READ_ONLY,
  );

  register(
    'game_data',
    'Game data',
    'Read the game database and progress flags without changing anything. ' +
      'kind "switches" or "variables" lists named entries only by default (id, name, current value); pass all:true to ' +
      'include unnamed ones and ids to select specific ids. Named switches and variables usually hold quest and story ' +
      'state, so this shows what the game is waiting for. ' +
      'kind "items", "weapons", "armors", "skills", "enemies" or "states" looks up database entries: pass ids for exact ' +
      'entries with help text, or query to search names, descriptions and notes. Skills include scope, hit/damage type, ' +
      'element and effects; enemies include base parameters, EXP/gold, drops and database action patterns; states include ' +
      'restriction, removal rules, messages and raw trait descriptors. These are database definitions, not a promise that ' +
      'a plugin has not changed their runtime behavior. With neither ids nor query, it returns a compact id/name index ' +
      '(limit defaults to 120). ' +
      'kind "shop" needs event_id and lists that shop event\'s goods with kind, id, name and effective price. It ' +
      'reads both the 302 goods and the 605 additions, and returns every page that has goods (pages[] with ' +
      'page_index, active, trigger, conditions and its own goods), so a condition-gated shop page is visible too; ' +
      'effect.goods mirrors the active page when it has any. Goods defined by script rather than the shop command ' +
      'are not visible. ' +
      'Read-only: no game state is changed. ' +
      ENVELOPE_NOTE,
    {
      kind: z
        .enum(['switches', 'variables', 'items', 'weapons', 'armors', 'skills', 'enemies', 'states', 'shop'])
        .describe('What to read.'),
      ids: z
        .array(z.number().int().min(1))
        .max(100)
        .optional()
        .describe('Specific switch/variable/database ids to read.'),
      query: z.string().optional().describe('Case-insensitive search over names, descriptions and notes.'),
      all: z.boolean().optional().describe('Include unnamed switches/variables. Default false.'),
      event_id: z.number().int().min(1).optional().describe('Shop event id for kind "shop".'),
      limit: z.number().int().min(1).max(300).optional().describe('Maximum entries. Defaults: 300 flags, 120 index, 20 query.'),
    },
    READ_ONLY,
  );

  register(
    'walk',
    'Walk',
    'Hold a direction and walk up to N tiles. Stops early at the next decision point (message, choice, battle, transfer, ' +
      'scene change, or a wall). interrupted_by tells which one: "message" (advance it), "choice" (select an option), ' +
      '"event" (something is still running), "transfer" or the new scene name. If it stops before walking the requested ' +
      'number of tiles, status is "partial" (reason "blocked" or "stopped_short"); only fully completed walks return ' +
      '"done". Set avoid_hazard to stop before stepping within N tiles of a roaming monster that starts a battle; the ' +
      'result is "partial" with reason "threat_nearby" and effect.threat identifying the event. Check ' +
      'effect.steps_done to see how far it got. If a message, choice, event or transfer already owns the screen, the ' +
      'call fails up front with reason "busy" and effect.blocked_by naming it, instead of letting the walk stall. ' +
      'Outside the map scene it fails with reason "bad_scene" and the current scene name, so a menu is never ' +
      'mistaken for a map problem. ' +
      ENVELOPE_NOTE,
    {
      direction: z.enum(['up', 'down', 'left', 'right']).describe('Direction to walk.'),
      steps: z.number().int().min(1).max(500).optional().describe('Maximum tiles to walk. Default 1.'),
      avoid_hazard: z
        .number()
        .int()
        .min(0)
        .max(20)
        .optional()
        .describe('Safety margin in tiles: do not step closer than this to a battle event. Default 0 (no avoidance).'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'go_to',
    'Go to tile',
    'Pathfind around walls and events and walk to an exact tile. effect.path carries the route as MV direction codes ' +
      '(2 down, 4 left, 6 right, 8 up) and path_length its size, so a route can be cached or drawn. dry_run:true ' +
      'returns the same path without moving the player — use it to check a route before committing. The target must ' +
      'be a standable tile: beds, counters and other blocked cells are not, and the result is then an error. Stops ' +
      'early at the next decision point and returns "partial" with the remaining position if it is blocked mid-route. ' +
      'When the target cannot be reached at all, the result is an error whose effect carries nearest_reachable ' +
      '{x,y,distance,steps}, blocked_by ("wall" | "event" | "one_way_tile" | "avoidance_zone" | ...), the target tile ' +
      'passability and events_at_target, so you can pick a reachable goal instead of retrying blindly. On success, ' +
      'if the goal tile holds events, effect.events_at_target lists them (trigger, page, interact_from, destination ' +
      'for doors) and effect.arrived_event is the first; an action-trigger event landed on still needs OK, and a ' +
      'player-touch event needs a step, so "arrived but nothing happened" is explainable. Set ' +
      'avoid_hazard to route around cells within N tiles of roaming ' +
      'monsters and to stop before stepping toward one; the result then carries reason "threat_nearby" and ' +
      'effect.threat. The goal tile itself is exempt, so a deliberate approach still works. If a message, choice, ' +
      'event or transfer is open, the call fails with reason "busy" and effect.blocked_by ("choice" | "message" | ' +
      '"event" | "transfer") rather than reporting the tile as a wall. Outside the map scene it fails with reason ' +
      '"bad_scene" and the current scene name. ' +
      ENVELOPE_NOTE,
    {
      x: z.number().int().describe('Target map x.'),
      y: z.number().int().describe('Target map y.'),
      dry_run: z
        .boolean()
        .optional()
        .describe('Return the path without moving. Default false.'),
      avoid_hazard: z
        .number()
        .int()
        .min(0)
        .max(20)
        .optional()
        .describe('Safety margin in tiles: path around and stop short of battle events. Default 0 (no avoidance).'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'talk_to',
    'Talk to event',
    'Start a map event with the action button. For priority-1 events it walks to an adjacent tile and faces them; for ' +
      'priority-0/2 events (interact_from "here") it walks onto their tile first. Shop clerks behind a counter ' +
      '(interact_from "across_counter") are reached by standing in front of the counter and facing it, as MV allows. ' +
      'Use an event id from list_events, an exact tile, or omit both to pick the nearest interactable event. Errors ' +
      'distinguish unreachable tiles, events that do not respond to the action button at all, and pages that are empty ' +
      'placeholders. effect.stage says how far the attempt got: "locate" (target not found or not plannable), ' +
      '"trigger" (page does not answer the action button), "move" (could not reach the tile, with blocked_by), ' +
      '"start" (event moved or its page was erased before the press), "verify" (pressed, nothing ran: reason no_response). ' +
      'A success ends at stage "started". Outside the map scene it fails with reason "bad_scene" and the current scene name. ' +
      'If the event starts a message or choice, the call stops there and returns the text. ' +
      ENVELOPE_NOTE,
    {
      event_id: z.number().int().optional().describe('Event id on the current map.'),
      x: z.number().int().optional().describe('Event tile x (alternative to event_id).'),
      y: z.number().int().optional().describe('Event tile y (alternative to event_id).'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'interact',
    'Interact',
    'Press the action button once, exactly as a player would. Use it to open doors, read signs, and confirm a focused ' +
      'option when you already know what is in front of the player. ' +
      ENVELOPE_NOTE,
    { timeout_ms: timeout },
    MUTATING,
  );

  register(
    'advance',
    'Advance dialogue',
    'Advance the current message: it fast-forwards typing, turns pages, and stops at a choice window ' +
      'or at the end of the event. Each page stays on screen for page_delay_ms (default 2000 ms, from the ' +
      'plugin ReadDelay parameter); that delay applies to message windows only, battle-log lines keep the game\'s own ' +
      'timing. effect.pages is the list to read: every page that appeared while the call ran, which for a dialogue ' +
      'event that completes in one call can be the whole conversation (it may also be empty when the call only ' +
      'advanced an already-seen line). effect.advanced_text is a fallback that only appears when the frame loop saw ' +
      'a line that pages missed; it is normally absent, so do not read it first and its entries carry the same context. ' +
      'effect.context follows the conversation with map_id/event_id/command_index when the runtime can report them, so ' +
      'two consecutive events with similar text do not get mixed up. state.message_history keeps the ' +
      'last few lines and state.battle.log the last battle-log lines afterwards. ' +
      'Use select afterward when a choice appears. ' +
      'In battle it only pushes log/result windows: while a command or target window is open it refuses with reason ' +
      '"needs_command" and does nothing, so it can never pick an action for you. In the battleEnd phase it presses ok ' +
      'through the victory/EXP windows until the map returns (stop "battle_end"). ' + ENVELOPE_NOTE,
    {
      max_pages: z.number().int().min(1).max(500).optional().describe('Safety limit on pages. Default 50.'),
      page_delay_ms: z
        .number()
        .int()
        .min(0)
        .max(10000)
        .optional()
        .describe('How long each message page stays on screen. Default: the plugin ReadDelay (2000 ms).'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'select',
    'Select choice',
    'Pick an option by index or exact label. It works on the current message choice window, the Select Item window that ' +
      'map events open (item names as labels), and the active Window_Selectable of a menu, shop or battle screen — ' +
      'using the same index that observe.ui reports. The call navigates with the directional buttons and confirms with ' +
      'the action button. If a scene is still opening from a previous input (input menu right before select), it waits ' +
      'for the window instead of failing. On a save screen, choosing with select is the supported way to pick the slot; ' +
      'a bare input ok is refused until you do, so you cannot overwrite a save by accident. ' +
      ENVELOPE_NOTE,
    {
      index: z.number().int().min(0).optional().describe('Zero-based option index.'),
      label: z.string().optional().describe('Exact option text, or a unique substring.'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'back',
    'Back / cancel',
    'Press the cancel button once. Use it to close menus, leave a submenu, or back out of an accidental dialog. ' +
      ENVELOPE_NOTE,
    { timeout_ms: timeout },
    MUTATING,
  );

  register(
    'battle',
    'Battle',
    '"auto" repeats a command until the battle ends; it does NOT hand the battle to the engine\'s auto-battle. ' +
      'policy "attack" (default) attacks every actor, policy "skill_first" casts the first usable skill while the ' +
      'actor\'s MP allows and falls back to attack. Neither heals or reacts to a downed member, so use auto for trash ' +
      'fights only. The single-turn actions (attack/skill/guard/item/escape) issue exactly one command for the actor ' +
      'who is currently inputting and return as soon as the game commits it. In a turn-based battle, committed means ' +
      'the command is queued, not that its effects have resolved. Other living actors may still need commands before ' +
      'the turn executes; use observe to identify the next actor, then verify HP, states and items after the turn ' +
      'resolves. ' +
      'to command the next actor. The actor command window lists attack, one entry per skill type, guard and item. ' +
      'command_index selects an entry verbatim; otherwise action selects it by symbol, then by the visible label ' +
      '(攻撃/たたかう/attack and friends), and for attack only by the first enabled command. skill_type_index picks ' +
      'which skill type when the actor has several. skill_index/item_index index the list inside the opened window ' +
      '(observe.battle.skill_window/item_window, aligned with what the player sees; they appear only after that ' +
      'command is chosen, not during the whole input phase). target_index picks an entry of ' +
      'observe.battle.targets/enemy_targets; it defaults to 0. A failed skill/item selection cancels its window before ' +
      'returning the error, so the next call starts from the actor command window again. "advance" never issues a ' +
      'command: while a command or target window waits it returns needs_command, so this tool is the only way an ' +
      'action gets chosen. effect.turn is the current round; effect.turns counts rounds that completed during the ' +
      'call (0 for a single-command call). effect.log carries the last Window_BattleLog lines when the scene has one. ' +
      'escape adds nearest_threat (coords + direction) so you can step away before the touch event fires again. ' +
      'If the call is refused with reason "busy", effect names the action still running and the battle window state. ' +
      ENVELOPE_NOTE,
    {
      action: z
        .enum(['auto', 'attack', 'skill', 'guard', 'item', 'escape'])
        .optional()
        .describe(
          '"auto" repeats a command until the battle ends (see policy). Default "auto" unless a command selector is supplied, which issues one command.',
        ),
      policy: z
        .enum(['attack', 'skill_first'])
        .optional()
        .describe(
          'Auto-battle policy. "attack" (default) repeats attack; "skill_first" casts the first usable skill while MP allows, then falls back to attack. Only meaningful with action "auto".',
        ),
      command_index: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Index into the active actor command window. Overrides action.'),
      skill_type_index: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Which skill-type command to open when the actor has several. Default 0.'),
      skill_index: z.number().int().min(0).optional().describe('Skill list index for action "skill".'),
      item_index: z.number().int().min(0).optional().describe('Item list index for action "item".'),
      target_index: z.number().int().min(0).optional().describe('Target list index. Default 0.'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'manage',
    'Party management',
    'Read or change the party outside battle. action "roster" returns the party order, every actor\'s level, HP/MP/TP, ' +
      'states, equipment per slot, learned skills and the inventory; detail "full" also lists, for each slot, the ' +
      'inventory items that actor can equip. ' +
      'action "equip" changes one slot by actor_id + slot + item_id (item_id 0 unequips). action "formation" swaps two ' +
      'party positions with swap [i, j] by calling the runtime party-order API directly (bypasses: party-change plugins ' +
      'that charge a fee or enforce restrictions when the player reorders in the menu). action "use_item" applies the ' +
      'item through the engine action system instead of the item menu (bypasses: plugins that hook menu item selection, ' +
      'custom confirmations or extra targeting rules); target_actor_id defaults to the first member. ' +
      'Only roster is read-only; the rest require a settled map with no message, choice, event or transfer running. ' +
      ENVELOPE_NOTE,
    {
      action: z.enum(['roster', 'equip', 'formation', 'use_item']).describe('Management operation.'),
      detail: z.enum(['brief', 'full']).optional().describe('"full" adds per-slot equip options to the roster.'),
      actor_id: z.number().int().optional().describe('Party actor id for "equip".'),
      slot: z.number().int().min(0).optional().describe('Equip slot index for "equip" (see roster equips[].slot).'),
      item_id: z.number().int().min(0).optional().describe('Weapon/armor id for "equip" (0 unequips), item id for "use_item".'),
      swap: z
        .array(z.number().int().min(0))
        .length(2)
        .optional()
        .describe('Two party indices to exchange for "formation".'),
      target_actor_id: z.number().int().optional().describe('Item target for "use_item". Default first party member.'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'title',
    'Title screen',
    'Operate the title screen: start a new game, continue from the newest save, open options, or press back. ' +
      ENVELOPE_NOTE,
    {
      action: z.enum(['new', 'continue', 'options', 'back']).describe('What to do on the title screen.'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'wait',
    'Wait',
    'Wait until a condition is true: the map is settled, a message appears, a choice appears, a battle starts, the scene ' +
      'changes, or a millisecond delay elapses. Use it after animations, transfers and scripted sequences. ' +
      ENVELOPE_NOTE,
    {
      until: z.enum(['settled', 'message', 'choice', 'battle', 'scene_change', 'ms']).optional().describe('Condition. Default "settled".'),
      ms: z.number().int().min(0).max(120000).optional().describe('Delay for until="ms".'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'checkpoint',
    'Checkpoint',
    'Save, load, list or delete an in-memory snapshot of the whole game state. Checkpoints live inside the running game ' +
      'process and never touch save slots on disk. "save" only works on a settled map (no message, choice, event or ' +
      'movement in progress); otherwise it returns not_settled with effect.blocked_by, or bad_scene outside the map. ' +
      '"load" works from any scene and replaces the runtime state wholesale (bypasses: plugin logic ' +
      'that normally runs when the player loads from the menu). Save before a risky room, load to retry it. ' +
      ENVELOPE_NOTE,
    {
      action: z.enum(['save', 'load', 'list', 'delete']).describe('Checkpoint operation.'),
      id: z.string().optional().describe('Checkpoint id. "load" defaults to the most recent one.'),
      timeout_ms: timeout,
    },
    // "load" replaces the runtime state wholesale and "delete" drops a
    // snapshot, so the tool as a whole is not safe to treat as read-only.
    DESTRUCTIVE,
  );

  register(
    'input',
    'Raw input',
    'Press one engine button for an exact hold time. This is the escape hatch for menus and minigames that the ' +
      'higher-level tools do not understand yet. Prefer walk/advance/select/interact when they fit. ' +
      'effect.effective reports whether anything changed (scene, message, player tile/facing, any visible window and ' +
      'its cursor, including windows a custom screen draws outside the stock window layer). effect.window names the ' +
      'window that owns the cursor after the press, with index and selected label, so an arrow press on a custom list ' +
      'says what it selected. If the button cannot act now — menu during a message, or a scene that disables the menu ' +
      '— the result is error/partial with reason "input_swallowed" and effect.blocked_by so a silent no-op never ' +
      'looks like success. On a save screen, ok is refused ("save_slot_not_chosen") until select has focused a slot, ' +
      'because ok overwrites the slot under the cursor. ' +
      ENVELOPE_NOTE,
    {
      button: z
        .enum(['ok', 'cancel', 'up', 'down', 'left', 'right', 'shift', 'menu', 'pageup', 'pagedown', 'debug', 'escape'])
        .describe('Engine button name.'),
      hold_ms: z.number().int().min(16).max(3000).optional().describe('How long to hold. Default 60 ms.'),
      timeout_ms: timeout,
    },
    MUTATING,
  );

  register(
    'log',
    'Event log',
    'Read the game event log: messages shown, choices offered, map transfers, scene changes, battle starts/ends, ' +
      'party state or equipment changes (armor break, poison, charm, unequips), and hint entries for dialogue that ' +
      'states a requirement or clue ("...が必要", "...しなければ", "...すると良い", and similar). ' +
      'Use since=<last_seq> to fetch only new entries. This is cheaper than repeatedly calling observe when you need history. ' +
      ENVELOPE_NOTE,
    {
      since: z.number().int().min(0).optional().describe('Return only entries with seq greater than this.'),
      limit: z.number().int().min(1).max(500).optional().describe('Maximum entries, newest last. Default 50.'),
    },
    READ_ONLY,
  );

  register(
    'note',
    'Notes',
    'Persistent notes for the agent, stored on the bridge machine and keyed by game title. They survive context resets ' +
      'and game restarts. Use them for plans, discovered routes, NPC locations and puzzles. ' +
      'Writes are atomic and a previous copy is kept; if the file is unreadable the result warnings say so, a corrupt ' +
      'copy is preserved, and the backup is restored when possible. ' +
      'The key "objective" is special: its value is echoed as observe.effect.objective on every observation. ' +
      'In long games keep a one-line goal there and restate it as you make progress. ' +
      'Actions: set (key + value or text), get (key), list, delete (key). ' +
      'Example: {"action":"set","key":"objective","text":"Earn 2000G to register at the guild; need a weapon before leaving town."}',
    {
      action: z.enum(['set', 'get', 'list', 'delete']).describe('Note operation.'),
      key: z.string().optional().describe('Note key (use "objective" for the echoed goal).'),
      value: z.unknown().optional().describe('Any JSON value to store.'),
      text: z.string().optional().describe('Alias for value; handy for plain string notes such as the objective.'),
    },
    MUTATING,
  );

  register(
    'playthrough',
    'Campaign progress',
    'Persistent structured state for one game campaign. Use resume after a context reset to recover the goal, objectives, verified facts/rules, hypotheses, failed approaches and next step. start creates a campaign (replace:true is required to overwrite one); update shallow-merges supplied sections; append adds or replaces one entry by id in objectives/facts/rules/hypotheses/failed_approaches/attempts; reset requires confirm:true. Campaigns are stored in the existing atomic Notes file, separated by game title and campaign_id. Pass game explicitly when resuming before the game plugin has connected. Keep facts evidence-backed and distinguish hypotheses from verified rules. For campaign_id "default", the top-level goal description is also mirrored to the observe objective note; named campaigns do not overwrite that shared objective.',
    {
      action: z.enum(['resume', 'start', 'update', 'append', 'reset']).optional().describe('Campaign operation. Default resume.'),
      campaign_id: z.string().min(1).max(80).regex(/^[A-Za-z0-9._-]+$/).optional().describe('Campaign identifier. Default "default".'),
      game: z.string().min(1).max(160).optional().describe('Game title key. Defaults to the currently connected game title.'),
      goal: z.union([
        z.string().max(2000),
        z.object({
          description: z.string().max(2000).optional(),
          status: z.enum(['active', 'completed', 'blocked', 'failed', 'unknown']).optional(),
          evidence: z.array(z.string().max(2000)).max(50).optional(),
        }).strict(),
      ]).optional().describe('Initial goal for start. A non-empty description is required.'),
      replace: z.boolean().optional().describe('Allow start to replace an existing campaign with the same id. Default false.'),
      confirm: z.boolean().optional().describe('Must be true for reset.'),
      patch: z.object({
        goal: z.object({
          description: z.string().max(2000).optional(),
          status: z.enum(['active', 'completed', 'blocked', 'failed', 'unknown']).optional(),
          evidence: z.array(z.string().max(2000)).max(50).optional(),
        }).strict().optional(),
        objectives: z.array(z.record(z.unknown())).max(200).optional(),
        knowledge: z.object({
          facts: z.array(z.record(z.unknown())).max(200).optional(),
          rules: z.array(z.record(z.unknown())).max(200).optional(),
          hypotheses: z.array(z.record(z.unknown())).max(200).optional(),
        }).strict().optional(),
        failed_approaches: z.array(z.record(z.unknown())).max(200).optional(),
        next_step: z.string().max(2000).nullable().optional(),
        attempts: z.array(z.record(z.unknown())).max(200).optional(),
      }).strict().optional().describe('Partial campaign fields to update. Arrays replace their corresponding collection.'),
      collection: z.enum(['objectives', 'facts', 'rules', 'hypotheses', 'failed_approaches', 'attempts']).optional().describe('Collection for append.'),
      entry: z.record(z.unknown()).optional().describe('One structured entry to append. Reusing its id updates the existing entry.'),
    },
    DESTRUCTIVE,
  );

  return server;
}
