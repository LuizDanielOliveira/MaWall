import {
  formatDateTime,
  formatMoney,
  type Regionalization,
} from '@restaurant-os/money-core';

/**
 * MAIL-001 — templates transacionais tipados e VERSIONADOS.
 *
 * Regras que os specs provam:
 * - Funcoes PURAS: nenhum estado de modulo; renderizar para o tenant A e
 *   depois para o tenant B nunca vaza dado de um no output do outro.
 * - `subject` nunca contem URL nem token: link de convite/reset e segredo de
 *   uso unico e assunto de e-mail vaza em notificacao de celular, thread de
 *   resposta e log de provedor.
 * - Toda interpolacao no HTML passa por escape; toda interpolacao no subject
 *   passa por sanitizacao de header (CR/LF) contra header injection.
 * - `version` acompanha cada template e e persistida no journal de envio:
 *   mudar o texto exige subir a versao, e o historico fica auditavel.
 * - MONEY-01: locale e timeZone vem da REGIONALIZACAO resolvida pelo chamador
 *   (branch-regionalization), nunca de constante hardcoded; dinheiro passa
 *   pelo formatMoney canonico de money-core (inteiro em cents, sem divisao
 *   float). A moeda da fatura continua colada ao valor (BillingInvoiceMailData
 *   .currency), porque moeda e propriedade do montante, nao do leitor.
 */

/** Regionalizacao minima que o render precisa; a moeda viaja com o valor. */
export type MailRegionalization = Pick<Regionalization, 'locale' | 'timeZone'>;

export type MailTemplateKey =
  | 'owner-invite'
  | 'password-recovery'
  | 'customer-email-verification'
  | 'platform-password-changed'
  | 'billing-invoice'
  | 'operational-alert'
  | 'customer-account-inactivity-notice';

export const MAIL_TEMPLATE_VERSIONS: Record<MailTemplateKey, number> = {
  'owner-invite': 1,
  'password-recovery': 1,
  'customer-email-verification': 1,
  'platform-password-changed': 1,
  'billing-invoice': 1,
  'operational-alert': 1,
  'customer-account-inactivity-notice': 1,
};

export interface RenderedMail {
  template: MailTemplateKey;
  version: number;
  subject: string;
  text: string;
  html: string;
}

export interface OwnerInviteMailData {
  tenantName: string;
  recipientName: string;
  actionUrl: string;
  expiresAt: Date;
}

export interface PasswordRecoveryMailData {
  recipientName: string;
  actionUrl: string;
  expiresAt: Date;
}

/**
 * AVISO DE SENHA TROCADA POR UM ADMINISTRADOR DA PLATAFORMA.
 *
 * Existe porque `password-recovery` conta a historia errada aqui: ela diz
 * "recebemos um pedido SEU" e termina com "se voce nao pediu, nenhuma acao e
 * necessaria: sua senha atual continua valendo" — as duas frases falsas
 * exatamente no caso em que o titular mais precisa da verdade. Ele nao pediu
 * nada, e a senha dele ja NAO vale mais.
 *
 * Esta e a unica peca do fluxo que a pessoa afetada enxerga. Sem ela, "o
 * suporte me ajudou" e "alguem tomou minha conta" sao o mesmo evento do lado de
 * quem perdeu o acesso.
 *
 * NAO carrega quem foi o operador: o e-mail atravessa provedor e caixa de
 * entrada de terceiro, e a identidade do ator vive na trilha de auditoria, que
 * so quem esta autenticado le. O que o titular precisa saber e QUANDO
 * aconteceu e COMO retomar.
 */
export interface PlatformPasswordChangedMailData {
  recipientName: string;
  changedAt: Date;
  /** Link de uso unico para o titular escolher a propria senha agora. */
  actionUrl: string;
  expiresAt: Date;
  /** Verdadeiro quando a senha entregue e provisoria e vence sozinha. */
  requiresChange: boolean;
}

export interface BillingInvoiceMailData {
  tenantName: string;
  invoiceNumber: string;
  amountDueCents: number;
  currency: string;
  dueDate: Date;
  /** Link do portal de cobranca, quando existir. Nunca contem token. */
  portalUrl?: string;
}

export type OperationalAlertSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface OperationalAlertMailData {
  tenantName: string;
  branchName: string;
  alertTitle: string;
  severity: OperationalAlertSeverity;
  summary: string;
  occurredAt: Date;
}

/**
 * O AVISO DE CONTA PARADA (aviso de privacidade 2026-10-02, onda R1): 30 dias
 * antes de a conta com senha ser apagada por 24 meses sem pedido nem acesso, e
 * SO para quem confirmou o e-mail. Diz a data, o que se perde (pontos e
 * enderecos) e o unico gesto que mantem a conta: entrar ou pedir. Sem link de
 * login (nada de token num e-mail que pode ser encaminhado): o endereco da
 * loja, quando existe, e o mesmo que a pessoa ja usa.
 */
export interface CustomerAccountInactivityNoticeMailData {
  recipientName: string;
  storeName: string;
  /** Endereco publico da loja (sem token). Ausente: a frase manda abrir a loja. */
  storeUrl: string | null;
  erasesAt: Date;
}

export type MailRenderRequest =
  | { template: 'owner-invite'; data: OwnerInviteMailData }
  | { template: 'password-recovery'; data: PasswordRecoveryMailData }
  | { template: 'customer-email-verification'; data: PasswordRecoveryMailData }
  | {
      template: 'platform-password-changed';
      data: PlatformPasswordChangedMailData;
    }
  | { template: 'billing-invoice'; data: BillingInvoiceMailData }
  | { template: 'operational-alert'; data: OperationalAlertMailData }
  | {
      template: 'customer-account-inactivity-notice';
      data: CustomerAccountInactivityNoticeMailData;
    };

/** Escapa TODO valor interpolado em HTML. Sem excecao, nem para URL. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitiza valor interpolado no subject: remove quebras de linha (header
 * injection) e caracteres de controle, e colapsa espacos.
 */
function headerSafe(value: string): string {
  let cleaned = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    cleaned += code < 0x20 || code === 0x7f ? ' ' : char;
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

/** Data/hora no locale e fuso DA FILIAL/TENANT, resolvidos pelo chamador. */
function formatMailDateTime(
  value: Date,
  regionalization: MailRegionalization,
): string {
  return formatDateTime(value, regionalization, {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

/**
 * Dinheiro pelo helper canonico: cents inteiros, sem `cents / 100` de float.
 * A moeda vem junto com o valor (fatura); o locale vem da regionalizacao.
 */
function formatMailMoney(
  cents: number,
  currency: string,
  regionalization: MailRegionalization,
): string {
  return formatMoney(cents, { locale: regionalization.locale, currency });
}

/**
 * Layout minimo e inline: clientes de e-mail ignoram <style> externo. Nada de
 * imagem remota — e-mail transacional nao rastreia abertura.
 */
function htmlLayout(title: string, bodyHtml: string): string {
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f1f1f;">',
    `<h2 style="font-size:18px;margin:0 0 16px;">${title}</h2>`,
    bodyHtml,
    '<hr style="border:none;border-top:1px solid #ddd;margin:24px 0 12px;" />',
    '<p style="font-size:12px;color:#777;margin:0;">Mensagem automatica do Restaurant OS. Nao responda este e-mail.</p>',
    '</div>',
  ].join('');
}

function renderOwnerInvite(
  data: OwnerInviteMailData,
  regionalization: MailRegionalization,
): RenderedMail {
  const tenantName = headerSafe(data.tenantName);
  const recipientName = headerSafe(data.recipientName);
  const expiresAt = formatMailDateTime(data.expiresAt, regionalization);
  const subject = `Convite para administrar ${tenantName} no Restaurant OS`;
  const text = [
    `Ola, ${recipientName}.`,
    '',
    `Voce foi convidado(a) para administrar ${tenantName} no Restaurant OS.`,
    'Defina sua senha pelo link abaixo:',
    '',
    data.actionUrl,
    '',
    `O link expira em ${expiresAt} e so pode ser usado uma vez.`,
    'Se voce nao esperava este convite, ignore esta mensagem.',
  ].join('\n');
  const html = htmlLayout(
    `Convite para administrar ${escapeHtml(tenantName)}`,
    [
      `<p>Ola, ${escapeHtml(recipientName)}.</p>`,
      `<p>Voce foi convidado(a) para administrar <strong>${escapeHtml(tenantName)}</strong> no Restaurant OS.</p>`,
      `<p><a href="${escapeHtml(data.actionUrl)}" style="display:inline-block;padding:10px 18px;background:#1f1f1f;color:#ffffff;text-decoration:none;border-radius:6px;">Definir minha senha</a></p>`,
      `<p>O link expira em <strong>${escapeHtml(expiresAt)}</strong> e so pode ser usado uma vez.</p>`,
      '<p>Se voce nao esperava este convite, ignore esta mensagem.</p>',
    ].join(''),
  );
  return {
    template: 'owner-invite',
    version: MAIL_TEMPLATE_VERSIONS['owner-invite'],
    subject,
    text,
    html,
  };
}

function renderPasswordRecovery(
  data: PasswordRecoveryMailData,
  regionalization: MailRegionalization,
): RenderedMail {
  const recipientName = headerSafe(data.recipientName);
  const expiresAt = formatMailDateTime(data.expiresAt, regionalization);
  const subject = 'Recuperacao de senha do Restaurant OS';
  const text = [
    `Ola, ${recipientName}.`,
    '',
    'Recebemos um pedido para redefinir a sua senha no Restaurant OS.',
    'Use o link abaixo para criar uma senha nova:',
    '',
    data.actionUrl,
    '',
    `O link expira em ${expiresAt} e so pode ser usado uma vez.`,
    'Se voce nao pediu a redefinicao, nenhuma acao e necessaria: sua senha atual continua valendo.',
  ].join('\n');
  const html = htmlLayout(
    'Recuperacao de senha',
    [
      `<p>Ola, ${escapeHtml(recipientName)}.</p>`,
      '<p>Recebemos um pedido para redefinir a sua senha no Restaurant OS.</p>',
      `<p><a href="${escapeHtml(data.actionUrl)}" style="display:inline-block;padding:10px 18px;background:#1f1f1f;color:#ffffff;text-decoration:none;border-radius:6px;">Redefinir senha</a></p>`,
      `<p>O link expira em <strong>${escapeHtml(expiresAt)}</strong> e so pode ser usado uma vez.</p>`,
      '<p>Se voce nao pediu a redefinicao, nenhuma acao e necessaria: sua senha atual continua valendo.</p>',
    ].join(''),
  );
  return {
    template: 'password-recovery',
    version: MAIL_TEMPLATE_VERSIONS['password-recovery'],
    subject,
    text,
    html,
  };
}

function renderPlatformPasswordChanged(
  data: PlatformPasswordChangedMailData,
  regionalization: MailRegionalization,
): RenderedMail {
  const recipientName = headerSafe(data.recipientName);
  const changedAt = formatMailDateTime(data.changedAt, regionalization);
  const expiresAt = formatMailDateTime(data.expiresAt, regionalization);
  // O assunto nunca carrega URL nem token — ele aparece em notificacao de
  // celular, em thread de resposta e no log do provedor.
  const subject =
    'Sua senha do Restaurant OS foi alterada por um administrador';
  const provisionalLine = data.requiresChange
    ? 'A senha entregue e PROVISORIA: voce sera levado(a) a escolher a sua no primeiro acesso, e ela deixa de valer sozinha em poucos dias.'
    : 'A senha entregue vale ate voce troca-la.';
  const text = [
    `Ola, ${recipientName}.`,
    '',
    `Em ${changedAt}, um administrador da plataforma definiu uma nova senha para a sua conta no Restaurant OS.`,
    'Sua senha anterior deixou de valer e as sessoes abertas foram encerradas.',
    '',
    provisionalLine,
    '',
    'Se voce nao esperava isto, escolha agora mesmo uma senha que so voce conhece:',
    '',
    data.actionUrl,
    '',
    `O link expira em ${expiresAt} e so pode ser usado uma vez.`,
  ].join('\n');
  const html = htmlLayout(
    'Sua senha foi alterada por um administrador',
    [
      `<p>Ola, ${escapeHtml(recipientName)}.</p>`,
      `<p>Em <strong>${escapeHtml(changedAt)}</strong>, um administrador da plataforma definiu uma nova senha para a sua conta no Restaurant OS. A senha anterior deixou de valer e as sessoes abertas foram encerradas.</p>`,
      `<p>${escapeHtml(provisionalLine)}</p>`,
      '<p>Se voce nao esperava isto, escolha agora mesmo uma senha que so voce conhece:</p>',
      `<p><a href="${escapeHtml(data.actionUrl)}" style="display:inline-block;padding:10px 18px;background:#1f1f1f;color:#ffffff;text-decoration:none;border-radius:6px;">Definir minha senha</a></p>`,
      `<p>O link expira em <strong>${escapeHtml(expiresAt)}</strong> e so pode ser usado uma vez.</p>`,
    ].join(''),
  );
  return {
    template: 'platform-password-changed',
    version: MAIL_TEMPLATE_VERSIONS['platform-password-changed'],
    subject,
    text,
    html,
  };
}

function renderBillingInvoice(
  data: BillingInvoiceMailData,
  regionalization: MailRegionalization,
): RenderedMail {
  const tenantName = headerSafe(data.tenantName);
  const invoiceNumber = headerSafe(data.invoiceNumber);
  const amount = formatMailMoney(
    data.amountDueCents,
    data.currency,
    regionalization,
  );
  const dueDate = formatMailDateTime(data.dueDate, regionalization);
  const subject = `Fatura ${invoiceNumber} de ${tenantName} — vencimento ${headerSafe(dueDate)}`;
  const textLines = [
    `Fatura ${invoiceNumber} — ${tenantName}`,
    '',
    `Valor: ${amount}`,
    `Vencimento: ${dueDate}`,
  ];
  if (data.portalUrl) {
    textLines.push(
      '',
      'Consulte os detalhes e pague pelo portal:',
      data.portalUrl,
    );
  }
  textLines.push(
    '',
    'Se o pagamento ja foi feito, desconsidere esta mensagem.',
  );
  const htmlParts = [
    `<p>Fatura <strong>${escapeHtml(invoiceNumber)}</strong> de <strong>${escapeHtml(tenantName)}</strong>.</p>`,
    `<p>Valor: <strong>${escapeHtml(amount)}</strong><br />Vencimento: <strong>${escapeHtml(dueDate)}</strong></p>`,
  ];
  if (data.portalUrl) {
    htmlParts.push(
      `<p><a href="${escapeHtml(data.portalUrl)}" style="display:inline-block;padding:10px 18px;background:#1f1f1f;color:#ffffff;text-decoration:none;border-radius:6px;">Ver fatura</a></p>`,
    );
  }
  htmlParts.push(
    '<p>Se o pagamento ja foi feito, desconsidere esta mensagem.</p>',
  );
  const html = htmlLayout(
    `Fatura ${escapeHtml(invoiceNumber)}`,
    htmlParts.join(''),
  );
  return {
    template: 'billing-invoice',
    version: MAIL_TEMPLATE_VERSIONS['billing-invoice'],
    subject,
    text: textLines.join('\n'),
    html,
  };
}

const SEVERITY_LABELS: Record<OperationalAlertSeverity, string> = {
  INFO: 'Informativo',
  WARNING: 'Atencao',
  CRITICAL: 'Critico',
};

function renderOperationalAlert(
  data: OperationalAlertMailData,
  regionalization: MailRegionalization,
): RenderedMail {
  const tenantName = headerSafe(data.tenantName);
  const branchName = headerSafe(data.branchName);
  const alertTitle = headerSafe(data.alertTitle);
  const severity = SEVERITY_LABELS[data.severity];
  const occurredAt = formatMailDateTime(data.occurredAt, regionalization);
  const subject = `[${severity}] ${alertTitle} — ${branchName}`;
  const text = [
    `Alerta operacional — ${tenantName} / ${branchName}`,
    '',
    `Severidade: ${severity}`,
    `Quando: ${occurredAt}`,
    `Alerta: ${alertTitle}`,
    '',
    data.summary,
    '',
    'Detalhes completos na Central Operacional do Restaurant OS.',
  ].join('\n');
  const html = htmlLayout(
    `Alerta operacional: ${escapeHtml(alertTitle)}`,
    [
      `<p><strong>${escapeHtml(tenantName)}</strong> / ${escapeHtml(branchName)}</p>`,
      `<p>Severidade: <strong>${escapeHtml(severity)}</strong><br />Quando: <strong>${escapeHtml(occurredAt)}</strong></p>`,
      `<p>${escapeHtml(data.summary)}</p>`,
      '<p>Detalhes completos na Central Operacional do Restaurant OS.</p>',
    ].join(''),
  );
  return {
    template: 'operational-alert',
    version: MAIL_TEMPLATE_VERSIONS['operational-alert'],
    subject,
    text,
    html,
  };
}

function renderCustomerAccountInactivityNotice(
  data: CustomerAccountInactivityNoticeMailData,
  regionalization: MailRegionalization,
): RenderedMail {
  const recipientName = headerSafe(data.recipientName);
  const storeName = headerSafe(data.storeName);
  const erasesAt = formatDateTime(data.erasesAt, regionalization, {
    dateStyle: 'long',
  });
  const subject = `Sua conta na ${storeName} sera apagada por falta de uso`;
  const keep = data.storeUrl
    ? `Para manter a conta, os seus pontos e os seus enderecos, e so entrar na loja ou fazer um pedido ate essa data: ${data.storeUrl}`
    : 'Para manter a conta, os seus pontos e os seus enderecos, e so entrar na loja ou fazer um pedido ate essa data.';
  const text = [
    `Ola, ${recipientName}.`,
    '',
    `A sua conta na ${storeName} esta ha quase dois anos sem nenhum pedido ou acesso. Como diz o nosso aviso de privacidade, contas paradas por 24 meses sao apagadas, e a sua sera apagada em ${erasesAt}.`,
    '',
    keep,
    '',
    'Se voce nao quiser mais a conta, nao precisa fazer nada: na data acima os seus dados sao apagados e os pontos do Clube deixam de existir.',
  ].join('\n');
  const html = htmlLayout(
    'Sua conta sera apagada por falta de uso',
    [
      `<p>Ola, ${escapeHtml(recipientName)}.</p>`,
      `<p>A sua conta na <strong>${escapeHtml(storeName)}</strong> esta ha quase dois anos sem nenhum pedido ou acesso. Como diz o nosso aviso de privacidade, contas paradas por 24 meses sao apagadas, e a sua sera apagada em <strong>${escapeHtml(erasesAt)}</strong>.</p>`,
      data.storeUrl
        ? `<p>Para manter a conta, os seus pontos e os seus enderecos, e so entrar na loja ou fazer um pedido ate essa data.</p><p><a href="${escapeHtml(data.storeUrl)}" style="display:inline-block;padding:10px 18px;background:#1f1f1f;color:#ffffff;text-decoration:none;border-radius:6px;">Abrir a loja</a></p>`
        : '<p>Para manter a conta, os seus pontos e os seus enderecos, e so entrar na loja ou fazer um pedido ate essa data.</p>',
      '<p>Se voce nao quiser mais a conta, nao precisa fazer nada: na data acima os seus dados sao apagados e os pontos do Clube deixam de existir.</p>',
    ].join(''),
  );
  return {
    template: 'customer-account-inactivity-notice',
    version: MAIL_TEMPLATE_VERSIONS['customer-account-inactivity-notice'],
    subject,
    text,
    html,
  };
}

export function renderMailTemplate(
  request: MailRenderRequest,
  regionalization: MailRegionalization,
): RenderedMail {
  switch (request.template) {
    case 'owner-invite':
      return renderOwnerInvite(request.data, regionalization);
    case 'password-recovery':
      return renderPasswordRecovery(request.data, regionalization);
    case 'customer-email-verification': {
      const expires = formatMailDateTime(
        request.data.expiresAt,
        regionalization,
      );
      return {
        template: 'customer-email-verification',
        version: 1,
        subject: 'Confirme o e-mail da sua conta na loja',
        text: `Confirme que este e-mail e seu para recuperar sua conta quando precisar.\n\n${request.data.actionUrl}\n\nO link vale ate ${expires} e so pode ser usado uma vez. Se voce nao criou esta conta, ignore a mensagem.`,
        html: htmlLayout(
          'Confirme seu e-mail',
          `<p>Confirme que este e-mail e seu para recuperar sua conta quando precisar.</p><p><a href="${escapeHtml(request.data.actionUrl)}">Confirmar e-mail</a></p><p>O link vale ate ${escapeHtml(expires)} e so pode ser usado uma vez.</p><p>Se voce nao criou esta conta, ignore a mensagem.</p>`,
        ),
      };
    }
    case 'platform-password-changed':
      return renderPlatformPasswordChanged(request.data, regionalization);
    case 'billing-invoice':
      return renderBillingInvoice(request.data, regionalization);
    case 'operational-alert':
      return renderOperationalAlert(request.data, regionalization);
    case 'customer-account-inactivity-notice':
      return renderCustomerAccountInactivityNotice(
        request.data,
        regionalization,
      );
  }
}
