'use strict';

// Executes the real post-poll NSIS statements with deterministic register/input
// states. No NSIS executable, installer, process, registry or app is started.
// The small interpreter rejects unsupported syntax instead of ignoring it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const script = fs.readFileSync(path.join(__dirname, '..', 'assets', 'installer.nsh'), 'utf8');
const macro = script.match(/!macro customCheckAppRunning\r?\n([\s\S]*?)!macroend/)[1];
const loopEnds = [...macro.matchAll(/^\s*\$\{Loop\}\s*$/gm)];
assert.equal(loopEnds.length, 1, 'one cooperative-exit poll determines the observed process status');
const beforeEnd = macro.slice(0, loopEnds[0].index);
assert.match(beforeEnd, /!insertmacro FIND_PROCESS "\$\{APP_EXECUTABLE_FILENAME\}" \$R0/);
assert.match(beforeEnd, /\$\{If\} \$R0 != 0\s+\$\{OrIf\} \$R3 >= 45/);
const lines = macro.slice(loopEnds[0].index + loopEnds[0][0].length)
  .split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith(';'));

function parseBlock(start) {
  const nodes = [];
  let cursor = start;
  while (cursor < lines.length) {
    const line = lines[cursor++];
    if (line === '${Else}' || line === '${EndIf}') return { nodes, cursor, stop: line };
    const branch = line.match(/^\$\{If\} (.+)$/);
    if (branch) {
      const yes = parseBlock(cursor); cursor = yes.cursor;
      let no = { nodes: [], stop: yes.stop };
      if (yes.stop === '${Else}') { no = parseBlock(cursor); cursor = no.cursor; }
      assert.equal(no.stop, '${EndIf}', 'the real NSIS branch must be balanced');
      nodes.push({ type: 'if', condition: branch[1], yes: yes.nodes, no: no.nodes });
      continue;
    }
    let match = line.match(/^StrCpy (\$\w+) "([^"]*)"$/);
    if (match) { nodes.push({ type: 'assign', register: match[1], value: match[2] }); continue; }
    if (line === 'Call mawallSetText') { nodes.push({ type: 'ui' }); continue; }
    match = line.match(/^SetErrorLevel (\d+)$/);
    if (match) { nodes.push({ type: 'exit-code', value: Number(match[1]) }); continue; }
    if (line === 'Quit') { nodes.push({ type: 'quit' }); continue; }
    match = line.match(/^MessageBox (\S+) "([^"]*)" IDRETRY (\w+)$/);
    if (match) { nodes.push({ type: 'dialog', flags: match[1], message: match[2], retry: match[3] }); continue; }
    assert.fail(`Unsupported post-poll NSIS statement: ${line}`);
  }
  return { nodes, cursor, stop: null };
}

const parsed = parseBlock(0);
assert.equal(parsed.stop, '${Else}', 'stop at the enclosing legacy/manual-close branch');
const program = parsed.nodes;
// This real display function does not save/restore R0: displaying it must not
// be confused with retaining the earlier numeric process result.
const displayFunction = script.match(/Function mawallSetText\r?\n([\s\S]*?)FunctionEnd/)[1];
assert.match(displayFunction, /SendMessage \$mawallHeadline \$\{WM_SETTEXT\} 0 "STR:\$R0"/);
assert.doesNotMatch(displayFunction, /(?:StrCpy|Pop) \$R0\b/);

function simulate(nodes, { processResult = '0', mode = 'update', silent = false, answer = 'cancel' } = {}) {
  const state = { registers: { $R0: String(processResult), $R1: '', $R2: '', $mawallMode: mode, $mawallPrevious: '0.1.0-beta.4' },
    silent, answer, ui: [], dialogs: [], exitCode: null, outcome: 'continue-installation' };
  const value = text => text.replace(/\$\w+/g, key => state.registers[key] ?? key);
  function condition(expression) {
    if (expression === '${Silent}') return state.silent;
    const comparison = expression.match(/^(\$\w+) (==|!=) (?:"([^"]*)"|(\S+))$/);
    assert.ok(comparison, `Unsupported NSIS condition: ${expression}`);
    // LogicLib ==/!= use StrCmp: text such as "Atualizando" is not numeric 0.
    const equal = String(state.registers[comparison[1]] ?? '') === value(comparison[3] ?? comparison[4]);
    return comparison[2] === '==' ? equal : !equal;
  }
  function execute(statements) {
    for (const node of statements) {
      if (node.type === 'if') { if (execute(condition(node.condition) ? node.yes : node.no)) return true; }
      else if (node.type === 'assign') state.registers[node.register] = value(node.value);
      else if (node.type === 'ui') state.ui.push({ headline: state.registers.$R0, detail: state.registers.$R1 });
      else if (node.type === 'exit-code') state.exitCode = node.value;
      else if (node.type === 'quit') { state.outcome = 'quit'; return true; }
      else if (node.type === 'dialog') {
        state.dialogs.push({ flags: node.flags, message: value(node.message) });
        if (state.answer === 'retry') { state.outcome = `goto:${node.retry}`; return true; }
      } else assert.fail(`Unknown instruction: ${node.type}`);
    }
    return false;
  }
  execute(nodes);
  return state;
}

function assertRunningBlocked(result, { silent, answer = 'cancel' }) {
  assert.notEqual(result.outcome, 'continue-installation', 'a still-running app must block file replacement');
  assert.equal(result.ui.length, 0, 'keep the closing state; do not announce file replacement while the app is alive');
  if (silent) {
    assert.equal(result.outcome, 'quit');
    assert.equal(result.exitCode, 2);
    assert.equal(result.dialogs.length, 0);
  } else {
    assert.equal(result.dialogs.length, 1);
    assert.match(result.dialogs[0].flags, /MB_RETRYCANCEL/);
    assert.match(result.dialogs[0].message, /ainda está aberto/);
    assert.equal(result.outcome, answer === 'retry' ? 'goto:mawall_running_check' : 'quit');
  }
}

for (const mode of ['update', 'same']) {
  for (const answer of ['cancel', 'retry']) test(`${mode}: app still open after timeout, interactive ${answer} cannot continue installation`, () => {
    assertRunningBlocked(simulate(program, { mode, answer }), { silent: false, answer });
  });
  test(`${mode}: silent update refuses a still-running app with exit 2`, () => {
    assertRunningBlocked(simulate(program, { mode, silent: true }), { silent: true });
  });
  for (const processResult of ['1', '603']) test(`${mode}: non-zero process result ${processResult} preserves the current continuation contract`, () => {
    const result = simulate(program, { mode, processResult });
    assert.equal(result.outcome, 'continue-installation');
    assert.equal(result.dialogs.length, 0);
    assert.equal(result.exitCode, null);
    assert.equal(result.ui.length, 1);
    assert.equal(result.ui[0].headline, mode === 'update' ? 'Atualizando o MaWall' : 'Instalando o MaWall');
  });
}

test('the behavior oracle rejects moving the real safety guard below the display assignments', () => {
  const guard = program.find(node => node.type === 'if' && node.condition === '$R0 == 0');
  assert.ok(guard, 'real running-status branch was found');
  const regressed = [...program.filter(node => node !== guard), guard];
  const result = simulate(regressed, { mode: 'update' });
  assert.equal(result.outcome, 'continue-installation', 'this reordering reproduces the original register-clobber defect');
  assert.throws(() => assertRunningBlocked(result, { silent: false }), /still-running app/);
});
