/**
 * O TETO GLOBAL DA NOTA (D9): nada liga sozinho em producao.
 *
 * Tres variaveis, validadas no boot por `config/env.schema.ts`:
 *   NFCE_ISSUANCE_ENABLED     `true` abre o trilho para alguma filial ligar;
 *   NFCE_ISSUANCE_ENV         `homologation` | `production`;
 *   NFCE_CERTIFICATION_STATE  o boot ja recusa ligar um ambiente que a
 *                             certificacao nao cobre.
 *
 * Aqui so se le o resultado: o teto esta aberto? E aberto para producao? O
 * perfil da filial so aceita `PRODUCAO` com o teto aberto para producao, e a
 * prontidao diz quando o que falta e com a equipe do MaWall, e nao com o
 * restaurante.
 */
export type FiscalIssuanceCeiling = {
  /** O trilho aceita alguma filial ligada. */
  open: boolean;
  /** O ambiente que o trilho cobre. */
  environment: 'homologation' | 'production';
  /** Uma filial pode escolher a SEFAZ de producao. */
  productionAllowed: boolean;
};

type ConfigReader = { get<T = unknown>(key: string): T | undefined };

export function readFiscalIssuanceCeiling(
  config: ConfigReader | null | undefined,
): FiscalIssuanceCeiling {
  const flag = (key: string) => text(config?.get<unknown>(key)).toLowerCase();
  const open = flag('NFCE_ISSUANCE_ENABLED') === 'true';
  const environment =
    flag('NFCE_ISSUANCE_ENV') === 'production' ? 'production' : 'homologation';
  // Fecha por padrao: so `PRODUCTION_CERTIFIED` explicito libera producao,
  // mesmo que o boot ja tenha recusado a combinacao incoerente.
  const certifiedForProduction =
    text(config?.get<unknown>('NFCE_CERTIFICATION_STATE')) ===
    'PRODUCTION_CERTIFIED';
  return {
    open,
    environment,
    productionAllowed:
      open && environment === 'production' && certifiedForProduction,
  };
}

/** A variavel como texto; o que nao e texto nem booleano conta como ausente. */
function text(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return String(value);
  return '';
}
