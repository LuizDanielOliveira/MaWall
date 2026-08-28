import type { JwtPayload } from '../auth/auth.types';
import { PublicOrderInboxController } from './public-order-inbox.controller';
import { PublicOrderInboxService } from './public-order-inbox.service';
import {
  derivedTrackingToken,
  hashTrackingToken,
  newTrackingToken,
} from './public-order.service';

/**
 * O LINK QUE O OPERADOR NAO TINHA COMO MANDAR (B4, camada 1).
 *
 * A tela da caixa de entrada ja monta a mensagem de WhatsApp para avisar o
 * cliente e ja procura um `trackingToken` no cartao da fila. O campo nunca
 * existiu na resposta: o banco guarda so o SHA-256 do token, e por muito tempo
 * nem o servidor conseguia reconstrui-lo. A mensagem saia sem link — justo no
 * caso que ela existe para resolver, que e o cliente que fechou a aba.
 *
 * O que estes testes fixam:
 *
 *   1. o token sai na fila AUTENTICADA, recalculado do id com o segredo do
 *      ambiente, e o link que ele forma realmente abre aquele pedido;
 *   2. o HASH continua sem sair — devolve-lo seria entregar a chave unica do
 *      comprovante sem que ela sirva para nada na tela;
 *   3. ticket antigo, gravado quando o token ainda era aleatorio, devolve
 *      `null` em vez de um link que abre "pedido nao encontrado";
 *   4. sessao de suporte READ_ONLY nao recebe o token: enquanto o pedido esta
 *      em revisao, ele tambem CANCELA, e a desistencia ficaria assinada como se
 *      fosse do cliente;
 *   5. sem segredo no ambiente a fila continua de pe — o link e enfeite da
 *      mensagem, e enfeite nao pode derrubar a tela inteira.
 */

const SEGREDO = 'segredo-de-teste';
const TICKET = 'ticket-1';

const OPERADOR = {
  sub: 'operador-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operador@loja.com',
  authVersion: 1,
} as unknown as JwtPayload;

/** Sessao de suporte do super-admin: READ_ONLY por contrato. */
const SUPORTE = {
  ...OPERADOR,
  act: { sub: 'plataforma-1' },
  sessionKind: 'SUPPORT',
  supportSessionId: 'sessao-1',
  supportTicketId: 'chamado-1',
  supportScope: 'READ_ONLY',
  exp: 2_000_000_000,
} as unknown as JwtPayload;

type LinhaDaFila = {
  id: string;
  trackingTokenHash: string;
  sourceIpHash: string | null;
  customerPhone: string | null;
  createdAt: Date;
};

function linha(overrides: Partial<LinhaDaFila> = {}): LinhaDaFila {
  return {
    id: TICKET,
    trackingTokenHash: derivedTrackingToken(TICKET, SEGREDO).hash,
    sourceIpHash: 'hash-remetente',
    customerPhone: '11988887777',
    createdAt: new Date(),
    ...overrides,
  };
}

function montar(
  linhas: LinhaDaFila[],
  ambiente: Record<string, unknown> = {
    NODE_ENV: 'test',
    PUBLIC_STORE_TOKEN_SECRET: SEGREDO,
  },
) {
  const prisma = {
    publicOrderTicket: { findMany: jest.fn().mockResolvedValue(linhas) },
    // A fila separa "agora" de "agendado" pelo preparo maximo da filial. Nenhum
    // caso daqui e agendado, mas a porta precisa existir no falso: sem ela o
    // servico morre antes de chegar no campo que este arquivo mede.
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({ publicStorePrepMinutesMax: 40 }),
    },
  };
  const service = new PublicOrderInboxService(
    prisma as never,
    // Pedido, tempo real, auditoria, cobranca, sinais e roteirizador: `list`
    // nao toca em nenhum deles, mas a POSICAO importa — `isolatedModules` nao
    // acusa argumento faltando, e o proximo caso escrito aqui receberia
    // `undefined` no lugar errado.
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const controller = new PublicOrderInboxController(service, {
    get: jest.fn((chave: string) => ambiente[chave]),
  } as never);
  return { service, controller, prisma };
}

describe('caixa de entrada do link: o token de acompanhamento do cliente', () => {
  it('devolve o token recalculado do id, e o link abre aquele pedido', async () => {
    const { controller } = montar([linha()]);

    const fila = await controller.list(OPERADOR);

    const esperado = derivedTrackingToken(TICKET, SEGREDO).token;
    expect(fila[0].trackingToken).toBe(esperado);
    // A prova de que o link nao e enfeite: o hash do que saiu e exatamente o
    // que o banco guarda, entao `GET /t/:token` encontra este ticket.
    expect(hashTrackingToken(fila[0].trackingToken as string)).toBe(
      linha().trackingTokenHash,
    );
  });

  it('o HASH nao sai na resposta — ele entra so como link', async () => {
    const { controller } = montar([linha()]);

    const fila = await controller.list(OPERADOR);

    expect(fila[0]).not.toHaveProperty('trackingTokenHash');
    expect(JSON.stringify(fila)).not.toContain(linha().trackingTokenHash);
  });

  it('ticket antigo, de token aleatorio, devolve null em vez de link morto', async () => {
    // Antes da derivacao, o token era `randomBytes` e so existia na resposta ao
    // cliente: o servidor NAO tem como reconstrui-lo. Devolver o token derivado
    // mesmo assim mandaria o cliente para "pedido nao encontrado" — pior que
    // mandar a mensagem sem link.
    const { controller } = montar([
      linha({ trackingTokenHash: newTrackingToken().hash }),
    ]);

    const fila = await controller.list(OPERADOR);

    expect(fila[0].trackingToken).toBeNull();
  });

  it('sessao de suporte READ_ONLY nao recebe o token', async () => {
    // O token nao so mostra o pedido: enquanto ele esta em revisao, tambem
    // cancela — e o cancelamento fica assinado como se fosse do cliente. Uma
    // sessao READ_ONLY nao pode ganhar caminho de escrita pela porta dos fundos.
    const { controller } = montar([linha()]);

    const fila = await controller.list(SUPORTE);

    expect(fila[0].trackingToken).toBeNull();
    // E o resto da fila continua visivel: suporte perde o link, nao a leitura.
    expect(fila[0].id).toBe(TICKET);
  });

  it('sem segredo no ambiente, a fila continua respondendo e o link vem nulo', async () => {
    // O keyring EXIGE segredo em producao, e esta certo — e ele que assina
    // cotacao, carrinho e acompanhamento. Mas deixar a excecao subir aqui
    // tiraria a FILA INTEIRA do ar por causa de um enfeite da mensagem.
    const { controller } = montar([linha()], { NODE_ENV: 'production' });

    const fila = await controller.list(OPERADOR);

    expect(fila).toHaveLength(1);
    expect(fila[0].trackingToken).toBeNull();
  });

  it('chamada sem derivador (a API de sempre) responde como sempre', async () => {
    const { service } = montar([linha()]);

    const fila = await service.list(OPERADOR);

    // O campo existe e vem nulo: a tela ja trata `null`, e uma forma de
    // resposta estavel evita que o cartao mude de formato conforme quem chama.
    expect(fila[0].trackingToken).toBeNull();
    expect(fila[0]).not.toHaveProperty('trackingTokenHash');
    // O que a fila sempre devolveu continua no lugar.
    expect(fila[0]).toMatchObject({ id: TICKET, repeatFromSender: 1 });
  });
});
