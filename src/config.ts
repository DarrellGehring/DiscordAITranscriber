import "dotenv/config";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DebugTextMode, OutputMode, TranscriptionModel } from "./types.js";

export type AppConfig = {
  discordToken: string;
  discordClientId: string;
  discordGuildId?: string;
  openaiApiKey: string;
  allowedUserIds: Set<string>;
  allowedRoleIds: Set<string>;
  outputMode: OutputMode;
  debugTextMode: DebugTextMode;
  reportChannelId?: string;
  transcriptionModel: TranscriptionModel;
  transcriptionPrompt?: string;
  gameContext: string;
  summarySystemPrompt: string;
  summaryUserInstructions: string;
  ttsVoice: string;
  silenceMs: number;
  maxClipMs: number;
  minClipMs: number;
  minTranscriptWords: number;
  ignoredTranscriptPatterns: RegExp[];
  tempDir: string;
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function csvSet(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
}

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
  return parsed;
}

function outputModeFromEnv(): OutputMode {
  const raw = (process.env.OUTPUT_MODE ?? "voice").trim().toLowerCase();
  if (raw === "text" || raw === "voice" || raw === "both") {
    return raw;
  }
  throw new Error("OUTPUT_MODE must be one of: text, voice, both.");
}

function debugTextModeFromEnv(outputMode: OutputMode): DebugTextMode {
  const fallback = outputMode === "text" || outputMode === "both" ? "channel" : "off";
  const raw = (process.env.DEBUG_TEXT_MODE ?? fallback).trim().toLowerCase();
  if (raw === "off" || raw === "channel") {
    return raw;
  }
  throw new Error("DEBUG_TEXT_MODE must be one of: off, channel.");
}

function transcriptionModelFromEnv(): TranscriptionModel {
  const raw = (process.env.TRANSCRIPTION_MODEL ?? "gpt-4o-transcribe").trim();
  if (
    raw === "gpt-4o-transcribe" ||
    raw === "gpt-4o-mini-transcribe" ||
    raw === "whisper-1"
  ) {
    return raw;
  }
  throw new Error(
    "TRANSCRIPTION_MODEL must be one of: gpt-4o-transcribe, gpt-4o-mini-transcribe, whisper-1.",
  );
}

function textFromEnv(name: string, fallback: string): string {
  return (process.env[name]?.trim() || fallback).replaceAll("\\n", "\n");
}

function optionalPromptFromEnv(name: string, fallback: string): string | undefined {
  const value = textFromEnv(name, fallback);
  if (value.trim().toLowerCase() === "off") {
    return undefined;
  }
  return value;
}

function regexListFromEnv(name: string, fallback: string): RegExp[] {
  return textFromEnv(name, fallback)
    .split(",")
    .map((pattern) => pattern.trim())
    .filter(Boolean)
    .map((pattern) => new RegExp(pattern, "i"));
}

export function loadConfig(): AppConfig {
  const allowedUserIds = csvSet(process.env.ALLOWED_USER_IDS);
  const allowedRoleIds = csvSet(process.env.ALLOWED_ROLE_IDS);

  if (allowedUserIds.size === 0 && allowedRoleIds.size === 0) {
    throw new Error("Set ALLOWED_USER_IDS or ALLOWED_ROLE_IDS before starting the bot.");
  }

  const tempDir = path.resolve(process.env.TEMP_DIR ?? "temp");
  mkdirSync(tempDir, { recursive: true });
  const outputMode = outputModeFromEnv();

  return {
    discordToken: required("DISCORD_TOKEN"),
    discordClientId: required("DISCORD_CLIENT_ID"),
    discordGuildId: process.env.DISCORD_GUILD_ID?.trim() || undefined,
    openaiApiKey: required("OPENAI_API_KEY"),
    allowedUserIds,
    allowedRoleIds,
    outputMode,
    debugTextMode: debugTextModeFromEnv(outputMode),
    reportChannelId: process.env.REPORT_CHANNEL_ID?.trim() || undefined,
    transcriptionModel: transcriptionModelFromEnv(),
    transcriptionPrompt: optionalPromptFromEnv(
      "TRANSCRIPTION_PROMPT",
      "Transcribe the audio exactly as spoken. This is casual Discord voice chat that may include Counter-Strike 2, jokes, random conversation, laughter, coughs, or background noise. Do not guess or substitute CS2 terms unless they are clearly spoken. Possible CS2 vocabulary, only when clear: A site, B site, mid, long, short, catwalk, ramp, heaven, jungle, connector, palace, Mirage, Dust2, Inferno, Nuke, Ancient, Anubis, AK, M4, AWP, Deagle, Galil, eco, save, rotate, flank, lurk, smoke, flash, molly, one tap, headshot, peek, swing, trade, clutch.",
    ),
    gameContext: textFromEnv(
      "GAME_CONTEXT",
      "The speakers are friends playing Counter-Strike 2, but they also joke, tell stories, and talk about non-game topics. CS2 terms are background vocabulary only; do not force off-topic speech into game context.",
    ),
    summarySystemPrompt: textFromEnv(
      "SUMMARY_SYSTEM_PROMPT",
      "You are a concise voice-chat relay with one transformation rule. For normal speech, preserve the speaker's meaning plainly. For frustrated game-death complaints or excuses, convert the complaint into a dry self-blaming paraphrase. No quotes, punchlines, labels, or zany jokes.",
    ),
    summaryUserInstructions: textFromEnv(
      "SUMMARY_USER_INSTRUCTIONS",
      "Condense the transcript into one line under 35 words. Use self-blame only for frustrated game complaints: fishy awareness, suspicious timing, getting one tapped, always dying the same way, smoke kills, prefires, lag, hitreg, cheating, missing trades, or teammate blame. Transform the blamed circumstance inward while keeping the event recognizable. Examples: \"How did he know I was there?\" -> \"He knew I was there because I hid with the subtlety of a marching band.\" \"Oh great, I get one tapped, this always happens.\" -> \"I got one tapped again because my head keeps volunteering.\" \"Dude, I think that guy might be cheating.\" -> \"He might be cheating because my positioning looks like free wallhacks.\" Plain relay for neutral info: \"One is holding cat.\" -> \"He says one enemy is holding cat.\"",
    ),
    ttsVoice: process.env.TTS_VOICE?.trim() || "onyx",
    silenceMs: numberFromEnv("SILENCE_MS", 1200),
    maxClipMs: numberFromEnv("MAX_CLIP_MS", 15000),
    minClipMs: numberFromEnv("MIN_CLIP_MS", 800),
    minTranscriptWords: numberFromEnv("MIN_TRANSCRIPT_WORDS", 3),
    ignoredTranscriptPatterns: regexListFromEnv(
      "IGNORED_TRANSCRIPT_PATTERNS",
      "^\\[[^\\]]*(laugh|laughter|cough|sneeze|music|noise|silence)[^\\]]*\\]$,^\\([^)]*(laugh|laughter|cough|sneeze|music|noise|silence)[^)]*\\)$,^(ha|haha|hahaha|lol|lmao|uh|um|hmm|mm)+[.!?\\s]*$,^(laughs?|laughing|coughs?|coughing|sneezes?|sneezing|music|noise|silence)[.!?\\s]*$",
    ),
    tempDir,
  };
}
