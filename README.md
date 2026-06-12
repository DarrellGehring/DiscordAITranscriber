# Ethan Filter

A tiny opt-in Discord "rage translator" bot. It joins a voice channel, listens to one selected user at a time, transcribes their speech with OpenAI, turns it into a short joke report, and can read it back into voice.

This is intentionally simple and in-memory. It is meant for a private server gag, not silent recording. Get consent from the person being watched.

## Commands

- `/join` - bot joins your current voice channel.
- `/watch target:@user` - listen to one consenting target. Running it again replaces the current target.
- `/stop` - stop listening.
- `/rage_report` - repost the latest report.
- `/status` - show the current target.
- `/set_voice voice:<voice>` - override the TTS voice until the bot restarts.
- `/extra_prompt prompt:<text>` - add a runtime style prompt until restart. Omit `prompt` or use `off` to clear it.
- `/leave` - stop listening and leave voice.

## Setup

1. Install Node.js 20 or newer.
2. Create a Discord application at <https://discord.com/developers/applications>.
3. Add a bot user, copy its token, and enable the `SERVER MEMBERS INTENT` only if your server/role checks need it. This bot uses slash commands and voice state intents.
4. Invite the bot to your server with these scopes and permissions:
   - Scopes: `bot`, `applications.commands`
   - Bot permissions: `Connect`, `Speak`, `Use Voice Activity`, `Send Messages`, `View Channels`
5. Copy `.env.example` to `.env` and fill in:
   - `DISCORD_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_GUILD_ID` for fast test-server command registration
   - `OPENAI_API_KEY`
   - `ALLOWED_USER_IDS` or `ALLOWED_ROLE_IDS`
6. Install and run:

```powershell
npm install
npm run dev
```

## Deploy

For a small always-on deployment, use any Node host or a cheap VPS.

```powershell
npm install
npm run build
npm start
```

Set the same environment variables on the host. Keep `DISCORD_GUILD_ID` set while testing because guild slash commands update quickly. Remove it only if you want global slash commands, which can take longer to appear.

## Behavior

Audio is chunked after `SILENCE_MS` milliseconds of silence or capped at `MAX_CLIP_MS`. Each chunk is converted to WAV locally, sent to OpenAI for transcription, summarized with `gpt-4o-mini`, and optionally converted to speech with `gpt-4o-mini-tts`.

`TRANSCRIPTION_MODEL` controls speech-to-text quality/cost:

- `gpt-4o-transcribe` - better quality, default.
- `gpt-4o-mini-transcribe` - cheaper/faster, rougher.
- `whisper-1` - older Whisper model, useful as a fallback comparison.

Non-speech filtering happens after transcription and before summary/TTS:

- `MIN_TRANSCRIPT_WORDS` - ignore transcripts shorter than this. Default is `3`.
- `IGNORED_TRANSCRIPT_PATTERNS` - comma-separated regex patterns for things like laughter, coughing, music, and silence.

If the bot ignores real short callouts like "one cat" or "two mid", lower `MIN_TRANSCRIPT_WORDS` to `2`.

`OUTPUT_MODE` controls the bot output:

- `text` - post reports only.
- `voice` - speak reports only.
- `both` - post and speak reports.

Automatic text reports are controlled by `DEBUG_TEXT_MODE`:

- `off` - do not post automatic debug summaries.
- `channel` - post automatic summaries. By default this uses the channel where `/watch` was run.

Set `REPORT_CHANNEL_ID` to force automatic debug summaries into a specific private Discord channel. That is the best way to make debug text visible only to allowed users; Discord does not support delayed ephemeral messages after the slash command interaction has ended.

## Prompt Tuning

The transcription and summary prompts can be tuned in `.env`:

- `TRANSCRIPTION_PROMPT` - vocabulary hints for the speech-to-text model. Add map names, player names, weapon names, and slang here.
- `GAME_CONTEXT` - session background given to the summarizer after transcription. Phrase this as optional context so the model does not force unrelated banter into game terms.
- `SUMMARY_SYSTEM_PROMPT` - the bot's overall behavior and tone.
- `SUMMARY_USER_INSTRUCTIONS` - the specific output instruction for each transcript.

For rough transcriptions, start by adding likely misheard terms to `TRANSCRIPTION_PROMPT`, but keep the wording neutral so it does not over-bias ambiguous audio into game terms. Set `TRANSCRIPTION_PROMPT=off` to disable STT prompting entirely and compare raw transcription behavior. Use `\n` inside env values if you want line breaks.

If off-topic jokes get summarized like game events, soften `GAME_CONTEXT` and make `SUMMARY_USER_INSTRUCTIONS` explicitly distinguish game speech from banter.

Runtime prompt tweaks can be made from Discord:

```text
/extra_prompt prompt:speak only like a pirate
/extra_prompt prompt:off
```

Runtime voice tweaks can be made from Discord:

```text
/set_voice voice:fable
/set_voice voice:default
```

These runtime overrides are per server and in-memory. Restarting the bot resets them back to `.env`.

Restart the bot after changing `.env`:

```powershell
npm run dev
```

## Notes

- Only allowlisted users or users with allowlisted roles can run commands.
- The target does not have to be allowlisted. They should still explicitly opt in.
- Voice receive support in Discord libraries can be brittle. If Discord changes voice internals, this kind of bot may need updates.
- Temporary WAV/MP3 files are written to `TEMP_DIR`.
