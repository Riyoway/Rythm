const {
  AudioPlayerStatus,
  VoiceConnectionStatus,
  StreamType,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
} = require('@discordjs/voice');
const { getLocale, musicError } = require('./i18n');
const { searchTracks, downloadAudio, decodeAudio } = require('./media');

const queues = new Map();
const voiceTimeout = 15000;
const idleTimeout = 60000;
const bufferTimeout = 30000;
let playbackId = 0;

function playbackLog(track, event, failed = false) {
  const elapsed = Date.now() - track.requestedAt;
  const message = `[playback #${track.id} +${elapsed}ms] ${event}`;
  if (failed) console.error(message);
  else if (process.env.RYTHM_DEBUG !== '0') console.info(message);
}

// Extract only known categories. Raw yt-dlp output can contain signed URLs.
function mediaFailure(code, diagnostic) {
  const http = diagnostic.match(/HTTP Error (\d{3})\b/i);
  let cause;
  if (http) cause = `HTTP ${http[1]}`;
  else if (/sign in|login required/i.test(diagnostic)) cause = 'authentication required';
  else if (/requested format is not available/i.test(diagnostic)) cause = 'format unavailable';
  else if (/video unavailable|private video/i.test(diagnostic)) cause = 'video unavailable';
  else if (/timed out/i.test(diagnostic)) cause = 'network timeout';
  else if (/challenge solving failed|javascript runtime/i.test(diagnostic)) cause = 'JavaScript runtime';
  return cause ? `media process (${code}, ${cause})` : `media process (${code})`;
}

function notify(queue, content) {
  queue.textChannel.send({ content, allowedMentions: { parse: [] } }).catch(error => {
    console.error('Playback notice failed:', error.code || error.name);
  });
}

function stopTrack(queue) {
  const track = queue.track;
  queue.track = null;
  queue.currentResource = null;
  if (!track) return;
  clearTimeout(track.bufferTimer);
  queue.player.stop(true);
  track.download?.kill();
  track.decoder?.kill();
}

function disconnect(guildId) {
  const queue = queues.get(guildId);
  const connection = queue?.connection || getVoiceConnection(guildId);
  if (queue) {
    queues.delete(guildId);
    queue.closed.abort();
    clearTimeout(queue.idleTimer);
    stopTrack(queue);
  }
  if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
  return Boolean(connection);
}

async function waitForVoice(queue) {
  try {
    const signal = AbortSignal.any([queue.closed.signal, AbortSignal.timeout(voiceTimeout)]);
    await entersState(queue.connection, VoiceConnectionStatus.Ready, signal);
  } catch {
    if (queues.get(queue.guildId) === queue) {
      disconnect(queue.guildId);
      notify(queue, musicError(queue.locale, 'voice-failed'));
    }
    return false;
  }
  if (queues.get(queue.guildId) !== queue) return false;
  if (queue.announceJoin) {
    queue.announceJoin = false;
    const { music } = getLocale();
    notify(queue, music.joined.replace('{vc}', queue.voiceChannel.name).replace('{tc}', queue.textChannel));
  }
  return true;
}

function getOrCreateQueue(message, settings, savedSettings) {
  const guildId = message.guild.id;
  const existing = queues.get(guildId);
  if (existing) return existing;

  const voiceChannel = message.member.voice.channel;
  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    adapterCreator: message.guild.voiceAdapterCreator,
  });
  const player = createAudioPlayer();
  const queue = {
    guildId,
    locale: message.guild.preferredLocale,
    textChannel: message.channel,
    voiceChannel,
    connection,
    player,
    songs: [],
    loopMode: 'off',
    volume: savedSettings.defaultvolume ?? 100,
    settings,
    closed: new AbortController(),
    announceJoin: true,
  };
  queues.set(guildId, queue);
  connection.subscribe(player);

  player.on(AudioPlayerStatus.Playing, (_, state) => {
    const track = queue.track;
    if (!track || track.resource !== state.resource || track.started) return;
    track.started = true;
    playbackLog(track, 'Discord player started');
    queue.lastPlayed = track.song;
    clearTimeout(track.bufferTimer);
    if (track.announce && track.announceSongs) {
      const { music } = getLocale();
      notify(queue, music.playing.replace('{title}', () => track.song.title));
    }
  });

  player.on(AudioPlayerStatus.Idle, state => {
    const track = queue.track;
    if (track && track.resource === state.resource) {
      finishTrack(queue, track, track.started ? 'finished' : 'empty audio');
    }
  });

  player.on('error', error => {
    const track = queue.track;
    if (track && track.resource === error.resource) finishTrack(queue, track, 'audio player');
  });

  connection.on(VoiceConnectionStatus.Disconnected, () => { void waitForVoice(queue); });
  connection.on(VoiceConnectionStatus.Destroyed, () => {
    if (queues.get(guildId) === queue) disconnect(guildId);
  });
  connection.on('error', error => console.error('Voice connection error:', error.code || error.name));

  return queue;
}

async function endQueue(queue, allowAutoplay) {
  const idleTimer = setTimeout(() => {
    if (queues.get(queue.guildId) === queue) disconnect(queue.guildId);
  }, idleTimeout);
  idleTimer.unref();
  queue.idleTimer = idleTimer;

  try {
    const settings = allowAutoplay && await queue.settings.get(queue.guildId);
    if (settings?.autoplay && queue.lastPlayed) {
      const results = await searchTracks(queue.lastPlayed.title, 'Autoplay');
      if (queue.idleTimer !== idleTimer || queues.get(queue.guildId) !== queue) return;
      const related = results.find(result => result.track.url !== queue.lastPlayed.url);
      if (related) {
        queue.songs.push(related.track);
        void playNext(queue);
        return;
      }
    }
  } catch (error) {
    console.error('Autoplay lookup failed:', error.code || error.name);
  }

  if (queue.idleTimer === idleTimer && queues.get(queue.guildId) === queue) {
    notify(queue, getLocale().music['queue-ended']);
  }
}

function finishTrack(queue, track, reason) {
  if (queue.track !== track) return;
  stopTrack(queue);

  if (reason === 'finished' && queue.loopMode === 'queue') {
    queue.songs.push(queue.songs.shift());
  } else if (reason !== 'finished' || queue.loopMode !== 'song') {
    queue.songs.shift();
  }

  const failed = reason !== 'finished' && reason !== 'skipped';
  if (failed) {
    playbackLog(track, `Playback failed: ${reason}, played=${track.resource?.playbackDuration ?? 0}ms`, true);
    notify(queue, musicError(queue.locale, 'playback-failed').replace('{title}', () => track.song.title));
  }

  if (!failed) playbackLog(track, `${reason}, played=${track.resource?.playbackDuration ?? 0}ms`);
  if (queue.songs.length) void playNext(queue);
  else void endQueue(queue, !failed);
}

async function playNext(queue, offset = 0, announce = true) {
  clearTimeout(queue.idleTimer);
  queue.idleTimer = null;
  stopTrack(queue);
  const song = queue.songs[0];
  playbackId += 1;
  const track = { song, offset, announce, id: playbackId, requestedAt: Date.now() };
  queue.track = track;
  playbackLog(track, `waiting for voice, queue=${queue.songs.length}, seek=${offset}s`);

  if (!await waitForVoice(queue) || queue.track !== track) return;
  playbackLog(track, 'voice ready');

  try {
    const settings = await queue.settings.get(queue.guildId);
    if (queue.track !== track) return;
    track.announceSongs = settings?.announcesongs !== false;

    const fail = reason => finishTrack(queue, track, reason);
    track.download = downloadAudio(song.url);
    playbackLog(track, 'yt-dlp started');
    let diagnostic = '';
    track.download.stderr.setEncoding('utf8').on('data', chunk => {
      diagnostic = (diagnostic + chunk).slice(-4096);
    });
    track.download.once('error', error => fail(`media process (${error.code || error.name})`));
    track.download.once('close', code => {
      if (queue.track === track) playbackLog(track, `yt-dlp exit=${code}`);
      if (code !== 0) fail(mediaFailure(code, diagnostic));
    });
    track.download.stdout.on('error', () => fail('media stream'));

    track.decoder = decodeAudio(offset);
    track.decoder.once('error', error => fail(`FFmpeg (${error.code || error.name})`));
    track.decoder.once('close', code => {
      if (queue.track === track) playbackLog(track, `FFmpeg exit=${code}`);
      if (code !== 0) fail(`FFmpeg (${code})`);
    });
    track.decoder.stdin.on('error', error => {
      if (error.code !== 'EPIPE') fail('FFmpeg input');
    });
    track.download.stdout.pipe(track.decoder.stdin);
    track.download.stdout.once('data', () => playbackLog(track, 'first media bytes'));

    track.resource = createAudioResource(track.decoder.stdout, {
      inputType: StreamType.Raw,
      inlineVolume: true,
    });
    track.resource.volume.setVolume(queue.volume / 100);
    track.decoder.stdout.once('data', () => playbackLog(track, 'first decoded audio'));
    queue.currentResource = track.resource;
    track.bufferTimer = setTimeout(() => fail('buffering timed out'), bufferTimeout);
    track.bufferTimer.unref();
    queue.player.play(track.resource);
  } catch (error) {
    finishTrack(queue, track, error.code || error.name);
  }
}

function skipTrack(queue) {
  if (queue.track) finishTrack(queue, queue.track, 'skipped');
}

function getPlaybackPosition(queue) {
  const track = queue.track;
  return track?.resource ? Math.floor(track.offset + track.resource.playbackDuration / 1000) : 0;
}

module.exports = { queues, getOrCreateQueue, waitForVoice, disconnect, playNext, skipTrack, getPlaybackPosition };
