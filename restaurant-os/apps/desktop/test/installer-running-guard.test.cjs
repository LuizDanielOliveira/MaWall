'use strict';

// Executes real post-poll and final NSIS guards through a closed grammar.
// The separate Windows/NSIS proof tests the native interpreter and process I/O.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname, '..', 'assets', 'installer.nsh'), 'utf8');
const macro = script.match(/!macro customCheckAppRunning\r?\n([\s\S]*?)!macroend/)[1];
const loops = [...macro.matchAll(/^\s*\$\{Loop\}\s*$/gm)];
assert.equal(loops.length, 1);
const beforeEnd = macro.slice(0, loops[0].index);
assert.equal((beforeEnd.match(/Call mawallFindRunningProcess/g) || []).length, 2);
assert.match(beforeEnd, /\$\{If\} \$mawallProcessResult != 0\s+\$\{OrIf\} \$R3 >= 45/);
assert.match(beforeEnd, /Exec '"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}" \$\{MAWALL_QUIT_ARGUMENT\}'/);
assert.doesNotMatch(macro, /FIND_PROCESS|IS_POWERSHELL_AVAILABLE|KILL_PROCESS|Stop-Process|taskkill/);
const clean = source => source.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith(';'));

function parseBlock(lines, start = 0) {
  const nodes = [];
  let cursor = start;
  while (cursor < lines.length) {
    const line = lines[cursor++];
    if (line === '${Else}' || line === '${EndIf}') return { nodes, cursor, stop: line };
    const branch = line.match(/^\$\{If\} (.+)$/);
    if (branch) {
      const yes = parseBlock(lines, cursor); cursor = yes.cursor;
      let no = { nodes: [], stop: yes.stop };
      if (yes.stop === '${Else}') { no = parseBlock(lines, cursor); cursor = no.cursor; }
      assert.equal(no.stop, '${EndIf}');
      nodes.push({ type: 'if', condition: branch[1], yes: yes.nodes, no: no.nodes }); continue;
    }
    let match = line.match(/^StrCpy (\$\w+) "([^"]*)"$/);
    if (match) { nodes.push({ type: 'assign', register: match[1], value: match[2] }); continue; }
    if (line === 'Call mawallSetText') { nodes.push({ type: 'ui' }); continue; }
    if (line === 'Call mawallCheckDeviceState') { nodes.push({ type: 'device-gate' }); continue; }
    match = line.match(/^SetErrorLevel (\d+)$/);
    if (match) { nodes.push({ type: 'exit-code', value: Number(match[1]) }); continue; }
    if (line === 'Quit') { nodes.push({ type: 'quit' }); continue; }
    match = line.match(/^MessageBox (\S+) "([^"]*)" IDRETRY (\w+)$/);
    if (match) { nodes.push({ type: 'dialog', flags: match[1], message: match[2], retry: match[3] }); continue; }
    match = line.match(/^Goto (\w+)$/);
    if (match) { nodes.push({ type: 'goto', label: match[1] }); continue; }
    match = line.match(/^(\w+):$/);
    if (match) { nodes.push({ type: 'label', label: match[1] }); continue; }
    assert.fail(`Unsupported NSIS statement: ${line}`);
  }
  return { nodes, cursor, stop: null };
}

const parsed = parseBlock(clean(macro.slice(loops[0].index + loops[0][0].length)));
assert.equal(parsed.stop, '${Else}', 'stop before the legacy/manual-close branch');
const gateStart = macro.indexOf('; This is the only continuation path:');
assert.ok(gateStart > loops[0].index);
const tail = parseBlock(clean(macro.slice(gateStart)));
assert.equal(tail.stop, null);
const program = [...parsed.nodes, ...tail.nodes];
const display = script.match(/Function mawallSetText\r?\n([\s\S]*?)FunctionEnd/)[1];
assert.match(display, /SendMessage \$mawallHeadline \$\{WM_SETTEXT\} 0 "STR:\$R0"/);
assert.doesNotMatch(display, /(?:StrCpy|Pop) \$mawallProcessResult\b/);

function simulate(nodes, { processResult = '0', mode = 'update', silent = false, answer = 'cancel', deviceClear = true } = {}) {
  const state = { registers: { $mawallProcessResult: String(processResult), $R0: 'Fechando o MaWall', $R1: '', $R2: '', $mawallMode: mode, $mawallPrevious: '0.1.0-beta.4' },
    silent, answer, ui: [], dialogs: [], exitCode: null, outcome: 'continue-installation' };
  const value = text => text.replace(/\$\w+/g, key => state.registers[key] ?? key);
  function condition(expression) {
    if (expression === '${Silent}') return state.silent;
    const comparison = expression.match(/^(\$\w+) (==|!=) (?:"([^"]*)"|(\S+))$/);
    assert.ok(comparison, `Unsupported NSIS condition: ${expression}`);
    const equal = String(state.registers[comparison[1]] ?? '') === value(comparison[3] ?? comparison[4]);
    return comparison[2] === '==' ? equal : !equal;
  }
  function execute(statements) {
    for (const node of statements) {
      if (node.type === 'if') { const flow = execute(condition(node.condition) ? node.yes : node.no); if (flow) return flow; }
      else if (node.type === 'assign') state.registers[node.register] = value(node.value);
      else if (node.type === 'ui') state.ui.push({ headline: state.registers.$R0, detail: state.registers.$R1 });
      else if (node.type === 'device-gate') { if (!deviceClear) { state.outcome = 'quit'; return { stop: true }; } }
      else if (node.type === 'exit-code') state.exitCode = node.value;
      else if (node.type === 'quit') { state.outcome = 'quit'; return { stop: true }; }
      else if (node.type === 'goto') return { goto: node.label };
      else if (node.type === 'label') continue;
      else if (node.type === 'dialog') {
        state.dialogs.push({ flags: node.flags, message: value(node.message) });
        if (state.answer === 'retry') return { goto: node.retry };
      } else assert.fail(`Unknown instruction: ${node.type}`);
    }
    return null;
  }
  let remaining = nodes;
  for (let jumps = 0; jumps < 8; jumps++) {
    const flow = execute(remaining);
    if (!flow || flow.stop) return state;
    if (flow.goto === 'mawall_running_check') { state.outcome = `goto:${flow.goto}`; return state; }
    const index = nodes.findIndex(node => node.type === 'label' && node.label === flow.goto);
    assert.ok(index >= 0, `Unknown label: ${flow.goto}`);
    remaining = nodes.slice(index + 1);
  }
  assert.fail('Unexpected lookup control-flow cycle');
}

function assertBlocked(result, { silent, answer = 'cancel', lookupError = false }) {
  assert.notEqual(result.outcome, 'continue-installation', 'unknown or running process must block file replacement');
  assert.equal(result.ui.length, 0, 'do not announce replacement before safe absence');
  if (silent) { assert.equal(result.outcome, 'quit'); assert.equal(result.exitCode, 2); assert.equal(result.dialogs.length, 0); }
  else {
    assert.equal(result.dialogs.length, 1); assert.match(result.dialogs[0].flags, /MB_RETRYCANCEL/);
    assert.match(result.dialogs[0].message, lookupError ? /Não foi possível verificar/ : /ainda está aberto/);
    if (lookupError) assert.equal(result.dialogs[0].message.split('$\\r$\\n').length, 2, 'lookup error has exactly two lines');
    assert.equal(result.outcome, answer === 'retry' ? 'goto:mawall_running_check' : 'quit');
  }
}

for (const mode of ['update', 'same']) {
  for (const answer of ['cancel', 'retry']) test(`${mode}: running process preserves cooperative interactive ${answer}`, () => {
    assertBlocked(simulate(program, { mode, answer }), { silent: false, answer });
  });
  test(`${mode}: running process refuses silent replacement with exit 2`, () => {
    assertBlocked(simulate(program, { mode, silent: true }), { silent: true });
  });
  test(`${mode}: only certified absence continues, independently of UI registers`, () => {
    const result = simulate(program, { mode, processResult: '1' });
    assert.equal(result.outcome, 'continue-installation'); assert.equal(result.dialogs.length, 0);
    assert.equal(result.registers.$mawallProcessResult, '1'); assert.equal(result.ui.length, 1);
    assert.equal(result.ui[0].headline, mode === 'update' ? 'Atualizando o MaWall' : 'Instalando o MaWall');
  });
  for (const result of ['2', '603', 'error', 'timeout', '']) test(`${mode}: failed polling lookup ${JSON.stringify(result)} cannot continue`, () => {
    for (const silent of [false, true]) for (const answer of ['cancel', 'retry']) {
      assertBlocked(simulate(program, { mode, processResult: result, silent, answer }), { silent, answer, lookupError: true });
    }
  });
}

test('initial lookup failure reaches the same final refusal and only 1 passes', () => {
  assert.equal(simulate(tail.nodes, { processResult: '1' }).outcome, 'continue-installation');
  for (const result of ['2', '603', 'error', 'timeout', '']) {
    assertBlocked(simulate(tail.nodes, { processResult: result, silent: true }), { silent: true, lookupError: true });
  }
});

test('even a certified process absence still requires the durable device gate', () => {
  assert.equal(simulate(tail.nodes, { processResult: '1', deviceClear: false }).outcome, 'quit');
});

test('moving the real running guard after UI text is still rejected even with the dedicated result', () => {
  const guard = parsed.nodes.find(node => node.type === 'if' && node.condition === '$mawallProcessResult == 0');
  assert.ok(guard);
  const regressed = [...parsed.nodes.filter(node => node !== guard), guard, ...tail.nodes];
  const result = simulate(regressed);
  assert.equal(result.outcome, 'quit', 'dedicated result survives text writes, unlike the original R0 bug');
  assert.throws(() => assertBlocked(result, { silent: false }), /announce replacement/);
});
