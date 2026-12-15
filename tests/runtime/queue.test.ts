/**
 * The action queue (contract §5 rule 4): a press that comes before an action may start is kept for a moment and starts it on
 * the very step it may, and a clip says with `cancel:<kind>` which kinds may cut it earlier than its `cancel`.
 */

import assert from 'node:assert/strict';
import { QUEUE_SECONDS, advance, canStart, createActor, play, press, reset, shownFrame, steer, type Actor, type ClipEvent } from '@diorama/runtime';
import { characterOf } from './helpers';

console.log('🧪 Checking the action queue ...\n');

const FPS = 30;
const { character } = characterOf('characters/fighter', [
  { key: 'idle', action: 'idle', clipKind: 'idle', frames: 4 },
  { key: 'run', action: 'run', clipKind: 'locomotion', frames: 8, groundSpeed: 100 },
  { key: 'jab', action: 'attack', clipKind: 'action', frames: 12, fps: FPS, events: [{ frame: 3, name: 'cancel:dodge' }, { frame: 4, name: 'hit' }, { frame: 6, name: 'cancel' }] },
  { key: 'cross', action: 'attack', clipKind: 'action', frames: 12, fps: FPS, events: [{ frame: 6, name: 'cancel' }] },
  { key: 'dash', action: 'dodge', clipKind: 'action', frames: 8, fps: FPS, travel: Array.from({ length: 9 }, (_, i) => i * 5), events: [{ frame: 6, name: 'cancel' }] },
  { key: 'hit', action: 'hit', clipKind: 'action', frames: 10, fps: FPS, events: [{ frame: 6, name: 'cancel' }] },
  { key: 'death', action: 'death', clipKind: 'action', frames: 6, fps: FPS, hold: true },
]);
const STILL = { dx: 0, dy: 0, run: false };
const DT = 1 / 60;
const spawn = () => createActor(character, { x: 0, y: 0 }, { id: 1 });
/** Steps an actor until `seconds` have gone by, and returns the events with the time of the step that returned them. */
const run = (a: Actor, seconds: number, input = STILL) => {
  const out: { at: number; name: string }[] = [];
  for (let i = 1; i <= Math.round(seconds / DT); i++) for (const e of steer(a, input, DT)) out.push({ at: i, name: `${e.clip.key}:${e.name}` });
  return out;
};

// A press with nothing in the way starts on the next step, whose events carry its `start`.
let a = spawn();
assert.ok(press(a, 'jab'), 'a press is taken');
assert.equal(a.act, null, 'it waits for the step, which knows the input');
let events: ClipEvent[] = steer(a, STILL, DT);
assert.equal(a.act?.clip.key, 'jab', 'the next step starts it');
assert.deepEqual(events.map((e) => e.name), ['start']);
assert.equal(shownFrame(a).clip.key, 'jab', 'and shows it: no step of delay');
assert.equal(a.queued, null, 'a press is used once');

// A press that comes too early is kept, and starts on the step the `cancel` is reached: not a step later.
a = spawn();
play(a, 'jab');
run(a, 0.1);
assert.ok(press(a, 'cross'));
assert.equal(a.act?.clip.key, 'jab', 'the blow in progress is not cut');
const seen = run(a, 0.15);
const cancel = seen.find((e) => e.name === 'jab:cancel')!;
const start = seen.find((e) => e.name === 'cross:start')!;
assert.ok(cancel && start, 'the kept press starts the next blow');
assert.equal(start.at, cancel.at, 'on the same step as the cancel event');

// It is kept for a moment only: an old press never plays by surprise.
a = spawn();
play(a, 'dash');
press(a, 'cross', { within: 0.05 });
run(a, 0.3);
assert.equal(a.act, null, 'a press older than its window is forgotten');
assert.equal(a.queued, null);
assert.ok(QUEUE_SECONDS > 0.1 && QUEUE_SECONDS <= 0.3, 'the usual window is short');

// The window runs on the actor's own clock: a frozen actor (hit-stop: steps of 0 s) loses no press.
a = spawn();
play(a, 'jab');
run(a, 0.1);
press(a, 'cross', { within: 0.12 });
for (let i = 0; i < 60; i++) steer(a, STILL, 0);
run(a, 0.12);
assert.equal(a.act?.clip.key, 'cross', 'a press made in a freeze plays after it');

// The last press wins.
a = spawn();
play(a, 'jab');
run(a, 0.1);
press(a, 'cross');
press(a, 'dash');
run(a, 0.05);
assert.equal(a.act?.clip.key, 'dash');

// `cancel:<kind>` lets that kind in earlier, and nothing else: a dodge gets out of a blow the next blow has to wait for.
a = spawn();
play(a, 'jab');
const clip = (key: string) => character.clips.find((c) => c.key === key)!;
run(a, 2 / FPS);
assert.ok(!canStart(a, clip('dash')), 'not before its frame');
run(a, 1.5 / FPS);
assert.ok(canStart(a, clip('dash')), 'a dodge from `cancel:dodge` on');
assert.ok(!canStart(a, clip('cross')), 'an attack still waits for `cancel`');
steer(a, { dx: 1, dy: 0, run: true }, DT);
assert.equal(a.act?.clip.key, 'jab', 'and so does moving');

// It goes the way the input points when it starts; `heading` says another way, and an input at rest keeps the facing.
const E = 6, W = 2, S = 0;
a = spawn();
press(a, 'dash');
steer(a, { dx: 1, dy: 0, run: false }, DT);
assert.equal(a.act?.row, E, 'the way held');
a = spawn();
play(a, 'jab');
run(a, 0.1);
press(a, 'dash');
run(a, 0.1, { dx: -1, dy: 0, run: false });
assert.deepEqual([a.act?.clip.key, a.act?.row], ['dash', W], 'read when it starts, not when it was pressed');
a = spawn();
press(a, 'jab', { heading: Math.PI });
steer(a, { dx: 1, dy: 0, run: false }, DT);
assert.equal(a.act?.row, W, 'a heading of its own (an aimed blow) goes before the input');
a = spawn();
press(a, 'jab');
steer(a, STILL, DT);
assert.equal(a.act?.row, S, 'at rest it keeps its facing');

// A kept press goes before moving, which would otherwise cancel the action it waits for.
a = spawn();
play(a, 'jab');
run(a, 0.1);
press(a, 'cross');
const moving = run(a, 0.15, { dx: 1, dy: 0, run: true });
assert.ok(moving.some((e) => e.name === 'cross:start'), 'held movement does not eat the press');
assert.equal(a.act?.clip.key, 'cross');

// Priority still rules: an attack waits for a hit's recovery, and a hit or a fall forgets what was pressed before it.
a = spawn();
play(a, 'jab');
press(a, 'cross');
play(a, 'hit');
assert.equal(a.queued, null, 'a blow taken forgets the press');
press(a, 'jab');
steer(a, STILL, DT);
assert.equal(a.act?.clip.key, 'hit', 'and one made during it waits');
a = spawn();
play(a, 'death');
run(a, 0.5);
assert.ok(a.held);
assert.equal(press(a, 'jab'), false, 'nothing is pressed on a held clip');
reset(a);
assert.equal(a.queued, null);

// `advance` (no input) serves the queue too, and a key the character does not have is refused.
a = spawn();
press(a, 'jab');
advance(a, DT);
assert.equal(a.act?.clip.key, 'jab');
assert.equal(press(a, 'nope'), false);
assert.equal(press(a, null), false);

// `reset` forgets a press.
a = spawn();
press(a, 'jab');
reset(a);
steer(a, STILL, DT);
assert.equal(a.act, null);

console.log('✨ Action queue tests passed.\n');
