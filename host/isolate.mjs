// Run the feed parsers (src/items.mjs) outside the process that serves the site.
//
// The parsers work through text we do not control with regular expressions, and a
// badly formed page can make some of them take minutes or use a great deal of
// memory. So each job runs in its own short-lived Node process with a time limit
// and a heap limit. A job that overruns is killed and its source is reported as
// failed, exactly like a fetch that failed: the feed keeps what that source had,
// and every other source carries on.
//
// A process, not a worker thread: a thread's heap limit does not hold while
// JSON.parse is allocating, and when it gives way it takes the whole process down.
// Node only; pass the result to collect() as `parse`.

import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PARSER = fileURLToPath(new URL('./parser.mjs', import.meta.url));

export function isolatedParse({ timeoutMs = 15000, heapMb = 160, atOnce = 2 } = {}) {
  let running = 0;
  const waiting = [];
  const next = () => { if (running < atOnce && waiting.length) { running++; waiting.shift()(); } };
  const turn = () => new Promise((go) => { waiting.push(go); next(); });

  return async function parse(job, args) {
    await turn();   // the clock starts when the job does, not while it queues
    try {
      return await new Promise((resolve, reject) => {
        const child = fork(PARSER, [], {
          execArgv: [`--max-old-space-size=${heapMb}`],
          serialization: 'advanced',
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          env: {},
        });
        const timer = setTimeout(() => {
          reject(new Error(`parsing took longer than ${Math.round(timeoutMs / 1000)} seconds`));
          child.kill('SIGKILL');
        }, timeoutMs);
        child.once('message', (m) => (m.ok ? resolve(m.value) : reject(new Error(m.error))));
        child.once('error', (e) => reject(new Error(`parser could not run: ${e?.message || e}`)));
        child.once('exit', (code, signal) => {
          clearTimeout(timer);
          const why = code === 134 || signal === 'SIGABRT' ? 'out of memory' : signal ? `stopped by ${signal}` : `exit code ${code}`;
          reject(new Error(code === 0 ? 'parser ended without an answer' : `parser stopped (${why})`));
        });
        child.send({ job, args }, (e) => { if (e) reject(new Error(`parser could not be given its job: ${e.message}`)); });
      });
    } finally { running--; next(); }
  };
}
