import {
  ChatInputCommandInteraction,
  Client,
  Events,
  GatewayIntentBits,
  GuildMember,
  MessageFlags,
} from "discord.js";
import OpenAI from "openai";
import { RageSession, formatReport } from "./audio.js";
import { registerCommands } from "./commands.js";
import { loadConfig, type AppConfig } from "./config.js";

const config = loadConfig();
const openai = new OpenAI({ apiKey: config.openaiApiKey });
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});
const sessions = new Map<string, RageSession>();

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});

client.on("interactionCreate", async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    await handleCommand(interaction);
  } catch (error) {
    console.error("Command failed:", error);
    await replySafely(interaction, "Command failed. Check the bot logs for details.");
  }
});

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) {
    await interaction.reply({
      content: "Use this bot from a server, not a DM.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!(await isAllowed(interaction, config))) {
    await interaction.reply({
      content: "Nope. You are not on the allowlist for this bot.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const session = getSession(interaction.guildId);

  switch (interaction.commandName) {
    case "join": {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const message = await session.join(interaction.member);
      await interaction.editReply(message);
      return;
    }

    case "watch": {
      const target = interaction.options.getUser("target", true);
      if (target.bot) {
        await interaction.reply({
          content: "Pick a human target, not a bot.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const message = await session.watch(interaction.member, target.id, interaction.channelId);
      await interaction.editReply(`${message} Make sure they opted in.`);
      return;
    }

    case "stop":
      await interaction.reply({
        content: session.stop(),
        flags: MessageFlags.Ephemeral,
      });
      return;

    case "leave":
      await interaction.reply({
        content: session.leave(),
        flags: MessageFlags.Ephemeral,
      });
      return;

    case "status":
      await interaction.reply({
        content: session.status(),
        flags: MessageFlags.Ephemeral,
      });
      return;

    case "set_voice": {
      const voice = interaction.options.getString("voice", true);
      await interaction.reply({
        content: session.setTtsVoice(voice === "default" ? undefined : voice),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    case "extra_prompt": {
      const prompt = interaction.options.getString("prompt") ?? undefined;
      await interaction.reply({
        content: session.setExtraPrompt(prompt),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    case "rage_report": {
      const latest = session.latest();
      await interaction.reply(latest ? formatReport(latest) : "No rage report yet.");
      return;
    }

    default:
      await interaction.reply({
        content: "Unknown command.",
        flags: MessageFlags.Ephemeral,
      });
  }
}

async function isAllowed(
  interaction: ChatInputCommandInteraction<"cached">,
  appConfig: AppConfig,
): Promise<boolean> {
  if (appConfig.allowedUserIds.has(interaction.user.id)) {
    return true;
  }

  if (appConfig.allowedRoleIds.size === 0) {
    return false;
  }

  const member =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);

  return member.roles.cache.some((role) => appConfig.allowedRoleIds.has(role.id));
}

function getSession(guildId: string): RageSession {
  const existing = sessions.get(guildId);
  if (existing) return existing;

  const session = new RageSession(client, config, openai, guildId);
  sessions.set(guildId, session);
  return session;
}

async function replySafely(
  interaction: ChatInputCommandInteraction,
  content: string,
): Promise<void> {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(content).catch(() => undefined);
    return;
  }

  await interaction
    .reply({ content, flags: MessageFlags.Ephemeral })
    .catch(() => undefined);
}

await registerCommands(config);
await client.login(config.discordToken);
