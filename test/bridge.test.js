import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { WebSocket } from 'ws';

process.env.MV_AI_BRIDGE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-ai-bridge-test-'));

const { BridgeCore } = await import('../dist/core.js');
const { startServer } = await import('../dist/http.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

const TOKEN = 'test-token';

const STATE = {
  tick: 10,
  scene: 'map',
  settled: true,
  map: { id: 1, name: 'Test Map', width: 20, height: 20 },
  player: { x: 5, y: 5, direction: 2, moving: false, transferring: false },
  message: null,
  choices: null,
  battle: null,
  party: { gold: 100, members: [] },
};

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function envelope(action, status, extra = {}) {
  return {
    ok: status !== 'error',
    status,
    action,
    effect: null,
    interrupted_by: null,
    reason: null,
    tick: STATE.tick,
    state: STATE,
    new_log: [],
    warnings: [],
    ...extra,
  };
}

function openGame(port, { title = 'Mock Game', slowWalk = 300 } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/game?token=${TOKEN}`);
    ws.once('error', reject);
    ws.once('open', () => {
      ws.send(JSON.stringify({ t: 'hello', proto: 1, game: { title, rpgmaker: '1.6.1' } }));
      ws.send(JSON.stringify({ t: 'state', state: STATE }));
      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.t !== 'cmd') return;
        const reply = (result) =>
          ws.send(JSON.stringify({ t: 'reply', id: msg.id, result: { ...envelope(msg.action, result.status || 'done'), ...result } }));
        if (msg.action === 'observe') {
          reply({ status: 'done', effect: { scene: 'map', events: [] } });
        } else if (msg.action === 'walk') {
          setTimeout(() => reply({ status: 'interrupted', interrupted_by: 'message', effect: { steps_done: 2 } }), slowWalk);
        } else if (msg.action === 'go_to') {
          reply({ status: 'done', effect: { to: { x: msg.args.x, y: msg.args.y } } });
        } else {
          reply({ status: 'done', effect: { echoed: msg.args } });
        }
      });
      resolve(ws);
    });
  });
}

function openProgressGame(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/game?token=${TOKEN}`);
    let currentState = {
      ...STATE,
      settled: false,
      message: {
        active: true,
        text: 'The gate opens.',
        waiting_for: 'ok',
        choices: null,
        index: null,
        speaker: 'Guard',
      },
    };
    ws.once('error', reject);
    ws.once('open', () => {
      ws.send(JSON.stringify({ t: 'hello', proto: 1, game: { title: 'Progress Test', rpgmaker: '1.6.1' } }));
      ws.send(JSON.stringify({ t: 'state', state: currentState }));
      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.t !== 'cmd') return;
        const reply = (result = {}) => ws.send(JSON.stringify({
          t: 'reply',
          id: msg.id,
          result: {
            ok: true,
            status: 'done',
            action: msg.action,
            effect: null,
            interrupted_by: null,
            reason: null,
            tick: currentState.tick,
            state: currentState,
            new_log: [],
            warnings: [],
            ...result,
          },
        }));
        if (msg.action === 'observe') {
          reply({ state: currentState, effect: { scene: currentState.scene } });
        } else if (msg.action === 'advance') {
          currentState = {
            ...STATE,
            settled: false,
            tick: STATE.tick + 1,
            message: {
              active: true,
              text: 'Choose a path.',
              waiting_for: 'choice',
              choices: ['North', 'South'],
              index: 0,
              speaker: null,
            },
            choices: { visible: true, index: 0, items: ['North', 'South'] },
          };
          reply({
            state: currentState,
            effect: { pages: ['The gate opens.'], advanced_text: [], stop: 'choice', choices: ['North', 'South'] },
          });
        } else {
          reply({ effect: { echoed: msg.args } });
        }
      });
      resolve(ws);
    });
  });
}

async function connectMcp(url, token = TOKEN) {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: 'mv-ai-bridge-test', version: '0.0.0' });
  await client.connect(transport);
  return client;
}

const port = await freePort();
const core = new BridgeCore();
const server = await startServer({ host: '127.0.0.1', port, token: TOKEN, core });

after(async () => {
  await server.close();
});

test('exposes the 21 gameplay tools', async () => {
  const client = await connectMcp(server.url);
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'advance', 'back', 'battle', 'checkpoint', 'game_data', 'go_to', 'input', 'interact', 'list_events',
    'log', 'look', 'manage', 'note', 'observe', 'playthrough', 'progress', 'select', 'talk_to', 'title', 'wait', 'walk',
  ]);
  const battle = tools.find((tool) => tool.name === 'battle');
  assert.match(battle.description, /committed.*not.*resolved/i);
  await client.close();
});

test('progress advances ordinary dialogue and stops at the next choice', async () => {
  const game = await openProgressGame(port);
  const client = await connectMcp(server.url);

  const res = await client.callTool({ name: 'progress', arguments: { max_wait_ms: 500 } });
  assert.equal(res.isError, false);
  assert.equal(res.structuredContent.action, 'progress');
  assert.equal(res.structuredContent.status, 'done');
  assert.equal(res.structuredContent.effect.decision.type, 'choice_required');
  assert.equal(res.structuredContent.effect.decision.next_tool, 'select');
  assert.deepEqual(res.structuredContent.effect.pages, ['The gate opens.']);
  assert.deepEqual(res.structuredContent.state.choices.items, ['North', 'South']);

  await client.close();
  game.close();
  await wait(100);
});

test('progress stops on a settled map instead of choosing a movement action', async () => {
  const game = await openGame(port);
  const client = await connectMcp(server.url);

  const res = await client.callTool({ name: 'progress', arguments: {} });
  assert.equal(res.isError, false);
  assert.equal(res.structuredContent.effect.decision.type, 'map_action_required');
  assert.equal(res.structuredContent.effect.decision.next_tool, 'observe');

  await client.close();
  game.close();
  await wait(100);
});

test('playthrough stores and resumes structured campaign knowledge', async () => {
  const client = await connectMcp(server.url);
  const started = await client.callTool({
    name: 'playthrough',
    arguments: {
      action: 'start',
      game: 'Campaign Test',
      campaign_id: 'main',
      goal: 'Complete the main story',
    },
  });
  assert.equal(started.isError, false);
  assert.equal(started.structuredContent.effect.campaign.goal.description, 'Complete the main story');

  const updated = await client.callTool({
    name: 'playthrough',
    arguments: {
      action: 'update',
      game: 'Campaign Test',
      campaign_id: 'main',
      patch: { next_step: 'Find the north gate key', objectives: [{ id: 'key', status: 'active' }] },
    },
  });
  assert.equal(updated.isError, false);
  assert.equal(updated.structuredContent.effect.campaign.next_step, 'Find the north gate key');

  const appended = await client.callTool({
    name: 'playthrough',
    arguments: {
      action: 'append',
      game: 'Campaign Test',
      campaign_id: 'main',
      collection: 'rules',
      entry: { id: 'gate-key', statement: 'The north gate requires the old key.', status: 'verified', evidence: ['event:8/page:1'] },
    },
  });
  assert.equal(appended.isError, false);
  assert.equal(appended.structuredContent.effect.campaign.knowledge.rules.length, 1);

  const resumed = await client.callTool({
    name: 'playthrough',
    arguments: { action: 'resume', game: 'Campaign Test', campaign_id: 'main' },
  });
  assert.equal(resumed.isError, false);
  assert.equal(resumed.structuredContent.effect.found, true);
  assert.equal(resumed.structuredContent.effect.campaign.next_step, 'Find the north gate key');
  assert.equal(resumed.structuredContent.effect.campaign.knowledge.rules[0].id, 'gate-key');

  const resetWithoutConfirmation = await client.callTool({
    name: 'playthrough',
    arguments: { action: 'reset', game: 'Campaign Test', campaign_id: 'main' },
  });
  assert.equal(resetWithoutConfirmation.structuredContent.reason, 'confirmation_required');

  await client.close();
});

test('reports a clear error when no game is connected', async () => {
  const client = await connectMcp(server.url);
  const res = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(res.isError, true);
  assert.equal(res.structuredContent.reason, 'game_not_connected');
  await client.close();
});

test('forwards commands to the game and surfaces interruptions', async () => {
  const game = await openGame(port);
  const client = await connectMcp(server.url);

  const observed = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(observed.isError, false);
  assert.equal(observed.structuredContent.status, 'done');
  assert.equal(observed.structuredContent.effect.scene, 'map');

  const walked = await client.callTool({ name: 'walk', arguments: { direction: 'down', steps: 3 } });
  assert.equal(walked.isError, false);
  assert.equal(walked.structuredContent.status, 'interrupted');
  assert.equal(walked.structuredContent.interrupted_by, 'message');
  assert.equal(walked.structuredContent.state.player.x, 5);

  await client.close();
  game.close();
});

test('a second write waits for the first and returns busy', async () => {
  const game = await openGame(port);
  const client = await connectMcp(server.url);

  const walking = client.callTool({ name: 'walk', arguments: { direction: 'up', steps: 1 } });
  await new Promise((r) => setTimeout(r, 50));
  const second = await client.callTool({ name: 'go_to', arguments: { x: 1, y: 1 } });
  assert.equal(second.isError, true);
  assert.equal(second.structuredContent.reason, 'busy');

  const first = await walking;
  assert.equal(first.structuredContent.status, 'interrupted');

  await client.close();
  game.close();
});

test('notes persist without a game', async () => {
  const client = await connectMcp(server.url);
  const set = await client.callTool({ name: 'note', arguments: { action: 'set', key: 'route', value: { next: 'north' } } });
  assert.equal(set.isError, false);
  const get = await client.callTool({ name: 'note', arguments: { action: 'get', key: 'route' } });
  assert.deepEqual(get.structuredContent.effect.entry.value, { next: 'north' });
  const list = await client.callTool({ name: 'note', arguments: { action: 'list' } });
  assert.ok(list.structuredContent.effect.notes.route);
  await client.close();
});

test('rejects requests without the bearer token', async () => {
  const response = await fetch(server.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(response.status, 401);
});

test('health endpoint reports the connected game', async () => {
  const game = await openGame(port, { title: 'Health Game' });
  await new Promise((r) => setTimeout(r, 100));
  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const body = await response.json();
  assert.equal(body.connected, true);
  assert.equal(body.game.title, 'Health Game');
  game.close();
  await new Promise((r) => setTimeout(r, 100));
});

test('health counts a game connection replaced by a newer one', async () => {
  const before = await (await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })).json();
  const first = await openGame(port, { title: 'First Game' });
  await wait(100);
  const second = await openGame(port, { title: 'Second Game' });
  await wait(150);
  const after = await (await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })).json();
  assert.equal(
    after.connection.replaced_connections,
    before.connection.replaced_connections + 1,
  );
  assert.equal(after.game.title, 'Second Game');
  first.close();
  second.close();
  await wait(100);
});

function tryGame(port, query = '') {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/game${query}`);
    ws.once('open', () => resolve({ opened: true, ws }));
    ws.once('unexpected-response', (_req, res) => {
      res.resume();
      resolve({ opened: false, status: res.statusCode });
    });
    ws.once('error', () => resolve({ opened: false, status: null }));
  });
}

test('rejects a game connection without the token', async () => {
  const result = await tryGame(port);
  assert.equal(result.opened, false);
  assert.equal(result.status, 401);
});

test('rejects a game connection with the wrong token', async () => {
  const result = await tryGame(port, '?token=not-the-token');
  assert.equal(result.opened, false);
  assert.equal(result.status, 401);
});

test('accepts the token as a query parameter or a bearer header', async () => {
  const viaQuery = await tryGame(port, `?token=${TOKEN}`);
  assert.equal(viaQuery.opened, true);
  viaQuery.ws.close();
  await new Promise((r) => setTimeout(r, 50));

  const viaHeader = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/game`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    ws.once('open', () => resolve({ opened: true, ws }));
    ws.once('error', () => resolve({ opened: false }));
  });
  assert.equal(viaHeader.opened, true);
  viaHeader.ws.close();
  await new Promise((r) => setTimeout(r, 50));
});

function openRawGame(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/game?token=${TOKEN}`);
    ws.once('error', reject);
    ws.once('open', () => resolve(ws));
  });
}

async function wait(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

test('a socket that has not sent hello is transport-only, not usable', async () => {
  const ws = await openRawGame(port);
  await wait(100);
  const client = await connectMcp(server.url);
  const res = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(res.isError, true);
  assert.equal(res.structuredContent.reason, 'game_not_ready');
  assert.equal(res.structuredContent.effect.connection.state, 'handshaking');
  await client.close();
  ws.close();
  await wait(100);
});

test('a protocol mismatch keeps the connection unusable and reports both versions', async () => {
  const ws = await openRawGame(port);
  const messages = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  ws.send(JSON.stringify({ t: 'hello', proto: 999, game: { title: 'Future Game' } }));
  await wait(100);
  assert.ok(messages.some((m) => m.t === 'error' && m.reason === 'protocol_mismatch' && m.got === 999));

  const client = await connectMcp(server.url);
  const res = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(res.structuredContent.reason, 'game_not_ready');
  const connection = res.structuredContent.effect.connection;
  assert.equal(connection.state, 'incompatible');
  assert.equal(connection.protocol.bridge, 1);
  assert.equal(connection.protocol.game, 999);
  assert.equal(connection.rejection.reason, 'protocol_mismatch');
  await client.close();
  ws.close();
  await wait(100);
});

test('a hello with a non-object game is rejected', async () => {
  const ws = await openRawGame(port);
  ws.send(JSON.stringify({ t: 'hello', proto: 1, game: 'not-an-object' }));
  await wait(100);
  const client = await connectMcp(server.url);
  const res = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(res.structuredContent.reason, 'game_not_ready');
  assert.equal(res.structuredContent.effect.connection.state, 'incompatible');
  assert.equal(res.structuredContent.effect.connection.rejection.reason, 'bad_hello');
  await client.close();
  ws.close();
  await wait(100);
});

test('a disconnect clears the previous game state', async () => {
  const game = await openGame(port, { title: 'Stale Game' });
  await wait(100);
  const client = await connectMcp(server.url);
  const first = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(first.structuredContent.state.map.name, 'Test Map');

  game.close();
  await wait(150);
  const health = await (await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })).json();
  assert.equal(health.connected, false);
  assert.equal(health.connection.state, 'disconnected');
  assert.equal(health.state, null);
  assert.deepEqual(health.game, {});

  const res = await client.callTool({ name: 'observe', arguments: {} });
  assert.equal(res.structuredContent.reason, 'game_not_connected');
  await client.close();
});

test('a timeout is reported as an unknown outcome, and a late reply is surfaced', async () => {
  const game = await openGame(port, { slowWalk: 1500 });
  const client = await connectMcp(server.url);

  const res = await client.callTool({ name: 'walk', arguments: { direction: 'down', steps: 2, timeout_ms: 1000 } });
  assert.equal(res.isError, true);
  assert.equal(res.structuredContent.reason, 'timeout');
  assert.equal(typeof res.structuredContent.action_id, 'number');
  assert.equal(res.structuredContent.effect.outcome, 'unknown');
  assert.equal(res.structuredContent.effect.retry_safe, false);
  assert.equal(res.structuredContent.effect.action_id, res.structuredContent.action_id);

  await wait(900);
  const observed = await client.callTool({ name: 'observe', arguments: {} });
  assert.ok(
    observed.structuredContent.warnings.some((w) => w.includes('finished after the bridge stopped waiting')),
    `expected a late-result warning, got ${JSON.stringify(observed.structuredContent.warnings)}`,
  );
  await client.close();
  game.close();
  await wait(100);
});

test('tool annotations reach the MCP client', async () => {
  const client = await connectMcp(server.url);
  const { tools } = await client.listTools();
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  assert.equal(byName.observe.annotations.readOnlyHint, true);
  assert.equal(byName.observe.annotations.idempotentHint, true);
  assert.equal(byName.game_data.annotations.readOnlyHint, true);
  assert.equal(byName.game_data.annotations.idempotentHint, true);
  assert.equal(byName.walk.annotations.readOnlyHint, false);
  assert.equal(byName.checkpoint.annotations.destructiveHint, true);
  assert.equal(byName.note.annotations.readOnlyHint, false);
  assert.equal(byName.progress.annotations.readOnlyHint, false);
  assert.equal(byName.playthrough.annotations.readOnlyHint, false);
  assert.equal(byName.playthrough.annotations.destructiveHint, true);
  await client.close();
});

test('an unauthenticated attempt cannot replace the connected game', async () => {
  const game = await openGame(port, { title: 'Real Game' });
  await new Promise((r) => setTimeout(r, 100));

  const intruder = await tryGame(port);
  assert.equal(intruder.opened, false);
  await new Promise((r) => setTimeout(r, 100));

  assert.equal(game.readyState, WebSocket.OPEN);
  const response = await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const body = await response.json();
  assert.equal(body.connected, true);
  assert.equal(body.game.title, 'Real Game');
  game.close();
  await new Promise((r) => setTimeout(r, 100));
});
