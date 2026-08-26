import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { PrismaService } from './database/prisma.service';

/**
 * O TESTE QUE FALTAVA, e o dia em que a falta apareceu.
 *
 * Em 26/08/2026 cinco servicos de producao cairam de uma vez — api e os quatro
 * workers — com `node dist/main` saindo com codigo 1 e NENHUMA linha de erro.
 * A causa: `PaymentsModule` ganhou providers que injetam
 * INTEGRATION_HTTP_TRANSPORT, e o modulo nao tinha como resolver esse token. O
 * Nest falha ao montar o grafo, ANTES de existir logger.
 *
 * O repositorio tinha 5.334 testes verdes e nenhum pegou. Nao por descuido: TODO
 * spec deste projeto constroi os servicos a mao (`new PaymentChargesService(...)`)
 * porque isso e rapido e isola bem. So que construir a mao pula exatamente a
 * pergunta que quebrou producao — "o container consegue montar isto?".
 *
 * Ate os specs que leem o AppModule liam METADADO: `route-authentication-contract`
 * percorre o grafo de `imports` para listar rotas, e passa com o grafo quebrado
 * porque nunca instancia nada.
 *
 * Este aqui INSTANCIA. E a unica pergunta que ele faz e a que custou os cinco
 * servicos: todo provider consegue receber o que pede?
 *
 * O Prisma e substituido de proposito. Ele exige um banco descartavel no
 * construtor (`assertIsolatedTestDatabase`), e exigir Postgres aqui faria este
 * teste ser PULADO em silencio na maquina de quem mais precisa dele — que e
 * exatamente como o defeito chegou em producao.
 */
describe('o grafo de injecao monta', () => {
  it('o container resolve todo provider do AppModule', async () => {
    const prismaFalso = {
      $connect: async () => undefined,
      $disconnect: async () => undefined,
      onModuleInit: async () => undefined,
      onModuleDestroy: async () => undefined,
      $on: () => undefined,
      $transaction: async () => undefined,
      $queryRaw: async () => [],
      $executeRaw: async () => 0,
    };

    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaFalso)
      .compile();

    /*
     * `compile()` ja teria lancado se algum token nao resolvesse — e e esse o
     * teste. A asserção existe para o caso nao ter passado por acidente.
     */
    expect(modulo).toBeDefined();
    await modulo.close();
  }, 120_000);
});
