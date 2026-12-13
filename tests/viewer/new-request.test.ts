/**
 * The "New" dialog posts, for each of its tabs, a job request the server's strict `jobRequestSchema` takes: the fields
 * that tab's command reads and no other (`apps/viewer/src/lib/new-request.ts`).
 */
import assert from 'node:assert/strict';
import { jobRequestSchema, validate } from '@diorama/schema';
import { newRequest, type NewForm } from '../../apps/viewer/src/lib/new-request';

console.log('🧪 Checking the requests of the New dialog...\n');

const form: NewForm = {
  name: 'game', style: true, genre: '', character: '80', direction: 'volume', preset: 'pixel-32', palette: '', project: 'demo', subpath: 'props/crate', engine: 'volume', size: '64x64',
  frames: '1', fps: '6', directions: '', skeleton: 'humanoid', clip: '', sheet: '', gap: '', cols: '', both: false, mockup: false,
};

for (const tab of ['new-project', 'new-asset', 'export'] as const) {
  for (const engine of ['volume', 'rig'] as const) {
    const request = newRequest(tab, { ...form, engine });
    const read = validate(request, jobRequestSchema);
    assert.ok(read.ok, `the ${tab} request (${engine}) fits the schema: ${read.ok ? '' : JSON.stringify(read.issues)}`);
    assert.equal(request.command, tab);
  }
}
assert.deepEqual(Object.keys(newRequest('new-project', form)).sort(), ['command', 'direction', 'name', 'style']);
assert.ok(!('engine' in newRequest('export', form)), 'an export carries none of the asset fields');

console.log('✨ The New dialog posts what each command reads.\n');
