import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { safeErrorDescriptor } from '../observability/safe-log';
import { MessagingProviderCredentialsService } from './messaging-provider.factory';
import type {
  MessengerPort,
  MessageSendReceipt,
  OutboundOtpMessage,
} from './messaging.port';

/**
 * O TRANSPORTE HTTP DO ADAPTER, injetavel.
 *
 * Existe para que o spec prove o corpo que sai para a Meta sem abrir socket:
 * um transporte falso recebe a requisicao montada e devolve a resposta
 * roteirizada. Em producao o default e `fetch` do Node 22.
 */
export const WHATSAPP_TRANSPORT = Symbol('WHATSAPP_TRANSPORT');

export type WhatsAppTransportRequest = {
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
};

export type WhatsAppTransportResponse = {
  status: number;
  /** Corpo ja lido como texto; o adapter faz o parse e nunca loga o conteudo. */
  body: string;
};

export type WhatsAppTransport = (
  request: WhatsAppTransportRequest,
) => Promise<WhatsAppTransportResponse>;

export const fetchWhatsAppTransport: WhatsAppTransport = async (request) => {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    signal: request.signal,
  });
  return { status: response.status, body: await response.text() };
};

/**
 * Chaves de configuracao do canal — lidas com default e NAO declaradas em
 * `env.schema.ts` ainda, de proposito: a Meta Cloud API e parede externa
 * (BLK-META-001, plano §7) e o provedor nao esta contratado. Quando estiver,
 * as tres entram no schema no mesmo PR que liga `CUSTOMER_OTP_CHANNEL=whatsapp`
 * em producao (item aberto no handoff da B2). Ate la, o adapter existe para
 * ser provado com transporte falso e para o operador saber EXATAMENTE quais
 * variaveis vai precisar.
 */
export const WHATSAPP_ENV = {
  phoneNumberId: 'MESSAGING_WHATSAPP_PHONE_NUMBER_ID',
  template: 'MESSAGING_WHATSAPP_TEMPLATE',
  templateLanguage: 'MESSAGING_WHATSAPP_TEMPLATE_LANGUAGE',
  graphVersion: 'MESSAGING_WHATSAPP_GRAPH_VERSION',
} as const;

const DEFAULT_GRAPH_VERSION = 'v20.0';
const DEFAULT_TEMPLATE_LANGUAGE = 'pt_BR';

/**
 * Adapter da Meta Cloud API (endpoint `/{phone-number-id}/messages`).
 *
 * MODELO DE AUTENTICACAO, e nao texto livre. A Meta exige que codigos de
 * verificacao saiam por um template aprovado da categoria AUTHENTICATION: o
 * corpo carrega o codigo como unico parametro e o botao "copiar codigo" o
 * repete. E exatamente o que S-02 (item 6) pede — a mensagem nao tem espaco
 * para endereco, nome ou qualquer outro dado —, e e por isso que o nome da
 * rede NAO vai no corpo aqui: no template de autenticacao a marca e o nome do
 * remetente (a conta WhatsApp Business da rede), nao um parametro. O
 * `networkName` da mensagem fica registrado para o adapter de SMS, onde o
 * texto e livre e a marca precisa ir na frase.
 *
 * O token de acesso vem do cofre (`MESSAGING_PROVIDER_SECRET_REF`) e so existe
 * em memoria durante a chamada. Nenhuma resposta da Meta e logada por inteiro:
 * ela pode ecoar o numero de destino.
 */
@Injectable()
export class WhatsAppMessenger implements MessengerPort {
  readonly provider = 'whatsapp' as const;
  private readonly logger = new Logger(WhatsAppMessenger.name);
  private readonly transport: WhatsAppTransport;

  constructor(
    private readonly config: ConfigService,
    private readonly credentials: MessagingProviderCredentialsService,
    @Optional()
    @Inject(WHATSAPP_TRANSPORT)
    transport?: WhatsAppTransport,
  ) {
    this.transport = transport ?? fetchWhatsAppTransport;
  }

  async sendOtp(message: OutboundOtpMessage): Promise<MessageSendReceipt> {
    const phoneNumberId = this.read(WHATSAPP_ENV.phoneNumberId);
    const template = this.read(WHATSAPP_ENV.template);
    if (!phoneNumberId || !template) {
      throw new ServiceUnavailableException(
        `Canal WhatsApp incompleto: ${WHATSAPP_ENV.phoneNumberId} e ${WHATSAPP_ENV.template} sao obrigatorios.`,
      );
    }
    const graphVersion =
      this.read(WHATSAPP_ENV.graphVersion) || DEFAULT_GRAPH_VERSION;
    const language =
      this.read(WHATSAPP_ENV.templateLanguage) || DEFAULT_TEMPLATE_LANGUAGE;
    const accessToken = await this.credentials.resolveProviderSecret();

    const request: WhatsAppTransportRequest = {
      url: `https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`,
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(
        buildAuthenticationTemplateBody({
          toE164: message.toE164,
          template,
          language,
          code: message.code,
        }),
      ),
      signal: message.signal,
    };

    let response: WhatsAppTransportResponse;
    try {
      response = await this.transport(request);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'customer_otp_whatsapp_transport_failed',
          ...safeErrorDescriptor(error),
        }),
      );
      throw new ServiceUnavailableException(
        'Provedor de WhatsApp indisponivel.',
      );
    }

    if (response.status < 200 || response.status >= 300) {
      // So o status: o corpo de erro da Meta pode ecoar o destino.
      this.logger.warn(
        JSON.stringify({
          event: 'customer_otp_whatsapp_rejected',
          status: response.status,
        }),
      );
      throw new ServiceUnavailableException(
        `Provedor de WhatsApp recusou o envio (HTTP ${response.status}).`,
      );
    }

    return {
      provider: this.provider,
      providerMessageId: providerMessageIdOf(response.body),
    };
  }

  private read(key: string): string {
    const raw = this.config.get<string>(key);
    return typeof raw === 'string' ? raw.trim() : '';
  }
}

/**
 * O corpo do template de autenticacao, isolado numa funcao pura para o spec
 * afirmar o contrato byte a byte: `to` SEM o `+` (a Graph API aceita os dois,
 * mas o formato documentado e so digitos), UM parametro no corpo e UM no botao
 * de copiar, ambos o codigo.
 */
export function buildAuthenticationTemplateBody(input: {
  toE164: string;
  template: string;
  language: string;
  code: string;
}) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: input.toE164.replace(/^\+/, ''),
    type: 'template',
    template: {
      name: input.template,
      language: { code: input.language },
      components: [
        {
          type: 'body',
          parameters: [{ type: 'text', text: input.code }],
        },
        {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: input.code }],
        },
      ],
    },
  };
}

function providerMessageIdOf(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== 'object') return null;
    const messages = (parsed as { messages?: unknown }).messages;
    if (!Array.isArray(messages) || messages.length === 0) return null;
    const first: unknown = messages[0];
    if (!first || typeof first !== 'object') return null;
    const id = (first as { id?: unknown }).id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}
