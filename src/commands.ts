import { REST, Routes, SlashCommandBuilder } from "discord.js";
import type { AppConfig } from "./config.js";

const commandData = [
  new SlashCommandBuilder()
    .setName("join")
    .setDescription("Join your current voice channel."),
  new SlashCommandBuilder()
    .setName("watch")
    .setDescription("Listen to one consenting target user and translate their rage.")
    .addUserOption((option) =>
      option
        .setName("target")
        .setDescription("The user to listen to.")
        .setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName("stop")
    .setDescription("Stop listening to the current target."),
  new SlashCommandBuilder()
    .setName("rage_report")
    .setDescription("Post the latest rage report again."),
  new SlashCommandBuilder()
    .setName("leave")
    .setDescription("Stop listening and leave voice."),
  new SlashCommandBuilder()
    .setName("status")
    .setDescription("Show what the bot is watching right now."),
  new SlashCommandBuilder()
    .setName("set_voice")
    .setDescription("Set the bot's TTS voice for this server until restart.")
    .addStringOption((option) =>
      option
        .setName("voice")
        .setDescription("The OpenAI TTS voice to use.")
        .setRequired(true)
        .addChoices(
          { name: "default from .env", value: "default" },
          { name: "alloy", value: "alloy" },
          { name: "ash", value: "ash" },
          { name: "ballad", value: "ballad" },
          { name: "coral", value: "coral" },
          { name: "echo", value: "echo" },
          { name: "fable", value: "fable" },
          { name: "nova", value: "nova" },
          { name: "onyx", value: "onyx" },
          { name: "sage", value: "sage" },
          { name: "shimmer", value: "shimmer" },
        ),
    ),
  new SlashCommandBuilder()
    .setName("extra_prompt")
    .setDescription("Set or clear an extra runtime style prompt for this server.")
    .addStringOption((option) =>
      option
        .setName("prompt")
        .setDescription('Example: "speak only like a pirate". Omit or use "off" to clear.')
        .setRequired(false)
        .setMaxLength(1000),
    ),
].map((command) => command.toJSON());

export async function registerCommands(config: AppConfig): Promise<void> {
  const rest = new REST({ version: "10" }).setToken(config.discordToken);

  if (config.discordGuildId) {
    await rest.put(
      Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId),
      { body: commandData },
    );
    return;
  }

  await rest.put(Routes.applicationCommands(config.discordClientId), {
    body: commandData,
  });
}
