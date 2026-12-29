// One parse job, in a process of its own started by isolate.mjs. It answers once and ends.
import { JOBS } from '../src/items.mjs';

process.once('message', ({ job, args }) => {
  let answer;
  try {
    const run = JOBS[job];
    if (!run) throw new Error(`unknown job ${job}`);
    answer = { ok: true, value: run(...args) };
  } catch (e) {
    answer = { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
  process.send(answer, () => process.exit(0));
});
