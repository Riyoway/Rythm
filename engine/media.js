const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const yts = require('yt-search');
const { constants: { YOUTUBE_DL_PATH } } = require('youtube-dl-exec');
const ffmpegPath = require('ffmpeg-static');
const { formatDuration } = require('./helpers');

const runFile = promisify(execFile);
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']);
const downloaderOptions = ['--no-playlist', '--socket-timeout', '10', '--no-progress'];

function mediaUrl(query) {
  try {
    const url = new URL(query);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function isYouTube(url) {
  return youtubeHosts.has(url.hostname);
}

function playlistId(url) {
  return isYouTube(url) && url.pathname === '/playlist' && url.searchParams.get('list');
}

function youtubeId(url) {
  if (!isYouTube(url)) return null;
  const [route, id] = url.pathname.split('/').slice(1);
  if (url.hostname === 'youtu.be') return route;
  if (route === 'watch') return url.searchParams.get('v');
  return ['shorts', 'live', 'embed'].includes(route) ? id : null;
}

function makeTrack({ title, url, seconds, thumbnail, channelName }, user) {
  return {
    title,
    url,
    durationRaw: Number.isFinite(seconds) && seconds > 0 ? formatDuration(seconds) : '--:--',
    durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0,
    thumbnail: mediaUrl(thumbnail)?.href,
    channelName: channelName || 'Unknown',
    user,
  };
}

function youtubeTrack(video, user) {
  if (!video?.title || !/^[\w-]{11}$/.test(video.videoId)) return null;
  return makeTrack({
    title: video.title,
    url: `https://www.youtube.com/watch?v=${video.videoId}`,
    seconds: video.seconds ?? video.duration?.seconds,
    thumbnail: video.thumbnail ?? video.image,
    channelName: video.author?.name,
  }, user);
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

function includesPhrase(text, query) {
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(query)) {
    return text.includes(query);
  }
  return ` ${text} `.includes(` ${query} `);
}

function relevance(track, query) {
  if (!query) return 0;
  const title = normalize(track.title);
  const channel = normalize(track.channelName);
  if (title === query) return 4;
  if (channel === query) return 3;
  if (includesPhrase(title, query)) return 2;
  if (includesPhrase(channel, query)) return 1;
  return 0;
}

async function searchTracks(query, user) {
  const options = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(query)
    ? { query, hl: 'ja', gl: 'JP' }
    : { query };
  const { videos = [] } = await yts(options);
  const normalized = normalize(query);
  return videos
    .map(video => youtubeTrack(video, user))
    .filter(Boolean)
    .map(track => ({ track, relevance: relevance(track, normalized) }))
    .sort((left, right) => right.relevance - left.relevance)
    .slice(0, 10);
}

async function resolvePlaylist(id, user) {
  const result = await yts({ listId: id });
  return {
    title: result.title || 'Playlist',
    thumbnail: mediaUrl(result.thumbnail)?.href,
    tracks: (result.videos || []).map(video => youtubeTrack({
      ...video,
      author: video.author || result.author,
      thumbnail: video.thumbnail || result.thumbnail,
    }, user)).filter(Boolean),
  };
}

async function resolveTrack(url, user) {
  const videoId = youtubeId(url);
  if (videoId) {
    if (!/^[\w-]{11}$/.test(videoId)) return null;
    const info = await yts({ videoId });
    return youtubeTrack({ ...info, videoId }, user);
  }

  const { stdout } = await runFile(YOUTUBE_DL_PATH, [
    ...downloaderOptions, '--dump-single-json', '--', url.href,
  ], { maxBuffer: 8 * 1024 * 1024, timeout: 30000, windowsHide: true });
  const metadata = JSON.parse(stdout);
  if (!metadata.title || metadata.entries) return null;
  return makeTrack({
    title: metadata.title,
    url: url.href,
    seconds: metadata.duration,
    thumbnail: metadata.thumbnail,
    channelName: metadata.uploader,
  }, user);
}

function downloadAudio(url) {
  return spawn(YOUTUBE_DL_PATH, [
    ...downloaderOptions, '--format', 'bestaudio/best', '--output', '-', '--', url,
  ], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
}

function decodeAudio(offset) {
  return spawn(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
    '-ss', String(offset), '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1',
  ], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
}

module.exports = {
  mediaUrl,
  isYouTube,
  playlistId,
  searchTracks,
  resolvePlaylist,
  resolveTrack,
  downloadAudio,
  decodeAudio,
};
