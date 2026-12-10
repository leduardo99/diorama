import assert from 'node:assert/strict';
import { z } from 'zod';
import { recentListSchema } from '@diorama/schema';
import { readPref } from '../../apps/viewer/src/lib/use-pref';

console.log('🧪 Checking how the viewer reads what it stored in the browser...\n');

// A stored preference is read through its schema; anything the schema refuses is the initial value, with no message
// and no exception (storage is best-effort: a value from an older version or edited by hand is no reason to stop).
const warned: unknown[][] = [];
const warn = console.warn;
console.warn = (...args: unknown[]) => void warned.push(args);

const bool = z.boolean();
assert.equal(readPref('true', false, bool), true);
assert.equal(readPref('false', true, bool), false);
assert.equal(readPref(null, true, bool), true, 'nothing stored: the initial value');
for (const bad of ['', '   ', 'tru', '{', '"yes"', '1', 'null', '[true]', '{"a":1}']) assert.equal(readPref(bad, true, bool), true, `${JSON.stringify(bad)} falls back to the initial value`);

const backdrop = z.enum(['checker', 'dark', 'light']);
assert.equal(readPref('"dark"', 'checker', backdrop), 'dark');
assert.equal(readPref('"neon"', 'checker', backdrop), 'checker', 'a value outside the enum');
assert.equal(readPref('2', 'checker', backdrop), 'checker', 'a value of another type');

const zoom = z.number().positive();
assert.equal(readPref('3', 1, zoom), 3);
assert.equal(readPref('0', 1, zoom), 1);
assert.equal(readPref('-2', 1, zoom), 1);

// The playground keeps its recent list as JSON text in a string preference; it reads that text through its schema too.
assert.deepEqual(readPref('["crate","door"]', [] as string[], recentListSchema), ['crate', 'door']);
assert.deepEqual(readPref('["crate",3]', [] as string[], recentListSchema), [], 'an entry that is no string drops the list');
assert.deepEqual(readPref('{"crate":1}', [] as string[], recentListSchema), []);

console.warn = warn;
assert.deepEqual(warned, [], 'a bad stored value is never reported');

console.log('✅ Stored preference checks passed');
