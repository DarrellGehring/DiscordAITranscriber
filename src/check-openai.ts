import "dotenv/config";
import OpenAI from "openai";

const key = process.env.OPENAI_API_KEY?.trim();

if (!key) {
  fail("OPENAI_API_KEY is missing from .env.");
}

if (key === "your_openai_api_key" || key.includes("your_")) {
  fail("OPENAI_API_KEY still looks like the placeholder from .env.example.");
}

const openai = new OpenAI({ apiKey: key });

console.log(`Checking OpenAI key: ${maskKey(key)}`);

try {
  await openai.models.list();
  console.log("Auth check passed: OpenAI accepted the API key.");

  const response = await openai.responses.create({
    model: "gpt-4o-mini",
    input: "Reply with exactly: ok",
    max_output_tokens: 8,
  });

  console.log(`Model check passed: ${response.output_text.trim()}`);
  console.log("OpenAI is ready for the bot. Restart the bot if it was already running.");
} catch (error) {
  console.error("OpenAI check failed.");
  console.error(describeError(error));
  process.exitCode = 1;
}

function maskKey(value: string): string {
  if (value.length <= 12) return "<too short>";
  return `${value.slice(0, 7)}...${value.slice(-4)}`;
}

function describeError(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return String(error);
  }

  const maybeError = error as {
    status?: number;
    code?: string;
    message?: string;
    error?: { message?: string; code?: string; type?: string };
  };

  const details = [
    maybeError.status ? `status=${maybeError.status}` : undefined,
    maybeError.code ? `code=${maybeError.code}` : undefined,
    maybeError.error?.type ? `type=${maybeError.error.type}` : undefined,
    maybeError.error?.code ? `api_code=${maybeError.error.code}` : undefined,
    maybeError.message ?? maybeError.error?.message,
  ].filter(Boolean);

  return details.join("\n");
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
