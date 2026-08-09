import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import webpush from 'web-push';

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

@Injectable()
export class WebPushTransport extends AlertTransport {
  readonly nome = 'WEB_PUSH';
  private readonly logger = new Logger(WebPushTransport.name);
  private readonly chavePublica: string | null;
  private readonly chavePrivada: string | null;
  private readonly assunto: string;

  constructor(private readonly config: ConfigService) {
    super();
    this.chavePublica = this.config.get<string>('VAPID_PUBLIC_KEY') ?? null;
    this.chavePrivada = this.config.get<string>('VAPID_PRIVATE_KEY') ?? null;
    // O `subject` VAPID e um contato de quem opera o servico — exigencia do
    // protocolo para o servico de push saber a quem reclamar. `mailto:` sem
    // caixa real e aceito e nao vaza nada; o padrao existe para o transporte nao
    // ficar desligado so por falta de um campo de formalidade.
    this.assunto =
      this.config.get<string>('VAPID_SUBJECT') ?? 'mailto:ops@mawall.local';

    if (this.configurado) {
      webpush.setVapidDetails(
        this.assunto,
        this.chavePublica as string,
        this.chavePrivada as string,
      );
    }
  }

  get configurado(): boolean {
    return Boolean(this.chavePublica && this.chavePrivada);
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
      await webpush.sendNotification(
        {
          endpoint: inscricao.endpoint,
          keys: { p256dh: inscricao.p256dh, auth: inscricao.auth },
        },
        JSON.stringify(corpo),
        // TTL curto: alerta operacional que chega duas horas depois nao ajuda
        // ninguem e ainda confunde quem ja resolveu o problema.
        { TTL: 15 * 60, urgency: 'high' },
      );
      return 'ENTREGUE';
    } catch (erro) {
      const status = (erro as { statusCode?: number }).statusCode;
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
