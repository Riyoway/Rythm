const { EmbedBuilder, escapeMarkdown } = require('discord.js');
const { getVoiceConnection } = require('@discordjs/voice');
const { queues, getOrCreateQueue, waitForVoice, disconnect, playNext, skipTrack } = require('../engine/player');
const { mediaUrl, isYouTube, playlistId, searchTracks, resolvePlaylist, resolveTrack } = require('../engine/media');
const { getLocale, musicError } = require('../engine/i18n');
const { isDJ, formatDuration, requireVoiceQueue, djBlocked } = require('../engine/helpers');
const config = require('../config.json');

const searches = new Map();
const playCommands = ['play', 'p', 'playtop', 'playskip', 'search', 'se'];
const djCommands = ['stop', 'pause', 'pa', 'resume', 're', 'skip', 's', 'skipto', 'loop', 'loopqueue', 'shuffle', 'replay', 'disconnect', 'dc', 'leave'];

function send(message, content) {
  return message.channel.send({ content, allowedMentions: { parse: [] } });
}

function voiceIssue(message, music, expectedChannel) {
  const voice = message.member.voice.channel;
  if (!voice) return music['user-not-in-vc'];
  const botChannelId = getVoiceConnection(message.guild.id)?.joinConfig.channelId
    || message.guild.members.me?.voice?.channel?.id;
  if ((expectedChannel && voice.id !== expectedChannel) || (botChannelId && voice.id !== botChannelId)) {
    return music['user-not-in-same-vc'];
  }
  return null;
}

function buildAddedEmbed(track, queue, message, music) {
  const position = queue.songs.indexOf(track);
  const waitSeconds = queue.songs.slice(1, position + 1)
    .reduce((total, song) => total + song.durationSeconds, 0);
  return new EmbedBuilder()
    .setColor(config.color)
    .setAuthor({ name: music['added-to-queue'], iconURL: message.author.displayAvatarURL({ extension: 'png' }) })
    .setDescription(`[${escapeMarkdown(track.title)}](${track.url})`)
    .setThumbnail(track.thumbnail || config.thumbnail)
    .addFields(
      { name: music.channel, value: track.channelName.slice(0, 1024), inline: true },
      { name: music['song-duration'], value: track.durationRaw, inline: true },
      { name: music['estimated-time'], value: formatDuration(waitSeconds), inline: true },
      { name: music['position-in-queue'], value: String(position), inline: true },
    );
}

async function chooseTrack(message, candidates, music) {
  const searchKey = [message.channel.id, message.author.id].join(':');
  const search = {};
  searches.get(searchKey)?.collector?.stop('replaced');
  searches.set(searchKey, search);
  try {
    const description = candidates.map(({ track }, index) => (
      `\`${index + 1}.\` [${escapeMarkdown(track.title.slice(0, 150))}](${track.url}) **[${track.durationRaw}]**`
    )).join('\n\n');
    const searchEmbed = new EmbedBuilder()
      .setColor(config.color)
      .setAuthor({ name: message.author.username, iconURL: message.author.displayAvatarURL({ extension: 'png' }) })
      .setDescription(description)
      .setFooter({ text: music['search-footer'] });
    await message.channel.send({ embeds: [searchEmbed] });
    if (searches.get(searchKey) !== search) return null;

    const filter = reply => reply.author.id === message.author.id
      && /^(?:\d+|cancel)$/i.test(reply.content.trim());
    const collector = message.channel.createMessageCollector({ filter, time: 30000, max: 1 });
    search.collector = collector;
    const { replies, reason } = await new Promise(resolve => {
      collector.once('end', (replies, reason) => resolve({ replies, reason }));
    });

    if (reason === 'replaced' || searches.get(searchKey) !== search) return null;
    if (reason === 'time') {
      await send(message, music['search-timeout']);
      return null;
    }
    const answer = replies.first()?.content.trim().toLowerCase();
    if (answer === 'cancel') {
      await send(message, music['search-cancelled']);
      return null;
    }
    const chosen = candidates[Number(answer) - 1]?.track;
    if (!chosen) await send(message, music['search-invalid']);
    return chosen || null;
  } finally {
    if (searches.get(searchKey) === search) searches.delete(searchKey);
  }
}

function enqueueTracks(message, command, tracks, playlist, settings, savedSettings, music) {
  const existing = queues.get(message.guild.id)?.songs || [];
  const userLimit = savedSettings.maxusersongs;
  const queueLimit = savedSettings.maxqueuelength;
  if (savedSettings.preventduplicates) {
    const urls = new Set(existing.map(track => track.url));
    tracks = tracks.filter(track => {
      if (urls.has(track.url)) return false;
      urls.add(track.url);
      return true;
    });
    if (!tracks.length) return send(message, ':x: **This song is already in the queue.**');
  }

  if (queueLimit > 0 && existing.length + tracks.length > queueLimit) {
    return send(message, `:x: **The queue is full!** (Max: ${queueLimit} songs)`);
  }
  const requested = existing.filter(track => track.user === message.author.username).length;
  if (userLimit > 0 && requested + tracks.length > userLimit) {
    return send(message, `:x: **You have reached your limit of ${userLimit} songs in the queue.**`);
  }

  const queue = getOrCreateQueue(message, settings, savedSettings);
  const position = queue.songs.length;
  const insertNext = command === 'playtop' || command === 'playskip';
  if (insertNext) queue.songs.splice(1, 0, ...tracks);
  else queue.songs.push(...tracks);

  if (position === 0) void playNext(queue);
  else if (command === 'playskip') skipTrack(queue);

  const [track] = tracks;
  if (playlist) {
    const embed = new EmbedBuilder()
      .setColor(config.color)
      .setThumbnail(playlist.thumbnail || track.thumbnail || config.thumbnail)
      .setAuthor({ name: music['playlist-added'].title, iconURL: message.author.displayAvatarURL({ extension: 'png' }) })
      .setTitle(playlist.title.slice(0, 256))
      .addFields(
        { name: music['playlist-added']['estimated-time'], value: formatDuration(tracks.reduce((sum, item) => sum + item.durationSeconds, 0)), inline: true },
        { name: music['playlist-added'].position, value: String(insertNext && position > 0 ? 1 : position), inline: true },
        { name: music['playlist-added'].enqueued, value: `${tracks.length} songs`, inline: true },
      );
    return message.channel.send({ embeds: [embed] });
  }
  if (command === 'playskip' && position > 0) {
    return send(message, music.skipped);
  }
  if (command === 'playtop' && position > 0) {
    const embed = new EmbedBuilder()
      .setColor(config.color)
      .setDescription(`${music.playtop}\n[${escapeMarkdown(track.title)}](${track.url}) \`${track.durationRaw}\``)
      .setThumbnail(track.thumbnail || config.thumbnail);
    return message.channel.send({ embeds: [embed] });
  }
  if (position > 0) return message.channel.send({ embeds: [buildAddedEmbed(track, queue, message, music)] });
  return true;
}

async function requestTracks(message, command, query, prefix, settings, savedSettings, music) {
  await message.channel.sendTyping();
  if (!query) {
    if (command !== 'play' && command !== 'p') return send(message, music['nothing-entered']);
    const embed = new EmbedBuilder()
      .setColor('#ff0000')
      .setTitle(':x: Invalid usage')
      .setDescription(`${prefix.set}play [Link or query]`);
    return message.channel.send({ embeds: [embed] });
  }

  const blocked = voiceIssue(message, music);
  if (blocked) return send(message, blocked);
  const voiceChannel = message.member.voice.channel.id;
  const searchOnly = command === 'search' || command === 'se';
  const url = searchOnly ? null : mediaUrl(query);
  const playlistLink = url && playlistId(url);
  if (playlistLink && savedSettings.djplaylists && !isDJ(message.member, savedSettings)) {
    return send(message, ':x: **Only DJs can add playlists.**');
  }

  try {
    if (!searchOnly) {
      const label = url && !isYouTube(url) ? music.searching.replace(/<:youtube:\d+>/, '🎵') : music.searching;
      await send(message, `${label} \`${escapeMarkdown(query.slice(0, 500))}\``);
    }

    let tracks;
    let playlist;
    if (playlistLink) {
      playlist = await resolvePlaylist(playlistLink, message.author.username);
      tracks = playlist.tracks;
    } else if (url) {
      const track = await resolveTrack(url, message.author.username);
      if (!track) return send(message, music['url-not-supported']);
      tracks = [track];
    } else {
      const candidates = await searchTracks(query, message.author.username);
      if (candidates.length) {
        const chosen = !searchOnly && candidates[0].relevance
          ? candidates[0].track
          : await chooseTrack(message, candidates, music);
        if (!chosen) return true;
        tracks = [chosen];
      }
    }

    if (!tracks?.length) return send(message, `${music['no-result-found']} \`${escapeMarkdown(query.slice(0, 500))}\``);
    const changedVoice = voiceIssue(message, music, voiceChannel);
    if (changedVoice) return send(message, changedVoice);
    return enqueueTracks(message, command, tracks, playlist, settings, savedSettings, music);
  } catch (error) {
    console.error('Track lookup failed:', error.code || error.name);
    return send(message, musicError(message.guild.preferredLocale, url ? 'source-failed' : 'search-failed'));
  }
}

module.exports = async function musicCommands(message, _args, prefix, settings) {
  if (!message.content.startsWith(prefix.set)) return false;
  const input = message.content.slice(prefix.set.length).trim();
  const command = input.split(/\s+/u, 1)[0].toLowerCase();
  if (!playCommands.includes(command) && !djCommands.includes(command) && command !== 'join') return false;

  const m = getLocale();
  const { music } = m;
  const savedSettings = (await settings.get(message.guild.id)) || {};
  if (await djBlocked(message, savedSettings, prefix, djCommands)) return true;

  if (playCommands.includes(command)) {
    await requestTracks(message, command, input.slice(command.length).trim(), prefix, settings, savedSettings, music);
    return true;
  }

  if (['disconnect', 'dc', 'leave'].includes(command)) {
    await message.channel.sendTyping();
    const queue = queues.get(message.guild.id);
    const connection = getVoiceConnection(message.guild.id) || queue?.connection;
    if (!connection) return send(message, music['noting-playing']);
    const blocked = voiceIssue(message, music);
    if (blocked) return send(message, blocked);
    disconnect(message.guild.id);
    return send(message, music['successfully-dc']);
  }

  if (command === 'join') {
    await message.channel.sendTyping();
    const blocked = voiceIssue(message, music);
    if (blocked) return send(message, blocked);
    if (queues.has(message.guild.id) || getVoiceConnection(message.guild.id)) return send(message, music['already-joined']);
    const queue = getOrCreateQueue(message, settings, savedSettings);
    await waitForVoice(queue);
    return true;
  }

  const queue = await requireVoiceQueue(message, m, true);
  if (!queue) return true;

  switch (command) {
    case 'stop':
    case 'pause':
    case 'pa':
      return send(message, queue.player.pause() ? music.paused : music['already-paused']);
    case 'resume':
    case 're':
      return send(message, queue.player.unpause() ? music.resume : music['already-resumed']);
    case 'skip':
    case 's':
      skipTrack(queue);
      return send(message, music.skipped);
    case 'skipto': {
      const position = Number(input.slice(command.length).trim());
      if (!Number.isInteger(position) || position < 1 || position >= queue.songs.length) {
        return send(message, music['invalid-position']);
      }
      queue.songs.splice(1, position - 1);
      skipTrack(queue);
      return send(message, `${music.skipto} \`${position}\``);
    }
    case 'loop':
    case 'loopqueue': {
      const mode = command === 'loop' ? 'song' : 'queue';
      const labels = music[mode === 'song' ? 'loop-mode' : 'loop-queue-mode'];
      queue.loopMode = queue.loopMode === mode ? 'off' : mode;
      return send(message, queue.loopMode === mode ? labels.enabled : labels.disabled);
    }
    case 'shuffle':
      if (queue.songs.length <= 2) return send(message, music['noting-playing']);
      for (let index = queue.songs.length - 1; index > 1; index -= 1) {
        const swap = Math.floor(Math.random() * index) + 1;
        [queue.songs[index], queue.songs[swap]] = [queue.songs[swap], queue.songs[index]];
      }
      return send(message, music['queue-shuffle']);
    case 'replay':
      void playNext(queue);
      return send(message, music.replay);
    default:
      return false;
  }
};
