import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import webpush from 'web-push';
import {
  parsePublicHttpsUrl,
  PublicDownloadError,
  requestPublicHttps,
} from '../security/public-https-download';

/**
 * O FIO que leva o alerta para fora do sistema.
 *
 * POR QUE WEB PUSH, e nao e-mail ou WhatsApp. Os dois dependem de provedor com
 * conta, dominio e credencial que o dono ainda nao tem (BLK-EMAIL-001,
 * BLK-META-001). Web Push nao depende de conta nenhuma: o par de chaves VAPID e
 * gerado localmente, e o servico de push do proprio navegador faz a entrega. E o
 * unico canal que, HOJE, alcanca uma pessoa com o aparelho no bolso e o sistema
 * fechado.
 *
 * ISTO E UMA PORTA, nao a resposta final. Quando o provedor de e-mail chegar,
 * ele entra como outra implementacao de `AlertTransport` e o servico de entrega
 * nao muda uma linha.
 *
 * DEFAULT-OFF POR AUSENCIA DE CHAVE, e de proposito: sem VAPID configurado o
 * transporte se declara `configurado: false` e o servico de entrega REPORTA isso
 * em vez de nao fazer nada em silencio. Canal que promete avisar e cala sem
 * avisar que calou e pior do que canal que nao existe.
 *
 * O QUE FALTAVA ATE 15/08/2026, e o que este arquivo passou a fazer. O
 * "default-off" acima era verdadeiro no papel e mudo na pratica: o transporte
 * nascia desligado sem escrever uma linha, e o unico rastro aparecia dentro do
 * servico de entrega, uma vez por alerta, num log que ninguem le. Medido em
 * producao no mesmo dia: as TRES variaveis ausentes no servico da API, canal
 * morto desde sempre, zero registro do fato. E exatamente a doenca do Discord —
 * o aviso que some sem deixar rastro —, so que na porta de saida do restaurante.
 *
 * Agora o canal se apresenta NO ARRANQUE, uma vez, sempre: ligado, desligado por
 * falta de chave (nomeando as variaveis) ou recusado por chave invalida. E
 * `diagnostico()` leva o mesmo veredito para a sonda de saude, porque log que
 * so existe no arranque some no primeiro restart e ninguem consegue perguntar
 * "o canal esta vivo AGORA?" sem reiniciar o processo para descobrir.
 */

export type ResultadoDeEnvio = 'ENTREGUE' | 'INSCRICAO_MORTA' | 'FALHOU';

export type InscricaoDeAparelho = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type CorpoDoAviso = {
  title: string;
  body: string;
  alertId: string;
  branchId: string;
  severity: string;
};

export abstract class AlertTransport {
  abstract readonly nome: string;
  abstract get configurado(): boolean;
  abstract enviar(
    inscricao: InscricaoDeAparelho,
    corpo: CorpoDoAviso,
  ): Promise<ResultadoDeEnvio>;
}

/**
 * O veredito do canal em uma estrutura — para a sonda, nao so para o log.
 *
 * `ausentes` carrega NOME de variavel, jamais valor: quem le um diagnostico
 * precisa saber o que configurar, e ninguem precisa ver a chave privada num
 * corpo de health para descobrir que ela existe.
 */
export type DiagnosticoDoCanal = {
  estado: 'PRONTO' | 'SEM_CHAVE' | 'CHAVE_INVALIDA';
  configurado: boolean;
  /** Nomes das variaveis nao declaradas. Nunca o conteudo delas. */
  ausentes: readonly string[];
};

const VARIAVEIS_DO_CANAL = [
  'VAPID_PUBLIC_KEY',
  'VAPID_PRIVATE_KEY',
  'VAPID_SUBJECT',
] as const;

@Injectable()
export class WebPushTransport extends AlertTransport implements OnModuleInit {
  readonly nome = 'WEB_PUSH';
  private readonly logger = new Logger(WebPushTransport.name);
  private readonly chavePublica: string | null;
  private readonly chavePrivada: string | null;
  private readonly assunto: string;
  private readonly ausentes: readonly string[];
  private chaveRecusada = false;

  constructor(private readonly config: ConfigService) {
    super();
    this.chavePublica = texto(this.config.get<string>('VAPID_PUBLIC_KEY'));
    this.chavePrivada = texto(this.config.get<string>('VAPID_PRIVATE_KEY'));
    // O `subject` VAPID e um contato de quem opera o servico — exigencia do
    // protocolo para o servico de push saber a quem reclamar. `mailto:` sem
    // caixa real e aceito e nao vaza nada; o padrao existe para o transporte nao
    // ficar desligado so por falta de um campo de formalidade.
    //
    // O padrao NAO cala o diagnostico: `VAPID_SUBJECT` ausente entra em
    // `ausentes` mesmo com o canal funcionando, porque `mawall.local` nao e um
    // dominio que existe e o servico de push do navegador tem o direito de
    // recusar por isso — e recusar em silencio, meses depois, num aparelho so.
    this.assunto =
      texto(this.config.get<string>('VAPID_SUBJECT')) ??
      'mailto:ops@mawall.local';
    this.ausentes = VARIAVEIS_DO_CANAL.filter(
      (nome) => !texto(this.config.get<string>(nome)),
    );

    if (this.chavePublica && this.chavePrivada) {
      try {
        webpush.setVapidDetails(
          this.assunto,
          this.chavePublica,
          this.chavePrivada,
        );
      } catch {
        // Chave malformada NAO pode derrubar o processo. Este construtor roda
        // na injecao de dependencia: deixar a excecao subir transformaria um
        // par de chaves digitado errado em "o restaurante inteiro nao sobe".
        // O canal se declara morto, o arranque grita, e o resto do sistema
        // continua atendendo mesa. O erro nao carrega a mensagem original de
        // proposito — ela costuma ecoar a chave recebida.
        this.chaveRecusada = true;
      }
    }
  }

  /**
   * O arranque diz, em voz alta, se alguem sera avisado.
   *
   * Uma linha por processo, sempre — inclusive quando esta tudo certo. O log de
   * sucesso e o que torna a AUSENCIA dele uma evidencia: sem ele, "nao achei
   * nada no log" e indistinguivel de "nao procurei direito".
   */
  onModuleInit(): void {
    const diagnostico = this.diagnostico();
    if (diagnostico.estado === 'PRONTO') {
      this.logger.log(
        JSON.stringify({
          event: 'alert_push_channel_ready',
          state: 'PRONTO',
        }),
      );
      if (diagnostico.ausentes.length > 0) {
        this.logger.warn(
          JSON.stringify({
            event: 'alert_push_channel_default_subject',
            reason: diagnostico.ausentes.join(' '),
          }),
        );
      }
      return;
    }

    // Em producao isto e ERRO, e nao aviso: significa que todo alerta
    // operacional deste servidor — caixa que nao bate, comanda parada, estoque
    // no negativo — morre dentro do banco sem alcancar telefone nenhum.
    const producao =
      this.config.get<string>('NODE_ENV', 'development') === 'production';
    const linha = JSON.stringify({
      event:
        diagnostico.estado === 'CHAVE_INVALIDA'
          ? 'alert_push_channel_invalid'
          : 'alert_push_channel_disabled',
      state: diagnostico.estado,
      reason: diagnostico.ausentes.join(' ') || 'VAPID_KEYPAIR_REJECTED',
    });
    if (producao) this.logger.error(linha);
    else this.logger.warn(linha);
  }

  /** O mesmo veredito do arranque, consultavel a qualquer momento. */
  diagnostico(): DiagnosticoDoCanal {
    const estado = this.chaveRecusada
      ? 'CHAVE_INVALIDA'
      : this.configurado
        ? 'PRONTO'
        : 'SEM_CHAVE';
    return { estado, configurado: this.configurado, ausentes: this.ausentes };
  }

  get configurado(): boolean {
    return Boolean(
      this.chavePublica && this.chavePrivada && !this.chaveRecusada,
    );
  }

  /** A chave publica vai para o navegador na hora de inscrever o aparelho. */
  get chavePublicaParaOCliente(): string | null {
    return this.chavePublica;
  }

  async enviar(
    inscricao: InscricaoDeAparelho,
    corpo: CorpoDoAviso,
  ): Promise<ResultadoDeEnvio> {
    if (!this.configurado) return 'FALHOU';
    try {
      // Validate again at delivery: old stored subscriptions are untrusted too.
      parsePublicHttpsUrl(inscricao.endpoint);
      const details = webpush.generateRequestDetails(
        {
          endpoint: inscricao.endpoint,
          keys: { p256dh: inscricao.p256dh, auth: inscricao.auth },
        },
        JSON.stringify(corpo),
        // TTL curto: alerta operacional que chega duas horas depois nao ajuda
        // ninguem e ainda confunde quem ja resolveu o problema.
        { TTL: 15 * 60, urgency: 'high' },
      );
      // Keep web-push's encryption/VAPID generation, but bound DNS, TLS and
      // response consumption and pin the public address before sending.
      await requestPublicHttps(
        {
          url: details.endpoint,
          method: 'POST',
          headers: details.headers,
          body: details.body,
        },
        { timeoutMs: 10_000, maxBytes: 64 * 1024 },
      );
      return 'ENTREGUE';
    } catch (erro) {
      const status =
        erro instanceof PublicDownloadError ? erro.status : undefined;
      // 404/410 e o servico de push dizendo que a inscricao nao existe mais —
      // app desinstalado, permissao revogada, navegador limpo. Nao e falha
      // transitoria: insistir nela e desperdicio permanente.
      if (status === 404 || status === 410) return 'INSCRICAO_MORTA';
      this.logger.warn(
        JSON.stringify({
          event: 'alert_push_failed',
          statusCode: status ?? null,
        }),
      );
      return 'FALHOU';
    }
  }
}

/** String vazia e string de espacos sao ausencia, nao configuracao. */
function texto(valor: string | undefined): string | null {
  const limpo = typeof valor === 'string' ? valor.trim() : '';
  return limpo === '' ? null : limpo;
}
