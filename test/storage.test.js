const assert = require('node:assert/strict');
const { test } = require('node:test');
const Keyv = require('keyv');

for (const [table, value] of [['pre', { set: '!' }], ['settings', { maxqueuelength: 12 }]]) {
  test(`SQLite reads and writes ${table} values`, async (t) => {
    const store = new Keyv('sqlite://:memory:', { table });
    t.after(() => store.disconnect());
    await store.set('guild', value);
    assert.deepEqual(await store.get('guild'), value);
    await store.delete('guild');
    assert.equal(await store.get('guild'), undefined);
  });
}
