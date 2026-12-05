import { type ComponentHandler, customId, UserFacingError } from '@arkhon/shared';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import type { RosterRole } from '../roster/types.js';
import { RosterUserNotFoundError } from '../roster/client.js';
import { type RosterContext, callRoster } from '../context.js';
import type { Subcommand } from './types.js';

const LINK_CODE_PATTERN = /^[A-Z0-9-]{6,32}$/;

const NEXT_STEPS: Record<RosterRole, string> = {
  pilot: 'Try `/roster today`, `/roster missions`, `/roster schedule`, `/roster earnings`, or `/roster stats`.',
  client: 'Try `/roster jobs` to follow your bookings, or `/roster job id:<number>` for live progress.',
  admin: 'Try `/roster jobs` or `/roster status`.',
};

/** The `/roster link` confirmation. Exported for tests. */
export function linkConfirmation(displayName: string, role: RosterRole, certaDisplayName: string | null): string {
  const lines = [
    `Linked to Roster as **${displayName}** (${role} account). ${NEXT_STEPS[role]}`,
    'Updates about your jobs arrive by DM. Choose which ones with `/roster alerts`.',
  ];
  if (certaDisplayName) {
    lines.push(
      role === 'pilot'
        ? `You're also linked to Certa as **${certaDisplayName}**, so log the flights you fly for Roster jobs with \`/log\`.`
        : `You're also linked to Certa as **${certaDisplayName}**.`,
    );
  }
  return lines.join('\n');
}

export function linkSubcommand(context: RosterContext): Subcommand {
  return {
    name: 'link',
    build: (sub) =>
      sub
        .setName('link')
        .setDescription('Link your Discord account using a one-time code from Roster')
        .addStringOption((option) =>
          option.setName('code').setDescription('One-time code from Roster → Settings → Discord').setRequired(true).setMaxLength(32),
        ),
    async execute(interaction) {
      const code = interaction.options.getString('code', true).trim().toUpperCase().replace(/\s+/g, '');
      if (!LINK_CODE_PATTERN.test(code)) {
        throw new UserFacingError('That does not look like a Roster link code. Copy the code exactly as shown in Roster.');
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await callRoster(context, 'redeemLinkCode', () => context.roster.redeemLinkCode(code, interaction.user.id));
      await context.store.upsertLink({
        discordUserId: interaction.user.id,
        rosterUserId: result.rosterUserId,
        displayName: result.displayName,
        role: result.role,
      });
      context.logger.info('Linked Roster account', { discordUserId: interaction.user.id, rosterUserId: result.rosterUserId, role: result.role });
      await interaction.editReply(
        linkConfirmation(result.displayName, result.role, context.certaLinks.displayName(interaction.user.id)),
      );
    },
  };
}

export const ACCOUNT_PREFIX = 'roster-account';

export function unlinkSubcommand(context: RosterContext): Subcommand {
  return {
    name: 'unlink',
    build: (sub) => sub.setName('unlink').setDescription('Remove the link between your Discord and Roster accounts'),
    async execute(interaction) {
      if (!(await context.store.getLink(interaction.user.id))) {
        await interaction.reply({
          content: "Your Discord account isn't linked to Roster, so there was nothing to remove.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      // Unlinking changes the account on Roster too, so it is confirmed first.
      await interaction.reply({
        content:
          'Unlink Discord from Roster? The bot stops showing your Roster data and stops sending you DMs. ' +
          'Your Roster account and bot settings are kept, and you can link again any time.',
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(customId(ACCOUNT_PREFIX, 'unlink')).setLabel('Unlink').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(customId(ACCOUNT_PREFIX, 'cancel')).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    },
  };
}

export function accountComponent(context: RosterContext): ComponentHandler {
  return {
    prefix: ACCOUNT_PREFIX,
    async handleButton(interaction, [action]) {
      if (action === 'cancel') {
        await interaction.update({ content: 'Cancelled. You are still linked.', components: [] });
        return;
      }
      if (action !== 'unlink') return;
      const link = await context.store.getLink(interaction.user.id);
      if (!link) {
        await interaction.update({ content: "You're already unlinked.", components: [] });
        return;
      }
      await interaction.update({ content: 'Unlinking…', components: [] });
      try {
        await context.roster.unlinkAccount(link.rosterUserId);
      } catch (error) {
        // Already gone on Roster is fine; anything else is logged and the local
        // link is still removed, so the user is never stuck linked.
        if (!(error instanceof RosterUserNotFoundError)) {
          context.logger.warn('Could not unlink on Roster; removed locally', { discordUserId: link.discordUserId, error });
        }
      }
      await context.store.deleteLink(link.discordUserId);
      context.logger.info('Unlinked Roster account', { discordUserId: link.discordUserId });
      await interaction.editReply('Your Discord account is no longer linked to Roster, and Roster DMs have stopped.');
    },
  };
}
