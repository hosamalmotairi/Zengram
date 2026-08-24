import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Regression guard for a bug that ran silently for months: bumpAccessCounts
// assigned $2 bare to the timestamptz column while also reading it as $2::text,
// so Postgres deduced two types for one parameter and the statement failed to
// plan on EVERY call. The failure was caught by a fire-and-forget .catch(), so
// access_count stayed 0 across the whole corpus without a single visible error.
//
// The suite has no database, so this asserts the shape of the SQL rather than
// executing it — enough to catch a "simplification" back to the broken form.
const source = readFileSync(
  fileURLToPath(new URL('../src/services/pgvector.js', import.meta.url)),
  'utf8',
);

function statementFor(fnName) {
  const start = source.indexOf(`export async function ${fnName}`);
  assert.notEqual(start, -1, `${fnName} not found`);
  const open = source.indexOf('`', start);
  const close = source.indexOf('`', open + 1);
  assert.ok(open !== -1 && close !== -1, `no SQL template literal in ${fnName}`);
  return source.slice(open + 1, close);
}

describe('bumpAccessCounts SQL', () => {
  const sql = statementFor('bumpAccessCounts');

  it('never assigns the timestamp parameter without an explicit cast', () => {
    // `last_accessed_at = $2` (bare) is exactly what broke type inference.
    assert.doesNotMatch(
      sql,
      /last_accessed_at\s*=\s*\$\d+\s*(,|\n)/,
      'timestamp parameter is assigned bare — Postgres will deduce a conflicting type',
    );
    assert.match(sql, /last_accessed_at\s*=\s*\$2::text::timestamptz/);
  });

  it('uses the same parameter as text everywhere it appears', () => {
    // Every $2 must carry a ::text cast, so only one type is ever deduced.
    const uses = sql.match(/\$2(::[a-z:]+)?/g) || [];
    assert.ok(uses.length >= 2, 'expected $2 to be used more than once');
    for (const use of uses) {
      assert.ok(use.startsWith('$2::text'), `uncast use of $2 found: "${use}"`);
    }
  });

  it('still bumps both the column and the payload copy', () => {
    assert.match(sql, /access_count\s*=\s*access_count\s*\+\s*1/);
    assert.match(sql, /'access_count',\s*COALESCE\(\(payload->>'access_count'\)::int, 0\) \+ 1/);
  });
});
