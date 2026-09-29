import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const [rawPath, joinedPath, outputPath] = process.argv.slice(2);
const raw = readFileSync(rawPath);
const trace = JSON.parse(raw);
const joined = JSON.parse(readFileSync(joinedPath, 'utf8'));
const sha256 = createHash('sha256').update(raw).digest('hex');
if (sha256 !== joined.traceSha256) throw Error('Trace changed');
const target = joined.results.filter(x => x.nativeTask.duration >= 100);
if (target.length !== 1 || target[0].containerCount !== 1) throw Error('Expected one unique target');
const result = target[0];
const anchor = joined.marks[0].matches[0];
const main = trace.traceEvents.filter(e => e.pid === anchor.pid && e.tid === anchor.tid);
const task = main.find(e => e.name === 'RunTask' && e.ph === 'X' && e.ts <= result.startUs + 1000 && e.ts + e.dur >= result.endUs - 1000);
const controllers = main.filter(e => e.name === 'ThreadControllerImpl::RunTask' && e.ph === 'X' && e.ts >= task.ts && e.ts + e.dur <= task.ts + task.dur);
if (controllers.length !== 1) throw Error('Expected one controller');
const tailStartUs = controllers[0].ts + controllers[0].dur;
const taskEndUs = task.ts + task.dur;
const overlaps = (e, start, end) => Number.isFinite(e.ts) && e.ts <= end && (e.ph === 'X' ? e.ts + (e.dur || 0) >= start : e.ts >= start);
const clean = value => {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, clean(v)]));
  if (typeof value === 'string') return value.replace(/https?:\/\/[^\s"<>]+/g, url => url.split('?')[0].replace(/127\.0\.0\.1:\d+/, '127.0.0.1:<preview>'));
  return value;
};
const fullTaskEvents = main.filter(e => overlaps(e, task.ts, taskEndUs));
const tailEvents = main.filter(e => overlaps(e, tailStartUs, Math.max(taskEndUs, result.endUs)));
const names = entries => Object.fromEntries([...new Set(entries.map(e => e.name))].sort().map(name => [name, entries.filter(e => e.name === name).length]));
const threadPairs = [];
const stack = [];
for (const e of main) {
  if (e.ph === 'B') stack.push(e);
  if (e.ph === 'E' && stack.length) {
    const begin = stack.pop();
    if (begin.ts <= Math.max(taskEndUs, result.endUs) && e.ts >= task.ts) threadPairs.push({ begin, end: e });
  }
}
const output = {
  rawPath, sha256, joinedPath,
  method: 'Complete same-PID/TID extraction, with no top-N truncation. Includes every timestamped event overlapping the entire parent task, every event overlapping the controller-end/native-longtask tail, and synchronous B/E pairs spanning the interval. X events beginning before the boundary are included if they overlap. Raw arguments are preserved except local URL port/query sanitization. Wall-minus-thread gaps are not used for attribution; an earlier capture showed thread clock inconsistencies. Native task alignment uses a 1 ms tolerance; the measured calibration drift is recorded in clocks.calibrationDriftUs. Boundaries are approximate.',
  pid: anchor.pid, tid: anchor.tid, nativeTask: result.nativeTask,
  clocks: { calibrationDriftUs: joined.driftUs, nativeStartUs: result.startUs, nativeEndUs: result.endUs, parentStartUs: task.ts, parentEndUs: taskEndUs, tailStartUs },
  parent: task, controller: controllers[0],
  allTraceCategories: [...new Set(trace.traceEvents.flatMap(e => (e.cat || '').split(',')))].sort(),
  fullTaskCount: fullTaskEvents.length, fullTaskNames: names(fullTaskEvents),
  tailCount: tailEvents.length, tailNames: names(tailEvents),
  fullTaskEvents, tailEvents, synchronousSpanningPairs: threadPairs,
  metadata: trace.traceEvents.filter(e => e.ph === 'M' && e.pid === anchor.pid),
};
writeFileSync(outputPath, JSON.stringify(clean(output), null, 2) + '\n');
console.log(JSON.stringify({ outputPath, sha256, clocks: output.clocks, fullTaskCount: output.fullTaskCount, tailCount: output.tailCount, tailNames: output.tailNames, pairs: threadPairs.length, categories: output.allTraceCategories }));
