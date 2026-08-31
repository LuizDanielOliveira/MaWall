import { Injectable } from '@nestjs/common';
import { AuditLogService } from './audit.service';

/**
 * A acao gravada. Nome irmao de `customer.personal_data.exported`
 * (`customers/data-subject.service.ts`), que ate esta frente era a UNICA
 * leitura auditada do servidor inteiro.
 */
export const PLATFORM_PERSONAL_DATA_READ_ACTION = 'platform.personal_data.read';

/**
 * A JANELA DE DEDUPLICACAO, e o numero que a escolheu.
 *
 * O RUIDO, MEDIDO. O console de plataforma (`PlatformAccountsPage.tsx`, so
 * leitura) mantem tres consultas cross-tenant vivas: `/platform/overview` a
 * cada 15s (240 requisicoes/hora), o resumo da fila de mortos a cada 30s
 * (120/hora) e a lista de contas mais uma consulta comercial POR CLIENTE,
 * revalidadas a cada foco de janela. Um console aberto e OCIOSO gera ~360
 * leituras cross-tenant por hora — e nenhuma delas toca dado pessoal.
 *
 * Auditar "todo GET" produziria ~2.880 linhas por dia de console aberto para
 * responder zero vezes a pergunta que importa. Por isso o grao aqui e ACESSO AO
 * DADO PESSOAL DE UM CLIENTE, e nao requisicao HTTP: das 15 leituras de
 * `/platform`, duas carregam dado de pessoa (a gaveta do cliente e o journal de
 * provisionamento) e so essas escrevem.
 *
 * MESMO NESSAS DUAS, uma requisicao nao e um olhar. O cache do console usa
 * `staleTime` de 30s com `refetchOnWindowFocus` ligado (`app/providers.tsx`): o
 * operador que alterna entre a gaveta do cliente e uma planilha refaz a leitura
 * a cada 30 segundos — ate 120 requisicoes por hora com a gaveta ABERTA E
 * PARADA, todas o mesmo fato.
 *
 * CINCO MINUTOS colapsam essas 120 em no maximo 12 linhas por hora (10x) e
 * ainda respondem "quando ele olhou?" com resolucao de cinco minutos anos
 * depois. Quinze minutos economizariam 3x mais linhas e custariam 3x a
 * resolucao; um minuto deixaria o refetch de 30s amplificar por dois.
 *
 * A JANELA NAO PODE ESCONDER OUTRO CLIENTE. A chave carrega o cliente lido e a
 * rota: cliente diferente escreve SEMPRE, rota diferente escreve SEMPRE. O que
 * ela suprime e exclusivamente a repeticao do MESMO operador sobre o MESMO
 * cliente pela MESMA rota dentro da janela — e a linha gravada diz isso, com
 * `dedupWindowSeconds` no proprio registro, para que ninguem leia "uma linha"
 * como "um clique".
 */
export const PLATFORM_READ_AUDIT_WINDOW_MS = 5 * 60_000;

/**
 * Teto de janelas lembradas ao mesmo tempo.
 *
 * O EXCESSO AQUI NAO PODE RECUSAR NADA — e a diferenca deliberada para
 * `auditSystemScope`, que lanca `SYSTEM_SCOPE_AUDIT_CARDINALITY_EXCEEDED` ao
 * estourar o teto dele. Aquele contador e a propria auditoria; este e so a
 * memoria do que ja foi auditado. Perder memoria custa uma LINHA A MAIS, que e
 * o lado seguro; recusar custaria a leitura, e recusar a leitura por causa do
 * registro seria transformar transparencia em indisponibilidade.
 *
 * Pelo mesmo motivo a memoria e de PROCESSO e nao de banco: reinicio, deploy ou
 * uma segunda instancia so podem produzir linha repetida, nunca linha faltante.
 */
const MAX_TRACKED_WINDOWS = 4096;

export type PlatformReadAuditInput = {
  /** Quem leu. Id tecnico — o e-mail do operador NUNCA entra no registro. */
  actorUserId: string;
  /** A conta A QUE O OPERADOR PERTENCE, nao a que ele leu. */
  actorTenantId: string | null;
  /** A conta LIDA. E nela que a linha e gravada. */
  subjectTenantId: string;
  /** `VERB /caminho/:parametro` — molde, nunca URL com id. */
  route: string;
  purpose: string;
  records: readonly string[];
};

/** `recorded` gravou linha; `within-window` reconheceu repeticao ja gravada. */
export type PlatformReadAuditOutcome = 'recorded' | 'within-window';

@Injectable()
export class PlatformReadAuditService {
  private readonly windows = new Map<string, number>();

  constructor(private readonly auditLogService: AuditLogService) {}

  /**
   * Grava o acesso, ou reconhece que ele ja esta gravado nesta janela.
   *
   * FALHA FECHADA, e a medicao que decidiu isso: as 103 chamadas de
   * `AuditLogService.create` do servidor sao aguardadas e nenhuma e engolida
   * por `catch` — inclusive a unica leitura ja auditada
   * (`data-subject.service.ts`), que grava ANTES de devolver a exportacao ao
   * titular. Esta frente segue a casa e o chamador nao captura: se o registro
   * falha, a leitura falha e o dado nao sai do servidor.
   *
   * O custo em disponibilidade e zero por construcao: a linha vai para o MESMO
   * Postgres de onde o dado acabou de ser lido. Nao existe estado em que a
   * leitura funcione e o registro nao — e por isso "falhar fechado" aqui nao e
   * escolher indisponibilidade, e recusar a unica combinacao que nao deveria
   * existir: dado entregue sem rastro.
   *
   * A JANELA SO ABRE DEPOIS DA ESCRITA CONFIRMADA. Se a gravacao lanca, a
   * memoria nao guarda nada e a proxima tentativa grava de novo; marcar antes
   * transformaria uma falha do banco em cinco minutos de leitura sem rastro.
   */
  async record(
    input: PlatformReadAuditInput,
  ): Promise<PlatformReadAuditOutcome> {
    const key = [input.actorUserId, input.subjectTenantId, input.route].join(
      SEPARATOR,
    );
    const now = Date.now();
    const openedAt = this.windows.get(key);
    if (
      openedAt !== undefined &&
      now >= openedAt &&
      now - openedAt < PLATFORM_READ_AUDIT_WINDOW_MS
    ) {
      return 'within-window';
    }

    await this.auditLogService.create({
      tenantId: input.subjectTenantId,
      branchId: null,
      userId: input.actorUserId,
      action: PLATFORM_PERSONAL_DATA_READ_ACTION,
      entity: 'Tenant',
      entityId: input.subjectTenantId,
      /*
       * SO METADADO, nunca `before`/`after`.
       *
       * `before`/`after` existem para dizer o que MUDOU, e uma leitura nao muda
       * nada. Copiar a resposta para la seria gravar o dado pessoal do cliente
       * na trilha que a redacao existe para manter limpa — e `AuditLog` e
       * `ARCHIVE_ONLY` por 1.825 dias sem caminho de purga. Do lado tecnico a
       * redacao de `audit-personal-data-redaction.ts` ja apararia `name` e
       * `email`, mas depender dela para nao gravar o que nunca deveria ser
       * gravado seria usar a rede de seguranca como piso.
       *
       * `actorEmail` tambem nao entra, e aqui NAO HA REDE. A redacao casa por
       * nome de campo EXATO em minusculas (`audit-personal-data-redaction.ts`
       * explica por que: prefixo casaria `status` dentro de `statusPhone`), e
       * `actoremail` nao esta na lista — um `actorEmail` no metadado atravessaria
       * inteiro para os 1.825 dias de arquivo. Medido: pondo o campo ali, a
       * prova "nunca copia dado pessoal para a trilha" fica vermelha porque o
       * `@` aparece na linha gravada.
       *
       * A identidade de quem leu viaja em `userId`, que e coluna e indice
       * (`@@index([userId])`) — e tambem o unico jeito de a pergunta "o que EU
       * acessei" ter resposta sem carregar o e-mail de ninguem.
       */
      metadata: {
        route: input.route,
        purpose: input.purpose,
        records: [...input.records],
        actorTenantId: input.actorTenantId,
        dedupWindowSeconds: PLATFORM_READ_AUDIT_WINDOW_MS / 1000,
      },
    });

    this.remember(key, now);
    return 'recorded';
  }

  /**
   * Guarda a janela sem NUNCA poder recusar: primeiro descarta o que ja
   * venceu, e so entao, se ainda estiver no teto, sacrifica a entrada mais
   * antiga (a primeira do `Map`, que preserva ordem de insercao). O pior caso
   * e uma linha repetida.
   */
  private remember(key: string, now: number) {
    if (this.windows.size >= MAX_TRACKED_WINDOWS) {
      for (const [tracked, openedAt] of this.windows) {
        if (now - openedAt >= PLATFORM_READ_AUDIT_WINDOW_MS) {
          this.windows.delete(tracked);
        }
      }
    }
    while (this.windows.size >= MAX_TRACKED_WINDOWS) {
      const oldest = this.windows.keys().next();
      if (oldest.done) break;
      this.windows.delete(oldest.value);
    }
    this.windows.set(key, now);
  }
}

/**
 * Separador da chave. Uma barra vertical simples juntaria
 * `ator|conta|GET /x` e `ator|conta|GET` + `/x` na mesma frase se algum dos
 * campos contivesse o separador; o caractere nulo nao aparece em id, em rota
 * nem em e-mail.
 */
const SEPARATOR = '\u0000';
