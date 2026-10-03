import {
  MAIL_TEMPLATE_VERSIONS,
  renderMailTemplate,
  type MailRegionalization,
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
 * - interpolacao em HTML e sempre escapada (template injection);
 * - MONEY-01: locale/timeZone vem da regionalizacao resolvida pelo chamador
 *   (nada de 'pt-BR' hardcoded) e dinheiro passa pelo formatMoney canonico.
 */

const INVITE_URL = 'http://localhost:5173/auth/set-password#token=tok-convite';
const RESET_URL = 'http://localhost:5173/auth/set-password#token=tok-reset';

const PT_BR: MailRegionalization = {
  locale: 'pt-BR',
  timeZone: 'America/Sao_Paulo',
};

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
    {
      template: 'customer-account-inactivity-notice',
      data: {
        recipientName: 'Ana Souza',
        storeName: 'Pizzaria Centro',
        storeUrl: 'https://pedir.mawall.test/pedir/pizzaria',
        erasesAt: new Date('2028-10-02T15:00:00Z'),
      },
    },
  ];
}

describe('templates transacionais (MAIL-001)', () => {
  it('renderiza os quatro templates com subject, text e html versionados', () => {
    for (const request of allRequests()) {
      const rendered: RenderedMail = renderMailTemplate(request, PT_BR);
      expect(rendered.template).toBe(request.template);
      expect(rendered.version).toBe(MAIL_TEMPLATE_VERSIONS[request.template]);
      expect(rendered.subject.length).toBeGreaterThan(0);
      expect(rendered.text.length).toBeGreaterThan(0);
      expect(rendered.html).toContain('</div>');
    }
  });

  it('poe o actionUrl no corpo (text e html), nunca no subject', () => {
    const invite = renderMailTemplate(inviteRequest(), PT_BR);
    expect(invite.text).toContain(INVITE_URL);
    expect(invite.html).toContain('href="http://localhost:5173');
    // Token de uso unico em subject vaza em notificacao, thread e log do
    // provedor — nenhum template pode carregar URL no assunto.
    for (const request of allRequests()) {
      const rendered = renderMailTemplate(request, PT_BR);
      expect(rendered.subject).not.toContain('http');
      expect(rendered.subject).not.toContain('token');
    }
  });

  it('nao vaza dado de um tenant no render de outro (funcoes puras)', () => {
    const first = renderMailTemplate(inviteRequest(), PT_BR);
    const otherTenant = renderMailTemplate(
      {
        template: 'billing-invoice',
        data: {
          tenantName: 'Bistro do Bruno',
          invoiceNumber: 'INV-2026-0099',
          amountDueCents: 59_00,
          currency: 'BRL',
          dueDate: new Date('2026-09-01T03:00:00Z'),
        },
      },
      PT_BR,
    );
    const serialized = JSON.stringify(otherTenant);
    expect(serialized).not.toContain('Alice');
    expect(serialized).not.toContain('Cantina');
    expect(serialized).not.toContain('tok-convite');

    // Re-render do primeiro tenant e byte a byte identico: nenhum estado de
    // modulo acumulou nada entre os dois renders.
    expect(renderMailTemplate(inviteRequest(), PT_BR)).toEqual(first);
  });

  it('escapa interpolacao no HTML contra template injection', () => {
    const hostile = renderMailTemplate(
      {
        template: 'owner-invite',
        data: {
          tenantName: '<script>alert(1)</script>',
          recipientName: '"><img src=x onerror=alert(2)>',
          actionUrl: 'http://localhost:5173/x" onmouseover="alert(3)',
          expiresAt: new Date('2026-08-08T15:00:00Z'),
        },
      },
      PT_BR,
    );
    expect(hostile.html).not.toContain('<script>');
    expect(hostile.html).not.toContain('<img src=x');
    expect(hostile.html).toContain('&lt;script&gt;');
    // A URL interpolada em atributo tambem e escapada: a aspa hostil nao
    // fecha o href.
    expect(hostile.html).not.toContain('" onmouseover="');
  });

  it('sanitiza o subject contra header injection', () => {
    const hostile = renderMailTemplate(
      {
        template: 'operational-alert',
        data: {
          tenantName: 'Casa',
          branchName: 'Unidade\r\nBcc: eve@exemplo.com',
          alertTitle: 'Titulo\ncom quebra',
          severity: 'WARNING',
          summary: 'Resumo qualquer.',
          occurredAt: new Date('2026-08-07T12:00:00Z'),
        },
      },
      PT_BR,
    );
    expect(hostile.subject).not.toContain('\r');
    expect(hostile.subject).not.toContain('\n');
    expect(hostile.subject).toContain('Titulo com quebra');
  });
});

describe('regionalizacao dos templates (MONEY-01)', () => {
  // 2026-08-15T03:00Z e meia-noite de 15/08 em Sao Paulo (UTC-3) e ainda
  // 14/08 23:00 em New York (UTC-4): o mesmo instante muda de DIA conforme o
  // fuso, que e exatamente o que um 'America/Sao_Paulo' hardcoded escondia.
  function invoiceRequest(): MailRenderRequest {
    return {
      template: 'billing-invoice',
      data: {
        tenantName: 'Bistro do Bruno',
        invoiceNumber: 'INV-2026-0042',
        amountDueCents: 129_90,
        currency: 'BRL',
        dueDate: new Date('2026-08-15T03:00:00Z'),
      },
    };
  }

  it('pt-BR + America/Sao_Paulo: virgula decimal e o dia LOCAL da filial', () => {
    const rendered = renderMailTemplate(invoiceRequest(), PT_BR);
    // Dinheiro pelo formatMoney canonico (cents inteiros, sem cents/100).
    expect(rendered.text).toContain('129,90');
    expect(rendered.text).toContain('R$');
    expect(rendered.text).toContain('15/08/2026');
    expect(rendered.subject).toContain('15/08/2026');
  });

  it('en-US + America/New_York: ponto decimal e o dia local correspondente', () => {
    const rendered = renderMailTemplate(invoiceRequest(), {
      locale: 'en-US',
      timeZone: 'America/New_York',
    });
    // Mesma moeda (colada ao valor da fatura), formatada no locale do leitor.
    expect(rendered.text).toContain('129.90');
    expect(rendered.text).toContain('R$');
    expect(rendered.text).not.toContain('129,90');
    // O instante nao mudou; o dia exibido segue o fuso recebido.
    expect(rendered.text).toContain('8/14/26');
  });

  it('a data de expiracao do convite tambem segue a regionalizacao recebida', () => {
    // 15:00Z = 12:00 em Sao Paulo e 11:00 em New York no mesmo instante.
    const saoPaulo = renderMailTemplate(inviteRequest(), PT_BR);
    const newYork = renderMailTemplate(inviteRequest(), {
      locale: 'en-US',
      timeZone: 'America/New_York',
    });
    expect(saoPaulo.text).toContain('08/08/2026');
    expect(saoPaulo.text).toContain('12:00');
    expect(newYork.text).toContain('8/8/26');
    expect(newYork.text).toContain('11:00');
  });

  /*
   * ONDA R1 (aviso de privacidade 2026-10-02): o aviso de conta parada diz a
   * data, o que se perde e o unico gesto que mantem a conta — e nao carrega
   * token nenhum (o link e o endereco publico da loja).
   */
  it('o aviso de conta parada diz a data local, o que se perde e como manter, sem token', () => {
    const rendered = renderMailTemplate(
      {
        template: 'customer-account-inactivity-notice',
        data: {
          recipientName: 'Ana <b>Souza</b>',
          storeName: 'Pizzaria Centro',
          storeUrl: 'https://pedir.mawall.test/pedir/pizzaria',
          erasesAt: new Date('2028-10-02T15:00:00Z'),
        },
      },
      PT_BR,
    );
    expect(rendered.subject).toBe(
      'Sua conta na Pizzaria Centro sera apagada por falta de uso',
    );
    expect(rendered.text).toContain('2 de outubro de 2028');
    expect(rendered.text).toContain('pontos');
    expect(rendered.text).toContain('entrar na loja ou fazer um pedido');
    expect(rendered.text).toContain('https://pedir.mawall.test/pedir/pizzaria');
    expect(rendered.html).toContain('Ana &lt;b&gt;Souza&lt;/b&gt;');
    expect(rendered.html).not.toContain('<b>Souza</b>');
    expect(`${rendered.text}${rendered.html}`).not.toMatch(/token|redefinir/i);
    // Sem endereco da loja, a frase continua certa — so sem botao.
    const semLink = renderMailTemplate(
      {
        template: 'customer-account-inactivity-notice',
        data: {
          recipientName: 'Ana',
          storeName: 'Pizzaria Centro',
          storeUrl: null,
          erasesAt: new Date('2028-10-02T15:00:00Z'),
        },
      },
      PT_BR,
    );
    expect(semLink.html).not.toContain('href=');
    expect(semLink.text).toContain('entrar na loja ou fazer um pedido');
  });
});
