import {
  IsBoolean,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

/**
 * O corpo de todo degrau da escada de encerramento.
 *
 * A validacao aqui e de FORMA, e nao de autoridade: quem decide se a
 * confirmacao vale e `TenantLifecycleService`, comparando em tempo constante
 * contra a string derivada do proprio cliente. Este DTO so garante que uma
 * requisicao malformada morra na borda, sem chegar a abrir transacao.
 */
export class TenantLifecycleDto {
  /**
   * Confirmacao derivada: `VERBO|<tenantId>|<slug>`, e no degrau da
   * anonimizacao `ANONIMIZAR|<versao da politica>|<tenantId>|<slug>`. A tela
   * recebe a string pronta em `GET /platform/tenants/:id/lifecycle` e pede que
   * o operador a digite.
   */
  @IsString()
  @Length(20, 220)
  @Matches(/^(SUSPENDER|REATIVAR|ENCERRAR|ANONIMIZAR)\|[A-Za-z0-9|._:-]+$/)
  confirmation!: string;

  /**
   * Por que este cliente esta sendo encerrado. Obrigatorio, e vai para o
   * `AuditLog` e para a propria linha do tenant: um encerramento sem motivo
   * escrito e um encerramento que ninguem consegue explicar depois.
   */
  @IsString()
  @Length(10, 500)
  reason!: string;

  /**
   * SO NA SUSPENSAO. Corta com caixa aberto ou atendimento em curso — e
   * registra na auditoria quantos ficaram abertos, para que o numero da gaveta
   * seja reconstituivel. Existe apenas no degrau que nao destroi nada e volta
   * com um clique; encerrar contrato e anonimizar nao aceitam atalho.
   */
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
