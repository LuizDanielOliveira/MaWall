import {
  MAIL_TEMPLATE_VERSIONS,
  renderMailTemplate,
  type MailRenderRequest,
  type RenderedMail,
} from './mail-templates';

/**
 * MAIL-001 — prova de render dos templates tipados.
 *
 * O que este spec garante:
 * - os quatro templates renderizam subject/text/html com os dados tipados;
 * - dado de um tenant NUNCA vaza para o render de outro (pureza: nenhum
 *   estado de modulo sobrevive entre renders);
 * - subject nunca carrega URL/token e nao aceita header injection;
 * - interpolacao em HTML e sempre escapada (template injection).
 */

const INVITE_URL = 'http://localhost:5173/auth/set-password#token=tok-convite';
const RESET_URL = 'http://localhost:5173/auth/set-password#token=tok-reset';

function inviteRequest(): MailRenderRequest {
  return {
    template: 'owner-invite',
    data: {
      tenantName: 'Cantina da Alice',
      recipientName: 'Alice Prado',
      actionUrl: INVITE_URL,
      expiresAt: new Date('2026-08-08T15:00:00Z'),
    },
  };
}

function allRequests(): MailRenderRequest[] {
  return [
    inviteRequest(),
    {
      template: 'password-recovery',
      data: {
        recipientName: 'Bruno Sales',
        actionUrl: RESET_URL,
        expiresAt: new Date('2026-08-07T18:30:00Z'),
      },
    },
    {
      template: 'billing-invoice',
      data: {
        tenantName: 'Bistro do Bruno',
        invoiceNumber: 'INV-2026-0042',
        amountDueCents: 129_90,
        currency: 'BRL',
        dueDate: new Date('2026-08-15T03:00:00Z'),
        portalUrl: 'http://localhost:5173/billing/portal',
      },
    },
    {
      template: 'operational-alert',
      data: {
        tenantName: 'Bistro do Bruno',
        branchName: 'Unidade Centro',
        alertTitle: 'Estoque critico de insumo',
        severity: 'CRITICAL',
        summary: 'O insumo farinha caiu abaixo do minimo configurado.',
        occurredAt: new Date('2026-08-07T12:00:00Z'),
      },
    },
  ];
}

describe('templates transacionais (MAIL-001)', () => {
  it('renderiza os quatro templates com subject, text e html versionados', () => {
    for (const request of allRequests()) {
      const rendered: RenderedMail = renderMailTemplate(request);
      expect(rendered.template).toBe(request.template);
      expect(rendered.version).toBe(MAIL_TEMPLATE_VERSIONS[request.template]);
      expect(rendered.subject.length).toBeGreaterThan(0);
      expect(rendered.text.length).toBeGreaterThan(0);
      expect(rendered.html).toContain('</div>');
    }
  });

  it('poe o actionUrl no corpo (text e html), nunca no subject', () => {
    const invite = renderMailTemplate(inviteRequest());
    expect(invite.text).toContain(INVITE_URL);
    expect(invite.html).toContain('href="http://localhost:5173');
    // Token de uso unico em subject vaza em notificacao, thread e log do
    // provedor — nenhum template pode carregar URL no assunto.
    for (const request of allRequests()) {
      const rendered = renderMailTemplate(request);
      expect(rendered.subject).not.toContain('http');
      expect(rendered.subject).not.toContain('token');
    }
  });

  it('nao vaza dado de um tenant no render de outro (funcoes puras)', () => {
    const first = renderMailTemplate(inviteRequest());
    const otherTenant = renderMailTemplate({
      template: 'billing-invoice',
      data: {
        tenantName: 'Bistro do Bruno',
        invoiceNumber: 'INV-2026-0099',
        amountDueCents: 59_00,
        currency: 'BRL',
        dueDate: new Date('2026-09-01T03:00:00Z'),
      },
    });
    const serialized = JSON.stringify(otherTenant);
    expect(serialized).not.toContain('Alice');
    expect(serialized).not.toContain('Cantina');
    expect(serialized).not.toContain('tok-convite');

    // Re-render do primeiro tenant e byte a byte identico: nenhum estado de
    // modulo acumulou nada entre os dois renders.
    expect(renderMailTemplate(inviteRequest())).toEqual(first);
  });

  it('escapa interpolacao no HTML contra template injection', () => {
    const hostile = renderMailTemplate({
      template: 'owner-invite',
      data: {
        tenantName: '<script>alert(1)</script>',
        recipientName: '"><img src=x onerror=alert(2)>',
        actionUrl: 'http://localhost:5173/x" onmouseover="alert(3)',
        expiresAt: new Date('2026-08-08T15:00:00Z'),
      },
    });
    expect(hostile.html).not.toContain('<script>');
    expect(hostile.html).not.toContain('<img src=x');
    expect(hostile.html).toContain('&lt;script&gt;');
    // A URL interpolada em atributo tambem e escapada: a aspa hostil nao
    // fecha o href.
    expect(hostile.html).not.toContain('" onmouseover="');
  });

  it('sanitiza o subject contra header injection', () => {
    const hostile = renderMailTemplate({
      template: 'operational-alert',
      data: {
        tenantName: 'Casa',
        branchName: 'Unidade\r\nBcc: eve@exemplo.com',
        alertTitle: 'Titulo\ncom quebra',
        severity: 'WARNING',
        summary: 'Resumo qualquer.',
        occurredAt: new Date('2026-08-07T12:00:00Z'),
      },
    });
    expect(hostile.subject).not.toContain('\r');
    expect(hostile.subject).not.toContain('\n');
    expect(hostile.subject).toContain('Titulo com quebra');
  });
});
