const assert = require('node:assert/strict');
const { test } = require('node:test');
const childProcess = require('node:child_process');

test('metadata and playback use the running Node executable even with spaces in its path', async (t) => {
  const calls = [];
  const { execFile } = childProcess;
  t.after(() => { childProcess.execFile = execFile; });
  childProcess.execFile = (file, args, options, done) => {
    calls.push(args);
    done(null, { stdout: '{}' });
  };
  t.mock.method(childProcess, 'spawn', (file, args) => calls.push(args));

  const metadata = require('../engine/metadata');
  const media = require('../engine/media');
  const url = 'https://www.youtube.com/watch?v=00000000001';
  await metadata.read(url, ['--no-playlist']);
  media.downloadAudio(url);
  assert.equal(calls.length, 2);
  for (const args of calls) {
    assert.ok(args.includes('--ignore-config'));
    assert.ok(args.includes('--js-runtimes'));
    assert.equal(args[args.indexOf('--js-runtimes') + 1], `node:${process.execPath}`);
    assert.deepEqual(args.slice(-2), ['--', url]);
  }
});
