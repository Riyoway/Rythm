const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { constants: { YOUTUBE_DL_PATH } } = require('youtube-dl-exec');

const runFile = promisify(execFile);
const downloaderOptions = [
  '--ignore-config', '--socket-timeout', '10', '--no-progress',
  '--js-runtimes', `node:${process.execPath}`,
];

async function read(target, options) {
  const kind = target.startsWith('ytsearch') ? 'search' : 'metadata';
  const start = Date.now();
  try {
    const { stdout } = await runFile(YOUTUBE_DL_PATH, [
      ...downloaderOptions,
      '--dump-single-json', ...options, '--', target,
    ], { maxBuffer: 8 * 1024 * 1024, timeout: 30000, windowsHide: true });
    const result = JSON.parse(stdout);
    if (process.env.RYTHM_DEBUG !== '0') {
      console.info(`[yt-dlp ${kind}] results=${result.entries?.length ?? 1} elapsed=${Date.now() - start}ms`);
    }
    return result;
  } catch (error) {
    console.error(`[yt-dlp ${kind}] failed=${error.code ?? error.name} elapsed=${Date.now() - start}ms`);
    throw error;
  }
}

module.exports = { read, downloaderOptions };
