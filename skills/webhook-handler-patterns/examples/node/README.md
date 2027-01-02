# Two deliveries, one packing list

A warehouse closes a batch. The webhook handler saves a request for a
packing list and exits before the report runs. What if the sender missed
the response and delivered the same event again?

## Check the event identity

From this folder, run the synthetic example with Node.js. It needs no
install, network or webhook endpoint.

```sh
node replay.mjs test
```

In [report.mjs](report.mjs), `reportJob` uses the event ID as the job ID.
The two attempts in [replay.mjs](replay.mjs) have different delivery IDs
and different field order. Both produce the same job and the same input
bytes. A new event for the same batch gets a separate job.

The fixture assumes one source with stable event IDs and a stable order
for the picks. For multiple senders, namespace the key by source and account. It uses three picks so you can check the result by hand.

## Run a local worker after the handler exits (optional)

Use this when the real calculation might outlast the webhook deadline.
Save the job before acknowledging delivery. A callback scheduled in the
handler process can disappear when that process exits.

This exercise uses the local SQLite worker from Primitive Systems. Use a fresh copy of
this folder on one private, persistent disk and Node 24.24+ on 24.x or
26.15.1+ on 26.x. Review [First Worker 0.97.0](https://www.npmjs.com/package/@primitivesystemsdev/first-worker/v/0.97.0)
before setup. The next step can download and run it. Stop on any error.

```sh
npx --workspaces=false --ignore-scripts @primitivesystemsdev/first-worker@0.97.0 --init --from './report.mjs#packingList'
```

Use the generated `first-job/` only for this exercise. Skip the generic
sample printed by setup. Review the generated files, then run the two
deliveries with the worker stopped. All remaining commands run offline.

```sh
node first-job/worker.mjs check-module &&
node replay.mjs save
```

Expect `Two deliveries, one pending job.` Open a new terminal in this
folder. Run the job, then read the result in a separate process.

```sh
node replay.mjs work &&
node replay.mjs check
```

```json
{"batch":"B7","totals":{"mug":3,"bowl":4}}
```

`check` is read-only. It checks for one completed job and no pending jobs.
It also checks that reusing the ID with batch `B8` gives a conflict.
Run it again after reopening the folder to read the saved list.

What if the retry arrives **after** the job completes? Once the check
passes, replay that delivery against the same folder.

```sh
node replay.mjs late
```

Expect `Already complete. The receipt matches.` A later delivery has the
same event ID, so the queue returns the completed receipt without asking
the worker to calculate another list.

This shows one saved result on one machine. A crash could still cause a
calculation to run twice. Keep external effects like buying a shipping
label out of the calculation.
