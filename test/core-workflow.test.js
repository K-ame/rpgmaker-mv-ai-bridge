import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-bridge-workflow-'));
process.env.MV_AI_BRIDGE_HOME = HOME;
const { BridgeCore } = await import('../dist/core.js');

after(() => fs.rmSync(HOME, { recursive: true, force: true }));

function envelope(action, state, extra = {}) {
  return {
    ok: true,
    status: 'done',
    action,
    action_id: null,
    effect: null,
    interrupted_by: null,
    reason: null,
    tick: state?.tick ?? 0,
    state,
    new_log: [],
    warnings: [],
    ...extra,
  };
}

function setSession(core, initialState, responder) {
  let state = initialState;
  const calls = [];
  core.session.state = state;
  core.session.call = async (action, args) => {
    calls.push({ action, args });
    const result = await responder(action, args, {
      get state() { return state; },
      set state(value) { state = value; core.session.state = value; },
    });
    if (result.state) {
      state = result.state;
      core.session.state = state;
    }
    return result;
  };
  return calls;
}

test('progress advances ordinary dialogue and stops at a choice decision', async () => {
  const core = new BridgeCore();
  const dialogue = {
    tick: 1,
    scene: 'map',
    settled: false,
    map: { id: 1, name: 'Town', width: 20, height: 20 },
    player: { x: 2, y: 2, direction: 2, moving: false, transferring: false },
    message: { active: true, text: 'The gate opens.', waiting_for: 'ok', choices: null },
    choices: null,
    battle: null,
    party: null,
  };
  const choice = {
    ...dialogue,
    tick: 2,
    message: { active: true, text: 'Choose a path.', waiting_for: 'choice', choices: ['North', 'South'] },
    choices: { visible: true, index: 0, items: ['North', 'South'] },
  };
  const calls = setSession(core, dialogue, async (action, _args, session) => {
    if (action === 'observe') return envelope('observe', session.state);
    if (action === 'advance') {
      session.state = choice;
      return envelope('advance', choice, {
        effect: { pages: ['The gate opens.'], advanced_text: [], stop: 'choice' },
      });
    }
    throw new Error(`unexpected action ${action}`);
  });

  const result = await core.run('progress', { max_wait_ms: 500 });
  assert.equal(result.status, 'done');
  assert.equal(result.effect.decision.type, 'choice_required');
  assert.equal(result.effect.decision.next_tool, 'select');
  assert.deepEqual(result.effect.pages, ['The gate opens.']);
  assert.equal(result.state.message.waiting_for, 'choice');
  assert.deepEqual(calls.map((call) => call.action), ['observe', 'advance', 'observe']);
});

test('progress stops at battle input and never chooses a command', async () => {
  const core = new BridgeCore();
  const battleState = {
    tick: 5,
    scene: 'battle',
    settled: false,
    map: null,
    player: null,
    message: null,
    choices: null,
    battle: {
      phase: 'input',
      inputting: true,
      waiting: 'actor_command',
      actor: { id: 1, name: 'Hero' },
    },
    party: null,
  };
  const calls = setSession(core, battleState, async (action, _args, session) => {
    assert.equal(action, 'observe');
    return envelope('observe', session.state);
  });

  const result = await core.run('progress', {});
  assert.equal(result.status, 'done');
  assert.equal(result.effect.decision.type, 'battle_command_required');
  assert.equal(result.effect.decision.next_tool, 'battle');
  assert.deepEqual(calls.map((call) => call.action), ['observe']);
});

test('progress yields to a custom map UI instead of advancing an open message', async () => {
  const core = new BridgeCore();
  const state = {
    tick: 3,
    scene: 'map',
    settled: false,
    map: { id: 1, name: 'Town', width: 20, height: 20 },
    player: { x: 2, y: 2, direction: 2, moving: false, transferring: false },
    message: { active: true, text: 'Choose an item.', waiting_for: 'ok', choices: null },
    choices: null,
    ui: { scene: 'map', windows: [{ name: 'CustomItemWindow', active: true, index: 0 }] },
    battle: null,
    party: null,
  };
  const calls = setSession(core, state, async (action, _args, session) => {
    assert.equal(action, 'observe');
    return envelope('observe', session.state);
  });

  const result = await core.run('progress', {});
  assert.equal(result.effect.decision.type, 'map_ui_required');
  assert.equal(result.effect.decision.next_tool, 'select');
  assert.deepEqual(calls.map((call) => call.action), ['observe']);
});

test('progress ignores closed map windows and the display-only name box', async () => {
  const core = new BridgeCore();
  const state = {
    tick: 3,
    scene: 'map',
    settled: false,
    map: { id: 1, name: 'Town', width: 20, height: 20 },
    player: { x: 2, y: 2, direction: 2, moving: false, transferring: false },
    message: { active: true, text: 'Welcome.', waiting_for: 'ok', choices: null },
    choices: null,
    ui: {
      scene: 'map',
      windows: [
        { name: 'Window_NumberInput', active: false, open: false, visible: true },
        { name: 'Window_EventItem', active: false, open: false, visible: true },
        { name: 'Window_NameBox', active: true, open: true, visible: true, index: -1, text: 'Diana' },
      ],
    },
    battle: null,
    party: null,
  };
  const calls = setSession(core, state, async (action, _args, session) => {
    if (action === 'observe') return envelope('observe', session.state);
    assert.equal(action, 'advance');
    const settled = { ...session.state, tick: 4, settled: true, message: null, ui: null };
    session.state = settled;
    return envelope('advance', settled, { effect: { pages: ['Welcome.'] } });
  });

  const result = await core.run('progress', {});
  assert.equal(result.effect.decision.type, 'map_action_required');
  assert.deepEqual(calls.map((call) => call.action), ['observe', 'advance', 'observe']);
});

test('progress still stops at actionable built-in and custom map windows', async () => {
  for (const window of [
    { name: 'Window_NumberInput', active: true, open: true, index: 0 },
    { name: 'Window_EventItem', active: true, open: true, index: 0 },
    { name: 'Window_MenuCommand', active: true, open: true, index: 0, max_items: 4 },
    { name: 'CustomItemWindow', active: true, open: true, index: 0, max_items: 3 },
  ]) {
    const core = new BridgeCore();
    const state = {
      tick: 3,
      scene: 'map',
      settled: false,
      message: { active: true, text: 'Choose.', waiting_for: 'ok' },
      choices: null,
      ui: { scene: 'map', windows: [window] },
      battle: null,
    };
    const calls = setSession(core, state, async (action, _args, session) => {
      assert.equal(action, 'observe');
      return envelope('observe', session.state);
    });

    const result = await core.run('progress', {});
    assert.equal(result.effect.decision.type, 'map_ui_required', window.name);
    assert.deepEqual(calls.map((call) => call.action), ['observe']);
  }
});

test('progress treats an advance timeout as unknown and does not retry', async () => {
  const core = new BridgeCore();
  const dialogue = {
    tick: 1,
    scene: 'map',
    settled: false,
    map: { id: 1, name: 'Town', width: 20, height: 20 },
    player: { x: 2, y: 2, direction: 2, moving: false, transferring: false },
    message: { active: true, text: 'Continue?', waiting_for: 'ok', choices: null },
    choices: null,
    battle: null,
    party: null,
  };
  const calls = setSession(core, dialogue, async (action, _args, session) => {
    if (action === 'observe') return envelope('observe', session.state);
    return envelope('advance', session.state, {
      ok: false,
      status: 'error',
      reason: 'timeout',
      action_id: 42,
      effect: { outcome: 'unknown', retry_safe: false },
    });
  });

  const result = await core.run('progress', {});
  assert.equal(result.status, 'partial');
  assert.equal(result.reason, 'timeout');
  assert.equal(result.effect.decision.type, 'outcome_unknown');
  assert.equal(result.effect.decision.action_id, 42);
  assert.deepEqual(calls.map((call) => call.action), ['observe', 'advance']);
});

test('playthrough persists structured records and keeps named campaigns isolated', async () => {
  const core = new BridgeCore();
  const defaultStarted = await core.run('playthrough', {
    action: 'start',
    game: 'Campaign Test',
    campaign_id: 'default',
    goal: 'Default campaign objective',
  });
  assert.equal(defaultStarted.ok, true);

  const started = await core.run('playthrough', {
    action: 'start',
    game: 'Campaign Test',
    campaign_id: 'main',
    goal: 'Complete the main story',
  });
  assert.equal(started.ok, true);
  assert.equal(started.effect.campaign.goal.description, 'Complete the main story');

  await core.run('playthrough', {
    action: 'update',
    game: 'Campaign Test',
    campaign_id: 'main',
    patch: {
      next_step: 'Find the north gate key',
      objectives: [{ id: 'key', status: 'active' }],
    },
  });
  const appended = await core.run('playthrough', {
    action: 'append',
    game: 'Campaign Test',
    campaign_id: 'main',
    collection: 'rules',
    entry: { id: 'gate-key', statement: 'The north gate requires the old key.', status: 'verified' },
  });
  assert.equal(appended.effect.campaign.knowledge.rules.length, 1);

  const side = await core.run('playthrough', {
    action: 'start',
    game: 'Campaign Test',
    campaign_id: 'side',
    goal: 'Complete the optional arena',
  });
  assert.equal(side.ok, true);
  assert.equal(core.notes.get('Campaign Test', 'objective').value, 'Default campaign objective');

  const resumed = await core.run('playthrough', {
    action: 'resume',
    game: 'Campaign Test',
    campaign_id: 'main',
  });
  assert.equal(resumed.effect.found, true);
  assert.equal(resumed.effect.campaign.next_step, 'Find the north gate key');
  assert.equal(resumed.effect.campaign.knowledge.rules[0].id, 'gate-key');
  assert.equal(resumed.effect.live_warning, 'game_not_connected');

  const rejectedReset = await core.run('playthrough', {
    action: 'reset',
    game: 'Campaign Test',
    campaign_id: 'main',
  });
  assert.equal(rejectedReset.reason, 'confirmation_required');

  const reset = await core.run('playthrough', {
    action: 'reset',
    game: 'Campaign Test',
    campaign_id: 'main',
    confirm: true,
  });
  assert.equal(reset.effect.found, false);
});
