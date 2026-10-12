import { Injectable } from '@nestjs/common';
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
  return input.pages
    .filter(
      (page) =>
        page.contentStatus === 'REVIEWED' &&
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
    .filter((item) => !query || item.score > 0)
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.procedure.procedureId.localeCompare(right.procedure.procedureId),
    )
    .slice(0, 5)
    .map(({ page, procedure }) => ({
      pageId: page.pageId,
      procedureId: procedure.procedureId,
      title: procedure.title['pt-BR'],
      whenToUse: procedure.whenToUse['pt-BR'],
      steps: procedure.steps.map((step, index) => ({
        ref: `help:${input.releaseSha}:${procedure.procedureId}:${index + 1}`,
        action: step.action['pt-BR'],
        expect: step.expect['pt-BR'],
      })),
    }));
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
  if (!query) return 1;
  const haystack = normalize(
    [
      page.pageId,
      page.title['pt-BR'],
      procedure.procedureId,
      procedure.title['pt-BR'],
      procedure.whenToUse['pt-BR'],
    ].join(' '),
  );
  return query
    .split(' ')
    .filter(Boolean)
    .reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0);
}

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
