import { DeliveryService } from './delivery.service';

/**
 * A ROTA DE QUEM JA SAIU NAO MUDA DEBAIXO DA MOTO.
 *
 * `optimizeCourierRoute` roda a cada `assign` e a cada `reassign`. Ate aqui
 * ela lia ASSIGNED e DISPATCHED juntas e reescrevia `routeSeq` de TODAS.
 *
 * POR QUE ISSO NAO DOI HOJE, e vai doer amanha: hoje cada entrega carrega a
 * propria geometria loja->casa, entao trocar o numero de uma parada nao muda
 * o caminho de ninguem — `routeSeq` e so um rotulo na tela. No minuto em que
 * as pernas forem ENCADEADAS (parada anterior -> esta parada), o mesmo numero
 * vira a CADEIA: atribuir uma entrega nova a um motoboy que ja esta na rua
 * renumeraria as paradas dele, e a rota passaria a ser outra com ele no meio
 * do caminho — seguindo para um endereco enquanto o servidor acha que ele vai
 * para outro, e o cliente esperando no primeiro.
 *
 * Este arquivo prende a regra ANTES da causa existir. Se ele ficar vermelho,
 * foi porque alguem devolveu o `routeSeq` do despachado para o laco de
 * escrita — e ninguem vai perceber pela tela.
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const COURIER = 'courier-1';

/** O que o laco de escrita grava, na forma que os casos leem. */
type Escrita = { where: { id: string }; data: { routeSeq: number } };

function prismaCom(paradas: AnyRecord[]) {
  const updates: Escrita[] = [];
  const tx: AnyRecord = {
    deliveryOrder: {
      update: jest.fn((args: Escrita) => {
        updates.push(args);
        return Promise.resolve({});
      }),
    },
  };
  const prisma: AnyRecord = {
    branch: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ latitude: -23.5, longitude: -47.4 }),
    },
    deliveryOrder: { findMany: jest.fn().mockResolvedValue(paradas) },
    $transaction: jest.fn((operacao: unknown): Promise<unknown> =>
      (operacao as (client: AnyRecord) => Promise<unknown>)(tx),
    ),
  };
  return { prisma, updates };
}

function servico(prisma: AnyRecord) {
  return new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { createWithin: jest.fn() } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
}

const naRua = (id: string, routeSeq: number, lat: number, lng: number) => ({
  id,
  latitude: lat,
  longitude: lng,
  status: 'DISPATCHED',
  routeSeq,
});
const naLoja = (id: string, lat: number, lng: number) => ({
  id,
  latitude: lat,
  longitude: lng,
  status: 'ASSIGNED',
  routeSeq: null,
});

describe('a rota de quem ja saiu nao muda', () => {
  it('parada DISPATCHED nao recebe escrita nenhuma', async () => {
    const { prisma, updates } = prismaCom([
      naRua('ja-saiu', 1, -23.51, -47.41),
      naLoja('na-fila', -23.52, -47.42),
    ]);

    await servico(prisma).optimizeCourierRoute(TENANT, BRANCH, COURIER);

    // O LACO DE ESCRITA E A PROVA: uma unica linha tocada, e nao a que ja esta
    // na rua. Se `ja-saiu` aparecer aqui, a rota dele foi reescrita.
    expect(updates).toHaveLength(1);
    expect(updates[0].where).toEqual({ id: 'na-fila' });
  });

  it('a fila e numerada DEPOIS de quem ja saiu, sem colidir', async () => {
    const { prisma, updates } = prismaCom([
      naRua('r1', 1, -23.51, -47.41),
      naRua('r2', 2, -23.52, -47.42),
      naLoja('f1', -23.53, -47.43),
      naLoja('f2', -23.54, -47.44),
    ]);

    await servico(prisma).optimizeCourierRoute(TENANT, BRANCH, COURIER);

    const sequencias = updates
      .map((escrita) => escrita.data.routeSeq)
      .sort((a, b) => a - b);
    // Duas na rua ocupam 1 e 2; a fila comeca em 3. Numero repetido faria
    // duas paradas disputarem a mesma posicao da corrida.
    expect(sequencias).toEqual([3, 4]);
  });

  it('corrida inteira sem fila: ninguem e reescrito, e a ordem devolvida e a que ja existia', async () => {
    const { prisma, updates } = prismaCom([
      naRua('segunda', 2, -23.52, -47.42),
      naRua('primeira', 1, -23.51, -47.41),
    ]);

    const rota = await servico(prisma).optimizeCourierRoute(
      TENANT,
      BRANCH,
      COURIER,
    );

    expect(updates).toHaveLength(0);
    // A ordem sai por `routeSeq`, a MESMA regra de `buildCourierRunView`
    // (`courier-run.ts`): duas verdades sobre "qual e a proxima parada" seriam
    // o mesmo defeito por outro caminho.
    expect(rota.order).toEqual(['primeira', 'segunda']);
  });

  it('a corrida devolvida traz quem ja saiu E a fila — nunca so a fila', async () => {
    const { prisma } = prismaCom([
      naRua('ja-saiu', 1, -23.51, -47.41),
      naLoja('na-fila', -23.52, -47.42),
    ]);

    const rota = await servico(prisma).optimizeCourierRoute(
      TENANT,
      BRANCH,
      COURIER,
    );

    // Devolver so a fila faria a tela achar que a corrida encolheu no meio do
    // caminho — a parada na rua sumiria do mapa enquanto o motoboy vai nela.
    expect(rota.order).toEqual(['ja-saiu', 'na-fila']);
  });

  it('parada na rua SEM routeSeq vai para o fim da fila dela, nunca para o comeco', async () => {
    const { prisma, updates } = prismaCom([
      naRua('sem-sequencia', null as never, -23.53, -47.43),
      naRua('com-sequencia', 5, -23.51, -47.41),
      naLoja('na-fila', -23.52, -47.42),
    ]);

    const rota = await servico(prisma).optimizeCourierRoute(
      TENANT,
      BRANCH,
      COURIER,
    );

    // Mesma regra de `courier-run.ts`: sem sequencia vai para o FIM. Po-la
    // primeiro mandaria o motoboy para o lugar errado antes das paradas que
    // ja estavam planejadas.
    expect(rota.order).toEqual(['com-sequencia', 'sem-sequencia', 'na-fila']);
    expect(updates.map((e) => e.data.routeSeq)).toEqual([3]);
  });
});
