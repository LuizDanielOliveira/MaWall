import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type BranchFiscalProfile } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { UpdateFiscalProfileDto } from './dto/fiscal-profile.dto';
import {
  activeBranchRequired,
  enabledProfileLocked,
  postalCodeInvalid,
  postalCodeNotFound,
  postalCodeUnavailable,
  productionClosed,
  profileInvalid,
  rethrowFiscalStorageError,
} from './fiscal-errors';
import { readFiscalIssuanceCeiling } from './fiscal-issuance-ceiling';
import {
  crossProfileErrors,
  defaultFiscalProfile,
  FISCAL_PROFILE_FIELDS,
  missingProfileFields,
  readProfilePatch,
  type FiscalProfileField,
  type FiscalProfileFields,
} from './fiscal-profile-rules';
import { lookupFiscalPostalCode } from './fiscal-postal-code';
import {
  beginFiscalConfigurationChange,
  recordFiscalConfigurationChange,
} from './fiscal-configuration';

/**
 * Com a nota LIGADA, o que este PUT nao muda (alem de nao deixar o emitente
 * pela metade): o CNPJ, a IE e o regime sao o cadastro da empresa na Focus
 * (`inscricao_estadual` e `regime_tributario`), e o regime ainda decide quais
 * codigos cada produto precisa (CSOSN ou CST); o ambiente da SEFAZ decide se
 * a venda sai com valor fiscal (D9: nada vai a producao, nem volta a
 * homologacao, sem o assistente do F6); a serie mexe na numeracao da Focus.
 * Trocar qualquer um deles e recadastrar a empresa: e do assistente do F6.
 */
export const FISCAL_ENABLED_LOCKED_FIELDS = [
  'cnpj',
  'stateRegistration',
  'taxRegime',
  'sefazEnvironment',
  'nfceSeries',
] as const satisfies readonly FiscalProfileField[];

/**
 * O EMITENTE DA NOTA DA FILIAL (nota fiscal, passo F1).
 *
 * A nota e OPCIONAL: a filial opera sem nenhuma linha aqui, e o cadastro e
 * salvo aos poucos (cada PUT muda so o que mandou). O que este servico NAO
 * faz, de proposito: cadastrar a empresa na Focus, guardar o certificado e
 * ligar a nota. Isso e do assistente do passo F6, dentro do teto global (D9).
 *
 * Sem segundo fator aqui: o cadastro nao move dinheiro nem liga nada, e o
 * dono quer "no maximo 1 dia ou horas" do interesse ao uso. A trilha de
 * auditoria guarda quem mudou o que.
 */
@Injectable()
export class FiscalProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async getProfile(user: JwtPayload) {
    const branchId = branchOf(user);
    const row = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
    });
    return this.view(row);
  }

  async updateProfile(user: JwtPayload, dto: UpdateFiscalProfileDto) {
    const branchId = branchOf(user);
    const { patch, errors } = readProfilePatch(
      dto as unknown as Record<string, unknown>,
    );
    if (errors.length > 0) throw profileInvalid(errors);
    const ceiling = readFiscalIssuanceCeiling(this.configService);

    const outcome = await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId: user.tenantId, branchId };
      await beginFiscalConfigurationChange(tx, scope, {
        actorId: user.sub,
        reason: 'PROFILE_EDITED',
      });
      const existing = await tx.branchFiscalProfile.findUnique({
        where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
        select: { id: true },
      });
      if (!existing) {
        // O PUT que nao muda nada nao cria a linha: a filial segue "sem
        // cadastro" (`exists: false`), sem trilha e sem aviso.
        const fresh = defaultFiscalProfile();
        if (changedProfileFields(fresh, { ...fresh, ...patch }).length === 0) {
          return { row: null, changedFields: [] as FiscalProfileField[] };
        }
        // A linha nasce na primeira gravacao; o `ON CONFLICT DO NOTHING` deixa
        // dois PUTs simultaneos da primeira vez convergirem na MESMA linha.
        await tx.branchFiscalProfile.createMany({
          data: [{ tenantId: user.tenantId, branchId }],
          skipDuplicates: true,
        });
      }
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "BranchFiscalProfile"
        WHERE "tenantId" = ${user.tenantId} AND "branchId" = ${branchId}
        FOR UPDATE
      `);
      const current = await tx.branchFiscalProfile.findUniqueOrThrow({
        where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
      });
      const before = profileFields(current);
      const merged: FiscalProfileFields = { ...before, ...patch };
      const changedFields = changedProfileFields(before, merged);

      // D9: a SEFAZ de producao so com o teto global aberto para producao. So
      // a MUDANCA para producao e recusada: a filial que ja esta em producao
      // (e o formulario que reenvia tudo) continua editando o resto mesmo com
      // o teto fechado num incidente.
      if (
        changedFields.includes('sefazEnvironment') &&
        merged.sefazEnvironment === 'PRODUCAO' &&
        !ceiling.productionAllowed
      ) {
        throw productionClosed();
      }

      const cross = crossProfileErrors(merged);
      if (cross.length > 0) throw profileInvalid(cross);

      if (current.issuanceEnabledAt) {
        // Ligada, o emitente nao pode ficar pela metade (o banco recusaria
        // com a `_enabled_check`), e o que liga a nota e do F6.
        const locked: string[] = [
          ...missingProfileFields(merged),
          ...FISCAL_ENABLED_LOCKED_FIELDS.filter((field) =>
            changedFields.includes(field),
          ),
        ];
        if (locked.length > 0) throw enabledProfileLocked([...new Set(locked)]);
      }

      if (changedFields.length === 0) return { row: current, changedFields };

      const data: Prisma.BranchFiscalProfileUncheckedUpdateInput = {};
      for (const field of changedFields) {
        writeField(data, field, merged[field]);
      }
      const row = await tx.branchFiscalProfile
        .update({
          where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
          data,
        })
        .catch(rethrowFiscalStorageError);

      await recordFiscalConfigurationChange(
        tx,
        scope,
        {
          actorId: user.sub,
          reason: 'PROFILE_EDITED',
        },
        {
          profile: true,
          categoryIds: [],
          productIds: [],
          refreshContext:
            changedFields.includes('state') ||
            changedFields.includes('taxRegime'),
        },
      );

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'settings.fiscal.profile.updated',
        entity: 'BranchFiscalProfile',
        entityId: row.id,
        before: toJson(subset(before, changedFields)),
        after: toJson(subset(merged, changedFields)),
        metadata: toJson({ changedFields }),
      });
      return { row, changedFields };
    });

    if (outcome.changedFields.length > 0) {
      const announce = () =>
        this.realtimeService.emitToBranch(
          user.tenantId,
          branchId,
          'settings.fiscal.updated',
          { changedFields: outcome.changedFields },
        );
      if (!this.prisma.deferAfterCommitIfActive(announce)) announce();
    }
    return this.view(outcome.row);
  }

  /** CEP -> endereco com o codigo IBGE do municipio, para preencher o emitente. */
  async lookupPostalCode(raw: string, fetchImpl?: typeof fetch) {
    const lookup = await lookupFiscalPostalCode(raw, fetchImpl);
    switch (lookup.status) {
      case 'found':
        return lookup.address;
      case 'invalid':
        throw postalCodeInvalid();
      case 'not_found':
        throw postalCodeNotFound();
      case 'unavailable':
        throw postalCodeUnavailable();
    }
  }

  private view(row: BranchFiscalProfile | null) {
    const ceiling = readFiscalIssuanceCeiling(this.configService);
    const fields = row ? profileFields(row) : defaultFiscalProfile();
    return {
      exists: row !== null,
      ...fields,
      missingFields: missingProfileFields(fields),
      issuerProvider: 'FOCUS_NFE' as const,
      issuerCompanyRegistered: Boolean(row?.issuerCompanyRef),
      certificateValidUntil: row?.certificateValidUntil ?? null,
      issuanceEnabledAt: row?.issuanceEnabledAt ?? null,
      updatedAt: row?.updatedAt ?? null,
      ceiling,
    };
  }
}

function branchOf(user: JwtPayload) {
  if (!user.branchId) throw activeBranchRequired();
  return user.branchId;
}

function profileFields(row: BranchFiscalProfile): FiscalProfileFields {
  const text = (value: string | null) => value?.trim() || null;
  return {
    cnpj: text(row.cnpj),
    stateRegistration: text(row.stateRegistration),
    taxRegime: row.taxRegime,
    legalName: text(row.legalName),
    tradeName: text(row.tradeName),
    addressStreet: text(row.addressStreet),
    addressNumber: text(row.addressNumber),
    addressComplement: text(row.addressComplement),
    addressDistrict: text(row.addressDistrict),
    addressPostalCode: text(row.addressPostalCode),
    cityIbgeCode: text(row.cityIbgeCode),
    cityName: text(row.cityName),
    state: text(row.state),
    nfceSeries: row.nfceSeries,
    sefazEnvironment:
      row.sefazEnvironment as FiscalProfileFields['sefazEnvironment'],
    serviceFeeMode: row.serviceFeeMode as FiscalProfileFields['serviceFeeMode'],
    deliveryFeeMode:
      row.deliveryFeeMode as FiscalProfileFields['deliveryFeeMode'],
    residualLineMode:
      row.residualLineMode as FiscalProfileFields['residualLineMode'],
    nonProductLineCodes:
      row.nonProductLineCodes &&
      typeof row.nonProductLineCodes === 'object' &&
      !Array.isArray(row.nonProductLineCodes)
        ? row.nonProductLineCodes
        : null,
  };
}

function writeField(
  data: Prisma.BranchFiscalProfileUncheckedUpdateInput,
  field: FiscalProfileField,
  value: FiscalProfileFields[FiscalProfileField],
) {
  if (field === 'nonProductLineCodes') {
    data.nonProductLineCodes = value === null ? Prisma.DbNull : value;
    return;
  }
  (data as Record<string, unknown>)[field] = value;
}

function changedProfileFields(
  before: FiscalProfileFields,
  after: FiscalProfileFields,
): FiscalProfileField[] {
  return FISCAL_PROFILE_FIELDS.filter(
    (field) => stable(before[field]) !== stable(after[field]),
  );
}

/** Comparacao estavel (o JSON das linhas sem produto nao tem ordem de chave). */
function stable(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map(
      (key) =>
        `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`,
    )
    .join(',')}}`;
}

function subset(source: FiscalProfileFields, fields: readonly string[]) {
  return Object.fromEntries(
    fields.map((field) => [field, source[field as FiscalProfileField]]),
  );
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}
