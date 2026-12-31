<h1 align="center">rythm</h1>

<p align="center">Search YouTube, queue playlists, and play audio in Discord voice channels.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> · <a href="#commands">Commands</a> · <a href="#self-hosting">Self-hosting</a> · <a href="#configuration">Configuration</a> · <a href="#development">Development</a>
</p>

This independent learning project follows the original Rythm bot’s command style. It has no affiliation with Rythm.

## Quick start

If rythm is already in your server, join a voice channel and send these commands in a text channel.

1. Use `!play <title or URL>` to start playback. If several results match, reply with a number.
2. Use `!queue` to see what plays next or `!skip` to advance.
3. Use `!disconnect` to leave the voice channel.

For a list of results before playback, use `!search <title>`. The bot also accepts links from other sites supported by yt-dlp.

## Commands

Use your server’s prefix before each command. The examples use the default `!`. Aliases appear alongside the full commands.

### Playing

| Command | Description |
| --- | --- |
| `!play`, `!p` `<query/url>` | Play or queue a song, link, or playlist. Pick from a list if the search has no clear match. |
| `!playtop` `<query>` | Add to the top of the queue |
| `!playskip` `<query>` | Skip the current song and play this now |
| `!search`, `!se` `<query>` | Search and pick a result by number |
| `!join` | Join your voice channel |
| `!disconnect`, `!dc`, `!leave` | Leave the channel |

### Controls

| Command | Description |
| --- | --- |
| `!pause`, `!pa`, `!stop` / `!resume`, `!re` | Pause / resume |
| `!skip`, `!s` | Skip the current song |
| `!skipto` `<n>` | Skip to a position in the queue |
| `!seek` `<time>` | Jump to a timestamp, e.g. `1:30` |
| `!forward`, `!ff` / `!rewind`, `!rw` `[secs]` | Jump forward / back, 10s by default |
| `!volume`, `!vol`, `!v` `<1-200>` | Set volume (no argument shows the current one) |
| `!loop` / `!loopqueue` | Loop the song / the whole queue |
| `!shuffle` | Shuffle the queue |
| `!replay` | Restart the current song |

### Queue and info

| Command | Description |
| --- | --- |
| `!nowplaying`, `!np` | Show the current song with a progress bar |
| `!lyrics`, `!l`, `!lyric` | Fetch lyrics for the current song |
| `!queue`, `!q` `[page]` | Show the queue |
| `!clear` | Empty the queue |
| `!remove` `<n>` | Remove a song |
| `!move` `<from> [to]` | Move a song |
| `!removedupes` | Drop duplicate songs |

### Other

| Command | Description |
| --- | --- |
| `!help` | Basic help |
| `!commands`, `!aliases` | Full command list |
| `!ping` | Show latency |
| `!sync` | Owner only. Reload the command handlers. |

### Server settings

Run `!settings` to open the menu. Use `!settings <item>` to change a setting. Settings are stored per server.

| Item | Description |
| --- | --- |
| `prefix <text>` | Change the prefix (up to 4 characters) |
| `blacklist [#channel]` | Toggle a channel where the bot is ignored |
| `autoplay` | Keep playing related songs after the queue ends |
| `announcesongs` | Toggle the "now playing" message |
| `maxqueuelength <n\|disable>` | Cap the queue size |
| `maxusersongs <n\|disable>` | Cap songs per user |
| `preventduplicates` | Block songs already in the queue |
| `defaultvolume <1-200>` | Starting volume for new sessions |
| `djplaylists` | Restrict adding playlists to DJs |
| `djonly` | Restrict playback controls to DJs |
| `djrole [@role\|clear]` | Set the DJ role |
| `reset` | Restore defaults |

With `djonly` enabled, administrators and members with the configured DJ role can control playback. If you have not configured a role, rythm looks for a role named **DJ**.

## Self-hosting

### Requirements

- Node.js 22.12 or later and npm
- Python 3.11 or later on your `PATH`

The npm installation also downloads FFmpeg and yt-dlp.

### 1. Set up Discord

Create a bot in the [Discord Developer Portal](https://discord.com/developers/applications). Enable **Message Content** under **Privileged Gateway Intents** so the bot can read prefix commands. Invite it to your server with **View Channels**, **Send Messages**, **Embed Links**, **Connect**, and **Speak**.

### 2. Install and configure

```bash
git clone https://github.com/Riyoway/rythm.git
cd rythm
npm ci
```

Copy `.env.example` to `.env` and fill in the following values. Keep the file private.

```dotenv
TOKEN=your_bot_token
OWNER_ID=your_discord_user_id
```

### 3. Start the bot

```bash
npm start
```

On Windows, you can also run `start.bat`. Send `!ping` in a server channel to check the connection.

## Configuration

Set these values in `.env` and restart the bot after changes.

| Variable | Default | Purpose |
| --- | --- | --- |
| `TOKEN` | Required | Authenticate the bot. |
| `OWNER_ID` | Unset | Allow this Discord user to reload command handlers with `!sync`. |
| `PORT` | `3000` | Set the HTTP status server port. |

Use `config.json` for the default `prefix`, embed `color`, help `website`, and fallback `thumbnail`. Restart the bot to load changes. Keep credentials in `.env`.

## Data and operation

rythm stores server prefixes and settings in `db.sqlite` using Keyv. Keep the database across restarts and out of Git.

An HTTP request to `/` on the configured port returns server count, user count, and Discord latency. You can use this endpoint for uptime monitoring.

## Development

Use Bash or Git Bash to run the offline checks from the repository root after `npm ci`.

```bash
git ls-files -z '*.js' | xargs -0 -n1 node --check
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow.

## License

MIT
