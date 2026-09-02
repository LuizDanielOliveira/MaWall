import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import {
  TenantContextService,
  type SystemScopeRequest,
} from '../database/tenant-context.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  globalDataClasses,
  RETENTION_DATA_CLASSES,
  RETENTION_RESOURCES,
  type RetentionDataClass,
} from './retention-policy';
import {
  RetentionService,
  retentionPurgeConfirmation,
} from './retention.service';

/**
 * O RELOGIO DA RETENCAO — que ate 26/08/2026 nao existia.
 *
 * O motor de retencao esta completo desde julho: politica versionada, arquivo
 * cifrado, legal hold, transacao Repeatable Read, lock por tenant, confirmacao
 * exata por escopo. O que nao existia era QUEM O CHAMA. `RetentionService` nao
 * aparecia em modulo nenhum do Nest — so no CLI —, o que significa que o TTL
 * de dado pessoal so acontecia se um humano lembrasse de rodar um comando.
 *
 * A auditoria escreveu isso em uma frase: "a execucao e humana, nao um job
 * monitorado. Codigo de retencao nao equivale sozinho a conformidade LGPD."
 * Um prazo de guarda que depende de alguem lembrar nao e um prazo de guarda.
 *
 * O QUE ESTE RELOGIO NAO FAZ, e por que.
 *
 * Ele nao arquiva. `archive()` exige diretorio de saida e MATERIAL DE CHAVE de
 * cifragem em memoria, e um processo de API que carrega chave de arquivo morto
 * o tempo todo e uma superficie nova para um ganho que o CLI ja entrega. O
 * arquivamento continua sendo operacao deliberada, com humano e chave.
 *
 * Ele nao decide o que apagar. As classes vem da POLITICA, derivadas e nao
 * listadas: uma classe so entra se TODOS os seus recursos forem `DELETE`. Ver
 * `classesPurgaveis` — a lista literal seria a forma de, um dia, apagar
 * auditoria porque alguem mudou a disposicao de um recurso e esqueceu daqui.
 *
 * Ele nao contorna legal hold. `purge()` recusa sozinho e devolve
 * `skippedByLegalHold`; o relogio REGISTRA a recusa em vez de silencia-la,
 * porque um hold que bloqueia sem deixar rastro vira, meses depois, "a
 * retencao esta rodando?" sem resposta.
 */

/**
 * Escopo de sistema do relogio.
 *
 * A varredura atravessa TODOS os tenants por natureza — o prazo de guarda e
 * uma obrigacao da plataforma, nao um pedido de um cliente —, e sob
 * `TENANT_GUARD_MODE=enforce` uma leitura sem tenant e recusada. Owner proprio
 * e nao o do CLI: quem le a auditoria de escopo precisa distinguir "um humano
 * rodou um comando" de "o relogio passou", que sao eventos com donos
 * diferentes.
 */
export const RETENTION_SCHEDULER_SYSTEM_SCOPE = {
  name: 'data-retention-administration',
  owner: 'RetentionMonitor.tick',
  reason:
    'Executar a purga automatica de retencao (TTL de dado pessoal) em todos os tenants ativos',
} as const satisfies SystemScopeRequest;

/** Uma vez por dia. A politica conta em DIAS; horas nao mudam nenhum corte. */
const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1_000;

/**
 * Teto por (tenant, classe) em cada passagem.
 *
 * `purge()` ja limita a 1.000 por chamada, e este numero e menor de proposito.
 * A purga roda em transacao `Serializable`: um lote grande segura linhas por
 * mais tempo e transforma a faxina num incidente de contencao no meio do
 * turno. Sobra fica para a proxima passagem — o backlog drena em dias, e um
 * prazo de guarda que atrasa um dia continua sendo um prazo de guarda.
 */
const DEFAULT_BATCH = 200;

/**
 * A PRIMEIRA VARREDURA E NO BOOT — 02/09/2026.
 *
 * Ate aqui a primeira passagem so vinha DEPOIS de um intervalo inteiro (24 h).
 * Um processo que reinicia antes disso — deploy diario, OOM, rollout — zera o
 * contador, e a purga pode simplesmente nunca acontecer: o relogio existia,
 * estava ligado, e nao batia. A auditoria (LGPD-01) apontou isso como a causa
 * de uma retencao declarada em documento e nunca executada.
 *
 * Atraso base curto: o boot precisa terminar (pool, migracoes, readiness)
 * antes de uma transacao `Serializable` entrar na fila. Jitter por cima: varias
 * replicas sobem juntas num deploy e, sem espalhar, disputariam o mesmo tenant
 * no mesmo segundo — `purge()` recusa a segunda e ela viraria uma linha de
 * falha no log a cada deploy.
 *
 * POR QUE NAO HA TRAVA DE LIDER GLOBAL (a mesma razao da regua de cobranca):
 * `LeaderLockService` embrulha o trabalho numa transacao, e cada `purge()`
 * abre a PROPRIA, com `pg_try_advisory_xact_lock` POR TENANT dentro dela. A
 * serializacao certa ja existe la, na granularidade certa: dois processos
 * varrendo tenants diferentes e paralelismo util; o mesmo tenant, um deles
 * recua. O jitter reduz o recuo a excecao.
 */
const DEFAULT_BOOT_DELAY_MS = 30_000;
const DEFAULT_BOOT_JITTER_MS = 60_000;

/** Quem assina a linha de auditoria de cada purga automatica. */
const REQUESTED_BY = 'system:retention-monitor';

/**
 * As classes que a POLITICA autoriza apagar, derivadas dela.
 *
 * `purge()` recusa uma classe em que qualquer recurso nao seja `DELETE` — e a
 * recusa e a certa: uma classe mista significa que alguem ainda nao decidiu o
 * que fazer com parte dela. Derivar aqui e o que impede o relogio de bater
 * numa parede toda noite, e — mais importante — o que impede a lista literal
 * de sobreviver a uma mudanca de disposicao que ninguem replicou.
 */
export function classesPurgaveis(): RetentionDataClass[] {
  return RETENTION_DATA_CLASSES.filter((dataClass) => {
    const recursos = RETENTION_RESOURCES.filter(
      (resource) => resource.dataClass === dataClass,
    );
    return (
      recursos.length > 0 &&
      recursos.every((resource) => resource.disposition === 'DELETE')
    );
  });
}

/**
 * A VARREDURA TEM DOIS LACOS, e nao um — 30/08/2026.
 *
 * `classesPurgaveis()` responde "o que pode ser apagado". Ela nao responde
 * "quantas vezes", e essa e a pergunta nova. Uma classe de tenant e varrida
 * UMA VEZ POR CONTA; uma classe global, UMA VEZ, ponto.
 *
 * Se a classe global entrasse no laco de tenants, ela seria apagada na
 * primeira conta da ordem alfabetica e devolveria zero em todas as outras — e
 * o `RetentionRun` daquela primeira conta creditaria linhas que nunca foram
 * dela. Pior que o numero errado: a purga rodaria carimbada com o nome de um
 * cliente que nao tem nada a ver com o dado.
 *
 * A separacao aqui e derivada da politica, e nao listada: `resourceScope` de
 * cada recurso decide, e `assertScopeHomogeneity` ja garantiu no boot que uma
 * classe nao mistura os dois.
 */
export function classesPurgaveisPorTenant(): RetentionDataClass[] {
  const globais = new Set<RetentionDataClass>(globalDataClasses());
  return classesPurgaveis().filter((dataClass) => !globais.has(dataClass));
}

export function classesPurgaveisGlobais(): RetentionDataClass[] {
  const purgaveis = new Set<RetentionDataClass>(classesPurgaveis());
  return globalDataClasses().filter((dataClass) => purgaveis.has(dataClass));
}

export type RetentionSweepReport = {
  tenants: number;
  purges: number;
  deleted: number;
  blockedByHold: number;
  failures: number;
};

@Injectable()
export class RetentionMonitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionMonitor.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private running = false;
  private intervalMs = DEFAULT_INTERVAL_MS;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly retention: RetentionService,
  ) {}

  onModuleInit() {
    /*
     * DUAS CHAVES EM SERIE, e a segunda nao e minha.
     *
     * `RETENTION_PURGE_ENABLED` e a mesma trava que `purge()` cobra de qualquer
     * chamador, CLI incluso: sem ela, cada tentativa deste relogio viraria uma
     * excecao por tenant e por classe, todo dia. Conferir aqui transforma isso
     * numa linha de log dizendo que o relogio esta parado, que e o que um
     * operador precisa ler.
     */
    if (!this.habilitado()) {
      this.logger.log('Relogio de retencao desabilitado (flag)');
      return;
    }
    this.intervalMs = this.lerInteiro(
      'RETENTION_SWEEP_INTERVAL_MS',
      DEFAULT_INTERVAL_MS,
    );
    this.active = true;
    const primeiraEmMs = this.atrasoDaPrimeiraVarredura();
    this.scheduleNext(primeiraEmMs);
    this.logger.log(
      `Relogio de retencao ativo (primeira varredura em ${primeiraEmMs}ms, intervalo=${this.intervalMs}ms, classes por tenant=${classesPurgaveisPorTenant().join(',')}, classes globais=${classesPurgaveisGlobais().join(',') || 'nenhuma'})`,
    );
  }

  onModuleDestroy() {
    this.active = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<RetentionSweepReport> {
    const vazio: RetentionSweepReport = {
      tenants: 0,
      purges: 0,
      deleted: 0,
      blockedByHold: 0,
      failures: 0,
    };
    /*
     * REENTRANCIA: uma varredura que passou do intervalo nao ganha outra em
     * cima. A purga e idempotente por natureza (apaga o que ja venceu), entao
     * a sobreposicao nao apagaria nada a mais — mas dobraria a pressao de
     * `Serializable` exatamente quando o banco ja esta lento, que e como uma
     * lentidao vira uma queda.
     */
    if (this.running) return vazio;
    if (!this.habilitado()) return vazio;
    this.running = true;
    try {
      const relatorio = await this.varrer();
      /*
       * SO REGISTRA PASSAGEM QUE FEZ ALGUMA COISA — ou que FALHOU.
       *
       * Uma linha por dia dizendo "zero" treina quem le a ignorar o log, e e
       * nele que a primeira purga bloqueada por legal hold vai aparecer. Falha
       * e bloqueio entram sempre, porque os dois pedem alguem.
       */
      if (
        relatorio.deleted > 0 ||
        relatorio.blockedByHold > 0 ||
        relatorio.failures > 0
      ) {
        this.logger.log(
          JSON.stringify({ event: 'retention_sweep', ...relatorio }),
        );
      }
      return relatorio;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'retention_sweep_failed',
          ...safeErrorDescriptor(error),
        }),
      );
      return { ...vazio, failures: 1 };
    } finally {
      this.running = false;
    }
  }

  private async varrer(): Promise<RetentionSweepReport> {
    const classes = classesPurgaveisPorTenant();
    const globais = classesPurgaveisGlobais();
    const relatorio: RetentionSweepReport = {
      tenants: 0,
      purges: 0,
      deleted: 0,
      blockedByHold: 0,
      failures: 0,
    };
    if (classes.length === 0 && globais.length === 0) return relatorio;

    const tenantIds = await this.tenantContext.runWithSystemScope(
      { ...RETENTION_SCHEDULER_SYSTEM_SCOPE, subject: 'sweep.discovery' },
      async () => {
        const linhas = await this.prisma.tenant.findMany({
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        return linhas.map((linha) => linha.id);
      },
    );
    relatorio.tenants = tenantIds.length;

    const batchSize = Math.max(
      1,
      Math.min(1_000, this.lerInteiro('RETENTION_SWEEP_BATCH', DEFAULT_BATCH)),
    );

    for (const tenantId of tenantIds) {
      for (const dataClass of classes) {
        /*
         * UM TENANT QUE FALHA NAO PARA OS OUTROS.
         *
         * Sem este `try`, um unico tenant com legal hold malformado, lock
         * ocupado ou timeout deixaria TODOS os tenants depois dele na ordem
         * alfabetica sem varredura — e a falha seria silenciosa para eles,
         * porque o log falaria de um tenant so.
         */
        try {
          const resultado = await this.tenantContext.runWithSystemScope(
            { ...RETENTION_SCHEDULER_SYSTEM_SCOPE, subject: 'sweep.purge' },
            () =>
              this.retention.purge({
                tenantId,
                /*
                 * SEM FILIAL: o prazo de guarda e do TENANT.
                 *
                 * Varrer filial a filial multiplicaria a mesma faxina pelo
                 * numero de filiais e deixaria de fora o que e do tenant e nao
                 * de nenhuma delas.
                 */
                branchId: null,
                requestedBy: REQUESTED_BY,
                dataClass,
                batchSize,
                purgeEnabled: true,
                /*
                 * A CONFIRMACAO E DERIVADA, e nao uma constante.
                 *
                 * Ela existe para que uma purga nunca acerte um escopo
                 * diferente do que o chamador enxergou; deriva-la do mesmo par
                 * (tenant, classe) que acabou de ser escolhido mantem essa
                 * propriedade sem transformar o relogio num portador de senha.
                 */
                confirmation: retentionPurgeConfirmation(
                  { tenantId, branchId: null },
                  dataClass,
                ),
              }),
          );
          relatorio.purges += 1;
          if (resultado.skippedByLegalHold) {
            relatorio.blockedByHold += 1;
            continue;
          }
          relatorio.deleted += Object.values(
            resultado.deletedByResource,
          ).reduce((soma, valor) => soma + valor, 0);
        } catch (error) {
          relatorio.failures += 1;
          this.logger.warn(
            JSON.stringify({
              event: 'retention_sweep_tenant_failed',
              dataClass,
              /*
               * O tenant NAO vai para o log, e a ausencia e deliberada: este
               * log e da plataforma e um identificador de cliente nele nao
               * ajuda a diagnosticar nada que a classe e o erro ja nao digam.
               * A trilha por tenant existe, e ela vive no `RetentionRun` que
               * `markRunFailed` deixou.
               */
              ...safeErrorDescriptor(error),
            }),
          );
        }
      }
    }

    /*
     * O SEGUNDO LACO: a plataforma, uma vez.
     *
     * Ele roda DEPOIS das contas de proposito. A purga global e a menos
     * urgente das duas (dado de quem nunca virou cliente) e a que mexe em
     * tabelas que o cadastro novo escreve; deixa-la por ultimo mantem a faxina
     * das contas — que e a que tem volume — longe de qualquer contencao com o
     * caminho de signup no comeco da janela.
     */
    for (const dataClass of globais) {
      try {
        const resultado = await this.tenantContext.runWithSystemScope(
          {
            ...RETENTION_SCHEDULER_SYSTEM_SCOPE,
            subject: 'sweep.purge.global',
          },
          () =>
            this.retention.purge({
              // Sem tenant, e sem filial: e o que a classe global significa.
              tenantId: null,
              branchId: null,
              requestedBy: REQUESTED_BY,
              dataClass,
              batchSize,
              purgeEnabled: true,
              confirmation: retentionPurgeConfirmation(
                { tenantId: null, branchId: null },
                dataClass,
              ),
            }),
        );
        relatorio.purges += 1;
        if (resultado.skippedByLegalHold) {
          relatorio.blockedByHold += 1;
          continue;
        }
        relatorio.deleted += Object.values(resultado.deletedByResource).reduce(
          (soma, valor) => soma + valor,
          0,
        );
      } catch (error) {
        relatorio.failures += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'retention_sweep_global_failed',
            dataClass,
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    return relatorio;
  }

  private habilitado(): boolean {
    return (
      this.config.get<string>('RETENTION_SWEEP_ENABLED', 'false') === 'true' &&
      this.config.get<string>('RETENTION_PURGE_ENABLED', 'false') === 'true'
    );
  }

  private lerInteiro(chave: string, padrao: number): number {
    const bruto = Number(this.config.get<string | number>(chave, padrao));
    return Number.isFinite(bruto) && bruto > 0 ? Math.trunc(bruto) : padrao;
  }

  /** Como `lerInteiro`, mas ZERO e valor valido: "sem atraso" e "sem jitter". */
  private lerInteiroNaoNegativo(chave: string, padrao: number): number {
    const bruto = Number(this.config.get<string | number>(chave, padrao));
    return Number.isFinite(bruto) && bruto >= 0 ? Math.trunc(bruto) : padrao;
  }

  /**
   * Atraso base + jitter uniforme em [0, teto]. O jitter nunca antecipa a base
   * e nunca passa do teto — senao viraria um segundo intervalo escondido.
   */
  private atrasoDaPrimeiraVarredura(): number {
    const base = this.lerInteiroNaoNegativo(
      'RETENTION_SWEEP_BOOT_DELAY_MS',
      DEFAULT_BOOT_DELAY_MS,
    );
    const teto = this.lerInteiroNaoNegativo(
      'RETENTION_SWEEP_BOOT_JITTER_MS',
      DEFAULT_BOOT_JITTER_MS,
    );
    return base + Math.floor(Math.random() * (teto + 1));
  }

  private scheduleNext(delayMs: number = this.intervalMs) {
    if (!this.active) return;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.scheduleNext());
    }, delayMs);
    // `unref` para o timer nao segurar o processo no encerramento.
    this.timer.unref?.();
  }
}
