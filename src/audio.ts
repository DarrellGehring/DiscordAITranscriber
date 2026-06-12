import {
  AudioPlayerStatus,
  EndBehaviorType,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  type DiscordGatewayAdapterCreator,
  type VoiceConnection,
} from "@discordjs/voice";
import { GuildMember, type Client } from "discord.js";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import prism from "prism-media";
import wavefile from "wavefile";
import type { AppConfig } from "./config.js";
import type { RageReport } from "./types.js";

const { WaveFile } = wavefile;
const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const BYTES_PER_SAMPLE = 2;

export class RageSession {
  private connection?: VoiceConnection;
  private readonly player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Play },
  });
  private targetUserId?: string;
  private listening = false;
  private latestReport?: RageReport;
  private reportChannelId?: string;
  private ttsQueue = Promise.resolve();
  private runtimeTtsVoice?: string;
  private runtimeExtraPrompt?: string;

  constructor(
    private readonly client: Client,
    private readonly config: AppConfig,
    private readonly openai: OpenAI,
    private readonly guildId: string,
  ) {
    this.player.on("error", (error) => {
      console.error("Discord audio player error:", error);
    });
  }

  async join(member: GuildMember): Promise<string> {
    const channel = member.voice.channel;
    if (!channel) {
      return "Join a voice channel first, then run the command again.";
    }

    this.connection?.destroy();
    this.connection = joinVoiceChannel({
      channelId: channel.id,
      guildId: this.guildId,
      adapterCreator: channel.guild
        .voiceAdapterCreator as DiscordGatewayAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    });
    this.connection.subscribe(this.player);

    await entersState(this.connection, VoiceConnectionStatus.Ready, 30_000);
    return `Joined ${channel.name}.`;
  }

  async watch(
    member: GuildMember,
    targetUserId: string,
    reportChannelId: string,
  ): Promise<string> {
    if (!this.connection) {
      await this.join(member);
    }

    this.targetUserId = targetUserId;
    this.reportChannelId = reportChannelId;
    this.listening = true;
    void this.listenLoop();

    return `Watching <@${targetUserId}>. I will report after each silence break.`;
  }

  stop(): string {
    this.listening = false;
    this.targetUserId = undefined;
    return "Stopped listening.";
  }

  leave(): string {
    this.stop();
    this.player.stop();
    this.connection?.destroy();
    this.connection = undefined;
    return "Left voice.";
  }

  status(): string {
    const voice = this.runtimeTtsVoice ?? this.config.ttsVoice;
    const extraPrompt = this.runtimeExtraPrompt ? "on" : "off";

    if (!this.connection) {
      return `I am not in a voice channel. Voice: ${voice}. Extra prompt: ${extraPrompt}.`;
    }
    if (!this.targetUserId || !this.listening) {
      return `I am in voice, but not watching anyone. Voice: ${voice}. Extra prompt: ${extraPrompt}.`;
    }
    return `I am watching <@${this.targetUserId}>. Voice: ${voice}. Extra prompt: ${extraPrompt}.`;
  }

  latest(): RageReport | undefined {
    return this.latestReport;
  }

  setTtsVoice(voice: string | undefined): string {
    this.runtimeTtsVoice = voice;
    return voice
      ? `TTS voice set to \`${voice}\` until the bot restarts.`
      : `TTS voice reset to .env default: \`${this.config.ttsVoice}\`.`;
  }

  setExtraPrompt(prompt: string | undefined): string {
    const normalized = prompt?.trim();
    if (!normalized || normalized.toLowerCase() === "off") {
      this.runtimeExtraPrompt = undefined;
      return "Runtime extra prompt cleared.";
    }

    this.runtimeExtraPrompt = normalized;
    return `Runtime extra prompt set: "${normalized}"`;
  }

  private async listenLoop(): Promise<void> {
    while (this.listening && this.connection && this.targetUserId) {
      try {
        const pcm = await this.recordOneUtterance(
          this.connection,
          this.targetUserId,
        );
        const durationMs = this.pcmDurationMs(pcm);

        if (durationMs >= this.config.minClipMs) {
          await this.processUtterance(pcm, this.targetUserId);
        }
      } catch (error) {
        console.error("Audio receive failed:", error);
        await this.sendReportMessage(errorMessage(error));
        await delay(1_000);
      }
    }
  }

  private recordOneUtterance(
    connection: VoiceConnection,
    targetUserId: string,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const opusStream = connection.receiver.subscribe(targetUserId, {
        end: {
          behavior: EndBehaviorType.AfterSilence,
          duration: this.config.silenceMs,
        },
      });
      const decoder = new prism.opus.Decoder({
        rate: SAMPLE_RATE,
        channels: CHANNELS,
        frameSize: 960,
      });
      const chunks: Buffer[] = [];
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(Buffer.concat(chunks));
      };

      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        reject(error instanceof Error ? error : new Error(String(error)));
      };

      const timeout = setTimeout(() => {
        opusStream.destroy();
        decoder.end();
      }, this.config.maxClipMs);

      decoder.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      decoder.once("end", finish);
      decoder.once("close", finish);
      decoder.once("error", fail);
      opusStream.once("error", fail);
      opusStream.pipe(decoder);
    });
  }

  private async processUtterance(
    pcm: Buffer,
    targetUserId: string,
  ): Promise<void> {
    const clipBase = `${Date.now()}-${targetUserId}`;
    const wavPath = path.join(this.config.tempDir, `${clipBase}.wav`);
    const ttsPath = path.join(this.config.tempDir, `${clipBase}.mp3`);

    await this.writeWav(pcm, wavPath);

    const transcript = await this.transcribe(wavPath);
    if (!transcript) return;
    if (this.shouldIgnoreTranscript(transcript)) {
      console.log(`Ignored non-speech transcript: "${transcript}"`);
      return;
    }

    const summary = await this.summarize(transcript);
    const report: RageReport = {
      targetUserId,
      transcript,
      summary,
      createdAt: new Date(),
    };
    this.latestReport = report;

    if (this.shouldSendDebugText()) {
      await this.sendReportMessage(formatReport(report));
    }

    if (
      this.config.outputMode === "voice" ||
      this.config.outputMode === "both"
    ) {
      await this.createSpeech(summary, ttsPath);
      this.ttsQueue = this.ttsQueue
        .then(() => this.playAudio(ttsPath))
        .catch((error) => console.error("TTS playback failed:", error));
    }
  }

  private async writeWav(pcm: Buffer, wavPath: string): Promise<void> {
    const samples = new Int16Array(
      pcm.buffer,
      pcm.byteOffset,
      pcm.byteLength / BYTES_PER_SAMPLE,
    );
    const wav = new WaveFile();
    wav.fromScratch(CHANNELS, SAMPLE_RATE, "16", samples);
    await fs.writeFile(wavPath, wav.toBuffer());
  }

  private async transcribe(wavPath: string): Promise<string> {
    const transcription = await this.openai.audio.transcriptions.create({
      file: createReadStream(wavPath),
      model: this.config.transcriptionModel,
      ...(this.config.transcriptionPrompt
        ? { prompt: this.config.transcriptionPrompt }
        : {}),
    });

    return transcription.text.trim();
  }

  private async summarize(transcript: string): Promise<string> {
    const response = await this.openai.responses.create({
      model: "gpt-4o-mini",
      temperature: 0.3,
      input: [
        {
          role: "system",
          content: this.config.summarySystemPrompt,
        },
        {
          role: "user",
          content: `${this.config.summaryUserInstructions}

Session context:
${this.config.gameContext}

${this.extraPromptBlock()}

Return only the condensed line, with no labels or extra commentary.
Transcript:
${transcript}`,
        },
      ],
    });

    return response.output_text.trim();
  }

  private async createSpeech(text: string, outputPath: string): Promise<void> {
    const speech = await this.openai.audio.speech.create({
      model: "gpt-4o-mini-tts",
      voice:
        this.currentTtsVoice() as OpenAI.Audio.Speech.SpeechCreateParams["voice"],
      input: text,
    });

    const buffer = Buffer.from(await speech.arrayBuffer());
    await fs.writeFile(outputPath, buffer);
  }

  private async playAudio(audioPath: string): Promise<void> {
    if (!this.connection) return;

    this.connection.subscribe(this.player);
    const resource = createAudioResource(audioPath);

    this.player.play(resource);
    await entersState(this.player, AudioPlayerStatus.Playing, 10_000);
    await entersState(this.player, AudioPlayerStatus.Idle, 60_000);
  }

  private async sendReportMessage(content: string): Promise<void> {
    const channelId = this.config.reportChannelId ?? this.reportChannelId;
    if (!channelId) return;

    const channel = await this.client.channels.fetch(channelId);
    if (channel?.isTextBased() && "send" in channel) {
      await channel.send(content);
    }
  }

  private shouldSendDebugText(): boolean {
    if (this.config.debugTextMode === "off") return false;
    return (
      this.config.outputMode === "text" || this.config.outputMode === "both"
    );
  }

  private shouldIgnoreTranscript(transcript: string): boolean {
    const normalized = transcript.trim();
    const wordCount = normalized.match(/[A-Za-z0-9']+/g)?.length ?? 0;

    if (wordCount < this.config.minTranscriptWords) {
      return true;
    }

    return this.config.ignoredTranscriptPatterns.some((pattern) =>
      pattern.test(normalized),
    );
  }

  private currentTtsVoice(): string {
    return this.runtimeTtsVoice ?? this.config.ttsVoice;
  }

  private extraPromptBlock(): string {
    if (!this.runtimeExtraPrompt) return "";
    return `Runtime style override:
${this.runtimeExtraPrompt}`;
  }

  private pcmDurationMs(pcm: Buffer): number {
    return (pcm.length / (SAMPLE_RATE * CHANNELS * BYTES_PER_SAMPLE)) * 1000;
  }
}

export function formatReport(report: RageReport): string {
  return [
    `Rage report for <@${report.targetUserId}>`,
    report.summary,
    "",
    `Transcript: "${truncate(report.transcript, 500)}"`,
  ]
    .filter(Boolean)
    .join("\n");
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1)}...`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(error: unknown): string {
  if (
    typeof error === "object" &&
    error &&
    "status" in error &&
    error.status === 401
  ) {
    return "OpenAI rejected the API key. Update `OPENAI_API_KEY` in `.env`, restart the bot, then run `/watch` again.";
  }

  return "Audio pipeline failed. Check the bot logs, then try `/stop` and `/watch` again.";
}
