export type OutputMode = "text" | "voice" | "both";

export type DebugTextMode = "off" | "channel";

export type TranscriptionModel =
  | "gpt-4o-transcribe"
  | "gpt-4o-mini-transcribe"
  | "whisper-1";

export type RageReport = {
  targetUserId: string;
  transcript: string;
  summary: string;
  createdAt: Date;
};
