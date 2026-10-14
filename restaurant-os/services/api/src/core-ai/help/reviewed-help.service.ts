import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { HelpPage, HelpProcedure } from '@restaurant-os/help-catalog';
import { FeatureFlagsService } from '../../feature-flags/feature-flags.service';
import { buildSystemGuide } from './system-guide';

export type ReviewedHelpStep = Readonly<{
  ref: string;
  action: string;
  expect: string;
}>;

export type ReviewedHelpProcedure = Readonly<{
  pageId: string;
  procedureId: string;
  title: string;
  whenToUse: string;
  requiredPermissions: readonly string[];
  provenance: Readonly<{
    kind: 'product_help';
    releaseSha: string;
    contentHash: string;
    reviewedAt: string;
  }>;
  steps: readonly ReviewedHelpStep[];
}>;

@Injectable()
export class ReviewedHelpService {
  constructor(private readonly featureFlags: FeatureFlagsService) {}

  async search(input: {
    tenantId: string;
    query: string;
    permissions: readonly string[];
  }): Promise<ReviewedHelpProcedure[]> {
    if (
      !(await this.featureFlags.isEnabled(
        input.tenantId,
        'HELP_CENTER_ENABLED',
      ))
    ) {
      return [];
    }
    // The API is CommonJS while the shared catalog is ESM. Keep the boundary
    // lazy so Node loads it with the native ESM loader instead of `require`.
    const { HELP_CATALOG } = await import('@restaurant-os/help-catalog');
    return selectReviewedHelp({
      query: input.query,
      permissions: input.permissions,
      releaseSha: HELP_CATALOG.releaseSha,
      pages: HELP_CATALOG.pages,
    });
  }

  /** O mapa estrutural das telas; nao depende de conteudo revisado. */
  async systemGuide(input: {
    query: string;
    permissions: readonly string[];
    /** Nome da tela que deve sair detalhada (ex.: "Cardápio"). */
    screen?: string | null;
  }): Promise<ReturnType<typeof buildSystemGuide>> {
    const { HELP_CATALOG } = await import('@restaurant-os/help-catalog');
    return buildSystemGuide({
      pages: HELP_CATALOG.pages,
      permissions: input.permissions,
      query: input.query,
      screen: input.screen ?? null,
    });
  }
}

export function selectReviewedHelp(input: {
  query: string;
  permissions: readonly string[];
  releaseSha: string;
  pages: readonly HelpPage[];
}): ReviewedHelpProcedure[] {
  const query = normalize(input.query);
  if (queryTokens(query).length === 0) return [];
  return input.pages
    .filter(
      (page) =>
        page.contentStatus === 'REVIEWED' &&
        Boolean(page.reviewedAt && page.owner) &&
        page.audiences.includes('authenticated') &&
        permits(
          page.requiredPermissions,
          page.permissionMode,
          input.permissions,
        ) &&
        page.requiredFlags.every((flag) => flag === 'HELP_CENTER_ENABLED'),
    )
    .flatMap((page) =>
      page.procedures
        .filter(
          (procedure) =>
            procedure.contentStatus === 'REVIEWED' &&
            permits(
              procedure.requiredPermissions,
              procedure.permissionMode,
              input.permissions,
            ),
        )
        .map((procedure) => ({
          page,
          procedure,
          score: score(query, page, procedure),
        })),
    )
    .filter((item) => item.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.procedure.procedureId.localeCompare(right.procedure.procedureId),
    )
    .slice(0, 5)
    .map(({ page, procedure }) => {
      const contentHash = createHash('sha256')
        .update(
          JSON.stringify({
            pageId: page.pageId,
            title: procedure.title,
            whenToUse: procedure.whenToUse,
            preconditions: procedure.preconditions,
            steps: procedure.steps,
            outcome: procedure.outcome,
            troubleshooting: procedure.troubleshooting,
            pagePermissions: page.requiredPermissions,
            pageMode: page.permissionMode,
            procedurePermissions: procedure.requiredPermissions,
            procedureMode: procedure.permissionMode,
          }),
        )
        .digest('hex');
      // Keep one actually granted witness for an any-of rule. Revoking that
      // witness conservatively invalidates history, even if another grant remains.
      const witnesses = (required: readonly string[], mode: 'all' | 'any') =>
        mode === 'all'
          ? [...required]
          : required
              .filter((permission) => input.permissions.includes(permission))
              .slice(0, 1);
      return {
        pageId: page.pageId,
        procedureId: procedure.procedureId,
        title: procedure.title['pt-BR'],
        whenToUse: procedure.whenToUse['pt-BR'],
        requiredPermissions: [
          ...new Set([
            ...witnesses(page.requiredPermissions, page.permissionMode),
            ...witnesses(
              procedure.requiredPermissions,
              procedure.permissionMode,
            ),
          ]),
        ].sort(),
        provenance: {
          kind: 'product_help' as const,
          releaseSha: input.releaseSha,
          contentHash,
          reviewedAt: page.reviewedAt!,
        },
        steps: procedure.steps.map((step, index) => ({
          ref: `help:${input.releaseSha}:${contentHash.slice(0, 16)}:${procedure.procedureId}:${index + 1}`,
          action: step.action['pt-BR'],
          expect: step.expect['pt-BR'],
        })),
      };
    });
}

function permits(
  required: readonly string[],
  mode: 'all' | 'any',
  available: readonly string[],
) {
  if (required.length === 0) return true;
  const granted = new Set(available);
  return mode === 'all'
    ? required.every((permission) => granted.has(permission))
    : required.some((permission) => granted.has(permission));
}

function score(query: string, page: HelpPage, procedure: HelpProcedure) {
  const tokens = queryTokens(query);
  const fields = [
    procedure.title['pt-BR'],
    page.title['pt-BR'],
    ...page.synonyms['pt-BR'],
    procedure.whenToUse['pt-BR'],
  ].map(normalize);
  const words = fields.map((field) => field.split(' '));
  const matches = (token: string, word: string) =>
    token === word || (token.length >= 4 && word.startsWith(token));
  const covered = tokens.filter((token) =>
    words.some((field) => field.some((word) => matches(token, word))),
  );
  // Function words and arbitrary substrings must not retrieve unrelated help.
  // Prefer abstention when most meaningful query terms have no evidence.
  if (!covered.length || covered.length / tokens.length < 2 / 3) return 0;
  return (
    words.reduce(
      (total, field, index) =>
        total +
        tokens.filter((token) => field.some((word) => matches(token, word)))
          .length *
          (index === 0 ? 4 : 1),
      0,
    ) + (fields[0] === query ? 20 : 0)
  );
}

const STOP_WORDS = new Set(
  'a ao aos as o os um uma de da das do dos em na nas no nos e ou eu voce meu minha como fazer faco para por que qual quais quando onde favor preciso quero posso isso esse essa pelo pela com sem'.split(
    ' ',
  ),
);
function queryTokens(query: string): string[] {
  return [
    ...new Set(
      query
        .split(' ')
        .filter((token) => token.length >= 2 && !STOP_WORDS.has(token)),
    ),
  ];
}

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
