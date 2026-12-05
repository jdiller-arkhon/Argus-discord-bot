import { type RosterContext, callRoster } from '../context.js';
import { statusEmbed } from '../embeds.js';
import type { Subcommand } from './types.js';

export function statusSubcommand(context: RosterContext): Subcommand {
  return {
    name: 'status',
    build: (sub) => sub.setName('status').setDescription('Show current Roster service health'),
    async execute(interaction) {
      // Status is public information, so the reply is visible to the channel.
      await interaction.deferReply();
      const status = await callRoster(context, 'getServiceStatus', () => context.roster.getServiceStatus());
      const channel = context.config.env.ROSTER_STATUS_CHANNEL_ID;
      await interaction.editReply({
        embeds: [statusEmbed(status)],
        content: channel ? `Live updates post in <#${channel}>.` : undefined,
        allowedMentions: { parse: [] },
      });
    },
  };
}
