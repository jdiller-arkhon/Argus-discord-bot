import { MessageFlags } from 'discord.js';
import { type RosterContext, callRoster, requirePilot } from '../context.js';
import { credentialsEmbed, earningsEmbed } from '../embeds.js';
import type { Subcommand } from './types.js';

export function earningsSubcommand(context: RosterContext): Subcommand {
  return {
    name: 'earnings',
    build: (sub) => sub.setName('earnings').setDescription('Pilots: pending and recent payouts'),
    async execute(interaction) {
      const link = await requirePilot(context, interaction.user.id);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const earnings = await callRoster(context, 'getEarnings', () => context.roster.getEarnings(link.rosterUserId), link.discordUserId);
      await interaction.editReply({ embeds: [earningsEmbed(link.displayName, earnings, context.now().toISODate()!)] });
    },
  };
}

export function credentialsSubcommand(context: RosterContext): Subcommand {
  return {
    name: 'credentials',
    build: (sub) => sub.setName('credentials').setDescription('Pilots: verification status and credential expiry dates'),
    async execute(interaction) {
      const link = await requirePilot(context, interaction.user.id);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const summary = await callRoster(context, 'getCredentials', () => context.roster.getCredentials(link.rosterUserId), link.discordUserId);
      await interaction.editReply({ embeds: [credentialsEmbed(link.displayName, summary, context.now().toISODate()!)] });
    },
  };
}
