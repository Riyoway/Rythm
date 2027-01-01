const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { constants: { YOUTUBE_DL_PATH } } = require('youtube-dl-exec');

const runFile = promisify(execFile);
const downloaderOptions = [
  '--ignore-config', '--socket-timeout', '10', '--no-progress',
  '--js-runtimes', `node:${process.execPath}`,
];

async function read(target, options) {
  const { stdout } = await runFile(YOUTUBE_DL_PATH, [
    ...downloaderOptions,
    '--dump-single-json', ...options, '--', target,
  ], { maxBuffer: 8 * 1024 * 1024, timeout: 30000, windowsHide: true });
  return JSON.parse(stdout);
}

module.exports = { read, downloaderOptions };
