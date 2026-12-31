const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { createServer } = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const { after, before, test } = require('node:test');
const voice = require('@discordjs/voice');

const connections = new Map();
let fixtures = {};
let baseUrl;
let server;
let failRequest;

class TestConnection extends EventEmitter {
  constructor({ guildId, channelId }) {
    super();
    this.guildId = guildId;
    this.joinConfig = { channelId };
    this.state = { status: voice.VoiceConnectionStatus.Connecting };
    this.packets = 0;
  }

  subscribe(player) {
    this.subscription = player.subscribe(this);
  }

  ready() {
    this.state = { status: voice.VoiceConnectionStatus.Ready };
    this.emit(voice.VoiceConnectionStatus.Ready);
  }

  destroy() {
    this.state = { status: voice.VoiceConnectionStatus.Destroyed };
    this.subscription.unsubscribe();
    connections.delete(this.guildId);
    this.emit(voice.VoiceConnectionStatus.Destroyed);
  }

  prepareAudioPacket() { this.packets += 1; }

  dispatchAudio() {}

  setSpeaking() {}

  onSubscriptionRemoved() {}
}

require.cache[require.resolve('@discordjs/voice')].exports = {
  ...voice,
  getVoiceConnection: guildId => connections.get(guildId),
  joinVoiceChannel(options) {
    const connection = new TestConnection(options);
    connections.set(options.guildId, connection);
    return connection;
  },
};

const metadata = require('../engine/metadata');
const readMetadata = metadata.read;
metadata.read = async (target, options) => {
  if (target.startsWith('ytsearch20:')) {
    assert.ok(options.includes('--flat-playlist'));
    return { entries: fixtures[target.slice('ytsearch20:'.length)] || [] };
  }
  const url = new URL(target);
  if (url.hostname !== 'www.youtube.com') return readMetadata(target, options);
  if (url.pathname === '/playlist') {
    return { title: 'Test playlist', entries: fixtures[url.searchParams.get('list')] };
  }
  assert.ok(options.includes('--no-playlist'));
  return fixtures[url.searchParams.get('v')];
};

const media = require('../engine/media');
const { downloadAudio } = media;
media.downloadAudio = (url) => {
  const parsed = new URL(url);
  if (parsed.hostname === 'www.youtube.com') {
    return downloadAudio(`${baseUrl}/${parsed.searchParams.get('v')}.wav`);
  }
  return downloadAudio(url);
};

const runMusic = require('../commands/music');
const runQueue = require('../commands/queue');
const { disconnect } = require('../engine/player');

function video(title, index, author) {
  return {
    title,
    id: String(index).padStart(11, '0'),
    duration: 0.4,
    channel: author || 'Fixture channel',
  };
}

function wav() {
  const rate = 48000;
  const bytes = (rate / 5) * 2;
  const buffer = Buffer.alloc(44 + bytes);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(bytes, 40);
  for (let index = 0; index < bytes / 2; index += 1) {
    buffer.writeInt16LE(Math.round(2000 * Math.sin(2 * Math.PI * 440 * index / rate)), 44 + index * 2);
  }
  return buffer;
}

before(async () => {
  const tone = wav();
  server = createServer((request, response) => {
    if (request.url === '/00000000007.wav') {
      failRequest = () => response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'audio/wav', 'content-length': tone.length });
    response.end(tone);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
});

let guildNumber = 0;
function context(t, settings = {}, locale = 'en-US') {
  const guild = { id: String(++guildNumber), preferredLocale: locale, members: { me: { voice: {} } } };
  const member = { voice: { channel: { id: 'voice', name: 'Test voice' } } };
  const author = { id: 'listener', username: 'Tester', displayAvatarURL: () => 'https://example.com/icon.png' };
  const replies = [];
  const channel = {
    id: 'text',
    toString: () => '<#text>',
    sendTyping: async () => {},
    send: async message => replies.push(message),
    createMessageCollector({ filter }) {
      const collector = new EventEmitter();
      collector.stop = reason => collector.emit('end', { first: () => undefined }, reason);
      collector.reply = (content, id = author.id) => {
        const response = { content, author: { id } };
        if (!filter(response)) return false;
        collector.emit('end', { first: () => response }, 'limit');
        return true;
      };
      channel.collector = collector;
      return collector;
    },
  };
  t.after(() => disconnect(guild.id));

  return {
    channel,
    member,
    replies,
    messages: () => replies.map(reply => typeof reply === 'string' ? reply : reply.content || '').join('\n'),
    connection: () => connections.get(guild.id),
    async run(content) {
      const message = { content, author, member, guild, channel };
      const prefix = { set: '!' };
      const store = { get: async () => settings };
      if (!await runMusic(message, [], prefix, store)) await runQueue(message, [], prefix, null, store);
    },
  };
}

async function until(check) {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (check()) return;
    await delay(20);
  }
  assert.fail('Expected playback or search response did not arrive');
}

test('keyword play selects an exact Japanese title and announces after audio starts', async (t) => {
  const bot = context(t);
  fixtures = { 'テスト音声': [video('別の動画', 1), video('テスト音声', 2)] };
  await bot.run('!p テスト音声');
  assert.doesNotMatch(bot.messages(), /Playing/);
  bot.connection().ready();
  await until(() => bot.messages().includes('Queue concluded'));
  assert.match(bot.messages(), /Playing.*テスト音声/);
  assert.doesNotMatch(bot.messages(), /Playing.*別の動画/);
  assert.ok(bot.connection().packets > 0);
});

test('ambiguous play waits for selection and does not queue after the listener leaves', async (t) => {
  const bot = context(t);
  fixtures = { sample: [video('Unrelated result', 3)] };
  const request = bot.run('!play sample');
  await until(() => bot.channel.collector);
  assert.equal(bot.connection(), undefined);
  assert.equal(bot.channel.collector.reply('1', 'someone-else'), false);
  assert.equal(bot.channel.collector.reply('!p another query'), false);
  bot.member.voice.channel = null;
  assert.equal(bot.channel.collector.reply('1'), true);
  await request;
  assert.match(bot.messages(), /have to be in a voice channel/);
  assert.equal(bot.connection(), undefined);
});

test('queue reports that nothing is playing after a manual join', async (t) => {
  const bot = context(t);
  const join = bot.run('!join');
  await until(() => bot.connection());
  bot.connection().ready();
  await join;
  await bot.run('!q');
  assert.match(bot.messages(), /There is nothing playing/);
});

test('search ranks an exact channel and plays the selected candidate', async (t) => {
  const bot = context(t);
  fixtures = { 'Example Sound Team': [video('Other', 4), video('Test sample', 5, 'Example Sound Team')] };
  const request = bot.run('!se Example Sound Team');
  await until(() => bot.channel.collector);
  assert.equal(bot.channel.collector.reply('1'), true);
  await request;
  bot.connection().ready();
  await until(() => bot.messages().includes('Queue concluded'));
  assert.match(bot.messages(), /Playing.*Test sample/);
});

test('a watch link with a playlist plays the video, and playtop starts an empty queue', async (t) => {
  const bot = context(t);
  fixtures = { '00000000006': video('Linked sample', 6) };
  await bot.run('!playtop https://www.youtube.com/watch?v=00000000006&list=PL-fixture');
  bot.connection().ready();
  await until(() => bot.messages().includes('Queue concluded'));
  assert.match(bot.messages(), /Playing.*Linked sample/);
});

test('a failed media source reports once and advances to the next entry under song loop', async (t) => {
  const bot = context(t, {}, 'ja');
  fixtures = { Broken: [video('Broken', 7)], Next: [video('Next', 8)] };
  failRequest = null;
  await bot.run('!p Broken');
  await bot.run('!p Next');
  await bot.run('!loop');
  bot.connection().ready();
  await until(() => failRequest);
  failRequest();
  await until(() => /Playing.*Next/.test(bot.messages()));
  assert.doesNotMatch(bot.messages(), /Playing.*Broken/);
  assert.equal((bot.messages().match(/を再生できませんでした/g) || []).length, 1);
  assert.match(bot.messages(), /Broken.*を再生できませんでした/);
});

test('playskip starts an empty queue from a direct media URL', async (t) => {
  const bot = context(t);
  await bot.run('!playskip ' + baseUrl + '/direct.wav');
  assert.ok(bot.connection(), bot.messages());
  bot.connection().ready();
  await until(() => bot.messages().includes('Queue concluded'));
  assert.match(bot.messages(), /Playing.*direct/);
  assert.ok(bot.connection().packets > 0);
});

test('playlists respect the queue limit and do not open a voice connection when rejected', async (t) => {
  const bot = context(t, { maxqueuelength: 1 });
  fixtures = { 'PL-fixture': [video('First', 9), video('Second', 10)] };
  await bot.run('!play https://www.youtube.com/playlist?list=PL-fixture');
  assert.match(bot.messages(), /queue is full/);
  assert.equal(bot.connection(), undefined);
});

test('flat search results retain duration and thumbnails and skip invalid videos', async () => {
  const thumbnail = 'https://example.org/preview.jpg';
  fixtures = { sample: [null, { id: 'bad', title: 'invalid' }, {
    id: '00000000011', title: 'sample', duration: 120, uploader: 'Example',
    thumbnails: [{ url: thumbnail }],
  }] };
  const results = await media.searchTracks('sample', 'listener');
  assert.equal(results.length, 1);
  assert.equal(results[0].track.channelName, 'Example');
  assert.equal(results[0].track.durationSeconds, 120);
  assert.equal(results[0].track.thumbnail, thumbnail);
});
