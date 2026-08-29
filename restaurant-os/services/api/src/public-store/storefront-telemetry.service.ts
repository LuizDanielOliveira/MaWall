import { Injectable, Logger } from '@nestjs/common';
import type {
  StorefrontBeaconDto,
  StorefrontFunnelRung,
  StorefrontTrafficOrigin,
} from './dto/storefront-beacon.dto';

/**
 * O RECEPTOR DO QUE A LOJA CONTA SOBRE SI MESMA.
 *
 * O DEFEITO QUE ELE EXISTE PARA FECHAR. A loja publica e o unico lugar do
 * sistema onde o cliente FINAL vive — quem nao tem conta, nao abre chamado e
 * nao consegue descrever o que viu. Ate aqui, todo erro no celular dele morria
 * no console de um aparelho que ninguem nunca vai abrir: a peca que reduz o
 * erro a fingerprint anonimo ja existia no navegador desde sempre, disparava um
 * evento e NAO TINHA OUVINTE. Producao as cegas, com a evidencia pronta e sem
 * destino.
 *
 * POR QUE LOG E NAO TABELA. Esta rota e anonima e sem custo para quem chama:
 * uma linha de banco por sinal transformaria a telemetria da loja no unico
 * caminho pelo qual um visitante escreve no nosso Postgres sem limite util. O
 * `SafeStructuredLogger` do processo ja e a doutrina da casa para diagnostico —
 * e ele e quem transforma `tenantId`/`branchId` em pseudonimo HMAC e qualquer
 * string fora do allowlist em fingerprint, sem depender de este arquivo
 * lembrar disso.
 *
 * OS CAMPOS SAO ESCOLHIDOS PELO ALLOWLIST DO LOGGER, e nao pela conveniencia da
 * leitura. `component`, `errorType`, `route`, `errorFingerprint`, `commit`,
 * `stage` e `kind` atravessam inteiros porque estao em `SAFE_TEXT_FIELDS`; um
 * nome fora dessa lista sairia como `<campo>Fingerprint`, e o dono leria hash no
 * lugar do dado. Renomear qualquer campo daqui sem conferir aquela lista
 * apagaria a informacao em silencio.
 *
 * NADA AQUI PODE DERRUBAR A LOJA. Os tres metodos engolem a propria falha, pela
 * mesma regra que `StorefrontFunnelService.observeVisit` ja escreve: perder um
 * ponto do grafico e barato, perder a venda nao.
 */
@Injectable()
export class StorefrontTelemetryService {
  private readonly logger = new Logger(StorefrontTelemetryService.name);

  /**
   * Um erro nao tratado no aparelho do cliente.
   *
   * O que entra no log e EXATAMENTE o que o navegador mandou, ja preso pela
   * forma no DTO: classe da falha, classe da rota, tela, sha do release e o
   * fingerprint que junta as ocorrencias. Nao ha mensagem, nao ha stack, nao ha
   * slug, nao ha token de acompanhamento e nao ha nada do cliente.
   *
   * `error` e nao `warn` de proposito: e por `stderr` que a corrente de aviso
   * enxerga, e uma tela quebrando no celular de quem esta pedindo comida e um
   * defeito nosso — nao um aviso sobre o ambiente.
   */
  observeClientError(input: {
    tenantId: string;
    branchId: string;
    beacon: Pick<
      StorefrontBeaconDto,
      'surface' | 'failureType' | 'routeClass' | 'releaseSha' | 'fingerprint'
    >;
  }): void {
    try {
      this.logger.error({
        event: 'storefront_client_error',
        // Viram `tenantRef`/`branchRef` (HMAC) dentro do logger. Nunca o id.
        tenantId: input.tenantId,
        branchId: input.branchId,
        component: input.beacon.surface,
        errorType: input.beacon.failureType,
        route: input.beacon.routeClass,
        commit: input.beacon.releaseSha,
        errorFingerprint: input.beacon.fingerprint,
      });
    } catch {
      /* Observabilidade nunca derruba a coisa observada. */
    }
  }

  /**
   * Um degrau do MEIO do funil.
   *
   * O funil da loja tinha duas pontas e nada entre elas — visita e pedido —, e
   * com dois degraus a pergunta que o dono faz ("onde ele desiste?") nao tem
   * resposta possivel. Estes tres degraus sao os passos que a propria loja ja
   * tem no estado dela (`steps.ts`), e nao uma taxonomia inventada para o
   * grafico.
   *
   * `stage` e o campo do allowlist que carrega o degrau; `branchRef` permite ao
   * dono separar por filial na busca do log sem que o nome da filial — ou a
   * quantidade de clientes da plataforma — apareca em serie de metrica. E a
   * mesma razao escrita em `PublicStorefrontSignalsService`.
   */
  observeFunnelRung(input: {
    tenantId: string;
    branchId: string;
    rung: StorefrontFunnelRung;
  }): void {
    try {
      this.logger.log({
        event: 'storefront_funnel_rung',
        tenantId: input.tenantId,
        branchId: input.branchId,
        stage: input.rung,
      });
    } catch {
      /* idem */
    }
  }

  /**
   * DE ONDE O CLIENTE VEIO.
   *
   * `apps/menu/serve.mjs` prometia isto em duas linhas que justificam uma
   * decisao de seguranca real — a loja abriu mao de `no-referrer` porque "o
   * restaurante consegue ver que o trafego veio do Instagram". O custo foi pago
   * e o beneficio nunca existiu: nenhuma linha do sistema lia origem nenhuma.
   *
   * (E o cabecalho nao entregaria isso nem se alguem lesse: `Referrer-Policy`
   * governa o referer que a pagina MANDA para fora, nao o que o Instagram manda
   * para ca. Quem sabe e o navegador do cliente, e a classificacao acontece la —
   * ver `trafficOriginOf`.)
   *
   * SEIS PALAVRAS, NUNCA A URL. O que chega e uma constante de
   * `STOREFRONT_TRAFFIC_ORIGINS`, ja recusada pelo leitor da query quando e
   * qualquer outra coisa. Nao ha cookie, nao ha identificador de visitante e nao
   * ha nada que ligue o mesmo cliente entre duas lojas — porque nao existe nada
   * gravado para ligar.
   */
  observeEntryOrigin(input: {
    tenantId: string;
    branchId: string;
    origin: StorefrontTrafficOrigin;
  }): void {
    try {
      this.logger.log({
        event: 'storefront_entry_origin',
        tenantId: input.tenantId,
        branchId: input.branchId,
        kind: input.origin,
      });
    } catch {
      /* idem */
    }
  }
}
