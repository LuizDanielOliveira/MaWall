import { Logger } from '@nestjs/common';
import { AlertSeverity, UserStatus } from '@prisma/client';
import { AlertDeliveryService } from './alert-delivery.service';

/**
 * O ATO de interromper — a parte que fala com o mundo.
 *
 * A decisao de quem acordar mora em `alert-delivery.policy.ts` e tem spec
 * propria. Aqui provamos o que so aparece quando ha banco e rede no caminho:
 * canal desligado que se ANUNCIA desligado, inscricao morta que some, e o
 * carimbo que impede a varredura de virar uma tempestade de avisos.
 */

const ALERTA = {
  id: 'alerta-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  severity: AlertSeverity.CRITICAL,
  title: 'Caixa nao fechou',
  message: 'Diferenca de R$ 120,00 no fechamento.',
};

function montar(opcoes: {
  configurado?: boolean;
  aparelhos?: { id: string; endpoint: string; p256dh: string; auth: string }[];
  destinatarios?: { id: string }[];
  jaEntregue?: { severity: AlertSeverity }[];
  enviar?: jest.Mock;
}) {
  const enviar = opcoes.enviar ?? jest.fn().mockResolvedValue('ENTREGUE');
  const configurado = opcoes.configurado ?? true;
  const transporte = {
    nome: 'WEB_PUSH',
    configurado,
    enviar,
    // O diagnostico e o que faz o log do alerta perdido nomear as variaveis que
    // faltam, em vez de so dizer "nao configurado" e deixar o operador adivinhar.
    diagnostico: () => ({
      estado: configurado ? ('PRONTO' as const) : ('SEM_CHAVE' as const),
      configurado,
      ausentes: configurado
        ? []
        : ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'],
    }),
  };
  const prisma = {
    branchSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    branch: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: 'America/Sao_Paulo' }),
    },
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue(opcoes.destinatarios ?? [{ id: 'dono-1' }]),
    },
    alertNotification: {
      findMany: jest.fn().mockResolvedValue(opcoes.jaEntregue ?? []),
      create: jest.fn().mockResolvedValue({}),
    },
    pushSubscription: {
      findMany: jest.fn().mockResolvedValue(opcoes.aparelhos ?? []),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const service = new AlertDeliveryService(
    prisma as never,
    transporte as never,
  );
  return { service, prisma, enviar };
}

const APARELHO = {
  id: 'aparelho-1',
  endpoint: 'https://push.exemplo/abc',
  p256dh: 'chave-publica',
  auth: 'segredo',
};

/**
 * Le um argumento gravado COM TIPO.
 *
 * `mock.calls[0][0]` e `any`, e encadear `.where.status` a partir dali faz duas
 * coisas ruins de uma vez: infla a divida de acesso inseguro do orcamento de
 * lint e, pior, esconde erro de digitacao no nome do campo — a assercao passaria
 * lendo `undefined` e ninguem notaria.
 */
function argumento<T>(
  mock: { mock: { calls: unknown[][] } },
  chamada = 0,
  indice = 0,
): T {
  return mock.mock.calls[chamada][indice] as T;
}

type FiltroDeUsuario = {
  where: {
    tenantId: string;
    status: UserStatus;
    OR: { branchId: string | null }[];
    roles: unknown;
  };
};

type FiltroDeInscricao = {
  where: { id: string; tenantId: string; branchId: string };
};

type FiltroDeNotificacao = {
  where: {
    tenantId: string;
    branchId: string;
    alertId: string;
    userId: string;
  };
};

describe('AlertDeliveryService', () => {
  /**
   * Canal desligado tem de DIZER que esta desligado.
   *
   * Sem VAPID nao ha como avisar ninguem — e ate aqui tudo bem. O que nao pode
   * e o sistema seguir em frente calado, porque ai o dono acredita que sera
   * avisado e nao sera. O motivo explicito e a diferenca entre "nao configurado"
   * e "configurado e falhou".
   */
  it('sem chave configurada, reporta o motivo em vez de calar', async () => {
    const { service, prisma } = montar({ configurado: false });

    const resumo = await service.entregar(ALERTA);

    expect(resumo.motivo).toBe('TRANSPORTE_NAO_CONFIGURADO');
    expect(resumo.entregue).toBe(0);
    // E nao gasta consulta nenhuma: sem canal, nao ha o que resolver.
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  /**
   * O LOG DO ALERTA PERDIDO TEM DE CARREGAR A CORRECAO, e sair em ERROR.
   *
   * Ate 15/08/2026 esta linha era WARN e dizia apenas "transporte nao
   * configurado". Num painel de producao — que se le com filtro de nivel —
   * WARN some junto com o ruido de rotina, e mesmo lida a linha nao dizia O QUE
   * configurar. Um alerta que nao alcanca ninguem E uma falha: e o momento em
   * que o dono deixa de ser avisado de um problema de dinheiro.
   */
  it('o alerta perdido sai em ERROR nomeando as variaveis que faltam', async () => {
    const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service } = montar({ configurado: false });

    await service.entregar(ALERTA);

    const linha = JSON.parse(String(erro.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >;
    expect(linha).toMatchObject({
      event: 'alert_delivery_transport_unconfigured',
      state: 'SEM_CHAVE',
      severity: AlertSeverity.CRITICAL,
      reason: 'VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT',
    });
    expect(aviso).not.toHaveBeenCalled();
    // O corpo do alerta nao entra no log: o que se perde e a entrega, nao a
    // privacidade de quem esta na comanda.
    expect(String(erro.mock.calls[0]?.[0])).not.toContain(ALERTA.message);
    erro.mockRestore();
    aviso.mockRestore();
  });

  it('so procura destinatario com a permissao de alerta, ativo e da filial', async () => {
    const { service, prisma } = montar({ aparelhos: [APARELHO] });

    await service.entregar(ALERTA);

    const filtro = argumento<FiltroDeUsuario>(prisma.user.findMany).where;
    expect(filtro.tenantId).toBe('tenant-1');
    expect(filtro.status).toBe(UserStatus.ACTIVE);
    // O dono de rede tem `branchId: null` e precisa saber de todas as unidades.
    expect(filtro.OR).toEqual([{ branchId: 'branch-1' }, { branchId: null }]);
    expect(JSON.stringify(filtro.roles)).toContain('alert.manage');
  });

  it('entrega ao aparelho e registra o sucesso', async () => {
    const { service, prisma, enviar } = montar({ aparelhos: [APARELHO] });

    const resumo = await service.entregar(ALERTA);

    expect(enviar).toHaveBeenCalledTimes(1);
    expect(argumento<Record<string, unknown>>(enviar, 0, 1)).toMatchObject({
      title: ALERTA.title,
      alertId: ALERTA.id,
      severity: AlertSeverity.CRITICAL,
    });
    expect(resumo).toMatchObject({ entregue: 1, aparelhos: 1 });
    const escrita = argumento<
      FiltroDeInscricao & {
        data: { lastSuccessAt: unknown; failureCount: number };
      }
    >(prisma.pushSubscription.updateMany);
    expect(escrita.where).toEqual({
      id: APARELHO.id,
      tenantId: ALERTA.tenantId,
      branchId: ALERTA.branchId,
    });
    expect(escrita.data.failureCount).toBe(0);
    expect(escrita.data.lastSuccessAt).toBeInstanceOf(Date);
  });

  /**
   * 404/410 do servico de push nao e falha transitoria: e o aparelho dizendo que
   * a inscricao nao existe mais. Mante-la viva faria TODO alerta futuro gastar
   * uma chamada de rede para um endereco morto, para sempre.
   */
  it('inscricao morta e APAGADA, nao contada como falha', async () => {
    const { service, prisma } = montar({
      aparelhos: [APARELHO],
      enviar: jest.fn().mockResolvedValue('INSCRICAO_MORTA'),
    });

    await service.entregar(ALERTA);

    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({
      where: {
        id: APARELHO.id,
        tenantId: ALERTA.tenantId,
        branchId: ALERTA.branchId,
      },
    });
    expect(prisma.pushSubscription.updateMany).not.toHaveBeenCalled();
  });

  it('falha transitoria conta, e nao apaga o aparelho', async () => {
    const { service, prisma } = montar({
      aparelhos: [APARELHO],
      enviar: jest.fn().mockResolvedValue('FALHOU'),
    });

    await service.entregar(ALERTA);

    expect(prisma.pushSubscription.deleteMany).not.toHaveBeenCalled();
    expect(
      argumento<{ data: unknown }>(prisma.pushSubscription.updateMany).data,
    ).toMatchObject({
      failureCount: { increment: 1 },
    });
    expect(
      argumento<FiltroDeInscricao>(prisma.pushSubscription.updateMany).where,
    ).toEqual({
      id: APARELHO.id,
      tenantId: ALERTA.tenantId,
      branchId: ALERTA.branchId,
    });
  });

  it.each(['ENTREGUE', 'INSCRICAO_MORTA', 'FALHOU'] as const)(
    'um id injetado de outro tenant falha fechado no resultado %s',
    async (resultado) => {
      const aparelhoAlheio = { ...APARELHO, id: 'aparelho-do-tenant-2' };
      const { service, prisma } = montar({
        aparelhos: [aparelhoAlheio],
        enviar: jest.fn().mockResolvedValue(resultado),
      });
      const registroAlheio = {
        id: aparelhoAlheio.id,
        tenantId: 'tenant-2',
        branchId: 'branch-2',
      };
      let tocouRegistroAlheio = false;
      const aplicarEscopo = ({ where }: FiltroDeInscricao) => {
        const corresponde =
          where.id === registroAlheio.id &&
          where.tenantId === registroAlheio.tenantId &&
          where.branchId === registroAlheio.branchId;
        tocouRegistroAlheio ||= corresponde;
        return Promise.resolve({ count: corresponde ? 1 : 0 });
      };
      prisma.pushSubscription.updateMany.mockImplementation(aplicarEscopo);
      prisma.pushSubscription.deleteMany.mockImplementation(aplicarEscopo);

      await service.entregar(ALERTA);

      const escrita =
        resultado === 'INSCRICAO_MORTA'
          ? prisma.pushSubscription.deleteMany
          : prisma.pushSubscription.updateMany;
      expect(argumento<FiltroDeInscricao>(escrita).where).toEqual({
        id: aparelhoAlheio.id,
        tenantId: ALERTA.tenantId,
        branchId: ALERTA.branchId,
      });
      expect(tocouRegistroAlheio).toBe(false);
    },
  );

  /**
   * O CARIMBO SAI MESMO COM ZERO APARELHOS, e este e o teste que impede uma
   * tempestade: a varredura reencontra o mesmo alerta aberto segundos depois, e
   * sem o carimbo ela tentaria de novo, e de novo, para sempre.
   */
  it('carimba a entrega mesmo quando nenhum aparelho aceitou', async () => {
    const { service, prisma } = montar({
      aparelhos: [APARELHO],
      enviar: jest.fn().mockResolvedValue('FALHOU'),
    });

    const resumo = await service.entregar(ALERTA);

    expect(prisma.alertNotification.create).toHaveBeenCalled();
    expect(
      argumento<{ data: unknown }>(prisma.alertNotification.create).data,
    ).toMatchObject({
      alertId: ALERTA.id,
      userId: 'dono-1',
      severity: AlertSeverity.CRITICAL,
      deviceCount: 0,
    });
    expect(resumo.motivo).toBe('SEM_APARELHO');
  });

  it('nao interrompe de novo quem ja foi interrompido nesta gravidade', async () => {
    const { service, prisma, enviar } = montar({
      aparelhos: [APARELHO],
      jaEntregue: [{ severity: AlertSeverity.CRITICAL }],
    });

    const resumo = await service.entregar(ALERTA);

    expect(enviar).not.toHaveBeenCalled();
    expect(prisma.alertNotification.create).not.toHaveBeenCalled();
    expect(resumo.motivo).toBe('POLITICA');
  });

  it('carimbo homonimo de outro tenant nao suprime a entrega atual', async () => {
    const { service, prisma, enviar } = montar({ aparelhos: [APARELHO] });
    prisma.alertNotification.findMany.mockImplementation(
      ({ where }: FiltroDeNotificacao) => {
        const pertenceAoAlertaAtual =
          where.tenantId === ALERTA.tenantId &&
          where.branchId === ALERTA.branchId;
        return Promise.resolve(
          pertenceAoAlertaAtual ? [] : [{ severity: AlertSeverity.CRITICAL }],
        );
      },
    );

    await service.entregar(ALERTA);

    expect(enviar).toHaveBeenCalledTimes(1);
    expect(
      argumento<FiltroDeNotificacao>(prisma.alertNotification.findMany).where,
    ).toEqual({
      tenantId: ALERTA.tenantId,
      branchId: ALERTA.branchId,
      alertId: ALERTA.id,
      userId: 'dono-1',
    });
  });

  it('sem ninguem com a permissao, diz que nao ha destinatario', async () => {
    const { service } = montar({ destinatarios: [] });

    const resumo = await service.entregar(ALERTA);

    expect(resumo.motivo).toBe('SEM_DESTINATARIO');
  });

  /**
   * Entrega e efeito de borda. Se o banco cair no meio, o alerta ainda tem de
   * existir e aparecer na tela — quem chamou nao pode receber a excecao.
   */
  it('falha interna vira resumo vazio, nunca excecao para quem chamou', async () => {
    const { service, prisma } = montar({ aparelhos: [APARELHO] });
    prisma.user.findMany.mockRejectedValue(new Error('banco fora'));

    await expect(service.entregar(ALERTA)).resolves.toMatchObject({
      entregue: 0,
    });
  });

  it('não inventa fuso quando a filial do alerta não existe', async () => {
    const { service, prisma, enviar } = montar({ aparelhos: [APARELHO] });
    prisma.branch.findUnique.mockResolvedValue(null);

    await expect(service.entregar(ALERTA)).resolves.toMatchObject({
      entregue: 0,
    });
    expect(enviar).not.toHaveBeenCalled();
  });
});
