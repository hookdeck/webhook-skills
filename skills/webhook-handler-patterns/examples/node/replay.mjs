import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { packingList, reportJob } from './report.mjs';

// Synthetic deliveries from a warehouse when a batch closes.
const event = {
  id: 'evt-42',
  batch: 'B7',
  picks: [
    { sku: 'mug', units: 2 },
    { sku: 'bowl', units: 4 },
    { sku: 'mug', units: 1 },
  ],
};
const first = reportJob({ deliveryId: 'attempt-1', event });
const retry = reportJob({
  deliveryId: 'attempt-2',
  event: { ...event, picks: event.picks.map(({ sku, units }) => ({ units, sku })) },
});
const changed = reportJob({ deliveryId: 'attempt-3', event: { ...event, batch: 'B8' } });
const expected = { batch: 'B7', totals: { mug: 3, bowl: 4 } };

// Each command runs in a new process. Only the optional exercise uses this.
function worker(action, job) {
  const args = ['first-job/worker.mjs', action];
  if (job) args.push(job.id);
  return JSON.parse(execFileSync(process.execPath, args, {
    cwd: import.meta.dirname,
    input: job?.input,
    encoding: 'utf8',
  }));
}

switch (process.argv[2]) {
  case 'test':
    assert.equal(first.id, 'evt-42');
    assert.deepEqual(retry, first);
    assert.notEqual(reportJob({ event: { ...event, id: 'evt-43' } }).id, first.id);
    assert.equal(changed.id, first.id);
    assert.notEqual(changed.input, first.input);
    assert.deepEqual(packingList(JSON.parse(first.input)), expected);
    console.log('Both deliveries produce the same job. Packing list matches.');
    break;

  case 'save': {
    const pending = { id: first.id, status: 'pending' };
    assert.deepEqual(worker('request', first), pending);
    assert.deepEqual(worker('request', retry), pending);
    assert.deepEqual(worker('summary'), { pending: 1, completed: 0 });
    console.log('Two deliveries, one pending job.');
    break;
  }

  case 'work':
    assert.equal(worker('work-checked', first).status, 'succeeded');
    console.log('Packing list saved.');
    break;

  case 'check': {
    // A different batch with the same ID must not retrieve the original report.
    assert.deepEqual(worker('confirm', changed), { id: first.id, status: 'conflict' });
    const result = worker('result-checked', retry);
    assert.deepEqual(result, expected);
    assert.deepEqual(worker('summary'), { pending: 0, completed: 1 });
    console.log(JSON.stringify(result));
    break;
  }

  case 'late': {
    const completed = worker('confirm', first);
    assert.equal(completed.status, 'succeeded');
    assert.deepEqual(worker('request', retry), completed);
    assert.deepEqual(worker('summary'), { pending: 0, completed: 1 });
    assert.deepEqual(worker('result-checked', retry), expected);
    console.log('Already complete. The receipt matches.');
    break;
  }

  default:
    throw new Error('Use test, save, work, check or late.');
}
