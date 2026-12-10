import assert from 'node:assert/strict';
import { createTranslator, LANGS } from '../../apps/viewer/src/i18n/core';
import { ApiUnauthorizedError, AUTH_RELOAD_WINDOW_MS, authRecovery, isApiUnauthorized, readLastReload } from '../../apps/viewer/src/lib/auth-reload';

console.log('🧪 Checking the viewer\'s recovery after a server restart ...\n');

const now = 1_700_000_000_000;

// 1. No reload yet: the token is stale because the server restarted, and one reload fetches the new one.
assert.equal(authRecovery(now, null), 'reload');

// 2. A second 401 within the window: the reload did not help, so stop instead of looping (T-01-35).
assert.equal(authRecovery(now, now - 5_000), 'show-error');
assert.equal(authRecovery(now, now), 'show-error');
assert.equal(authRecovery(now, now - (AUTH_RELOAD_WINDOW_MS - 1)), 'show-error');

// 3. An old reload does not block a new restart.
assert.equal(authRecovery(now, now - 11_000), 'reload');
assert.equal(authRecovery(now, now - AUTH_RELOAD_WINDOW_MS), 'reload');
assert.equal(AUTH_RELOAD_WINDOW_MS, 10_000);

// 4. A clock that went back (a stored time in the future) does not block the recovery for ever.
assert.equal(authRecovery(now, now + 60_000), 'reload');

// 5. What sessionStorage holds: only a finite number counts; anything else is "no reload yet".
assert.equal(readLastReload(null), null);
assert.equal(readLastReload(''), null);
assert.equal(readLastReload('soon'), null);
assert.equal(readLastReload('Infinity'), null);
assert.equal(readLastReload(String(now)), now);

// 6. The refusal says why, in every language, and carries no token or cookie.
for (const lang of LANGS) {
  const text = createTranslator(lang).t('errors.apiUnauthorized');
  assert.ok(text && text !== 'errors.apiUnauthorized', `${lang} has errors.apiUnauthorized`);
  assert.ok(!/token|diorama_api/i.test(text), `${lang}: the message names no token or cookie`);
}

// 7. The load screen tells a refused page from a server that is down by the error's code, not its translated text.
assert.equal(isApiUnauthorized(new ApiUnauthorizedError('any language')), true);
assert.equal(isApiUnauthorized({ code: 'api.unauthorized' }), true);
assert.equal(isApiUnauthorized(new Error('Failed to fetch')), false);
assert.equal(isApiUnauthorized(null), false);

console.log('✅ auth-reload checks passed\n');
