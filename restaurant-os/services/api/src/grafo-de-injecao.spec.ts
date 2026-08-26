import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { PrismaService } from './database/prisma.service';
import { CARD_ONLINE_PROVIDER_REGISTRY } from './payments/card-online-provider.port';
import { MercadoPagoCardRegistry } from './payments/mercadopago-card.registry';
import { MercadoPagoProviderRegistry } from './payments/mercadopago-provider.registry';
import { PIX_ONLINE_PROVIDER_REGISTRY } from './payments/pix-online-provider.port';
import { POINT_TERMINAL_REGISTRY } from './payments/point-terminal.port';
import { MercadoPagoPointRegistry } from './payments/mercadopago-point.registry';
import { PublicStoreController } from './public-store/public-store.controller';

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

    /*
     * AS DEPENDENCIAS `@Optional()` QUE PRECISAM ESTAR LA DE VERDADE.
     *
     * `compile()` acima prova que o grafo monta. Ele NAO prova que uma
     * dependencia opcional foi de fato injetada — e essa e uma segunda classe
     * de defeito, silenciosa de um jeito diferente: nada quebra, o processo
     * sobe, e a funcionalidade simplesmente nao existe.
     *
     * Os registries de pagamento sao `@Optional()` por um motivo pratico e
     * legitimo: dezenas de specs constroem estes servicos a mao, e torna-los
     * obrigatorios quebraria a suite inteira por uma dependencia que a maioria
     * dos casos nao exerce. O preco e este: se alguem remover o provider do
     * modulo, ou trocar o simbolo, ou reordenar os parametros do construtor do
     * controller (que os specs constroem POR POSICAO), o resultado em producao
     * e uma loja que nunca oferece cartao e um PDV que nunca emite QR — sem
     * erro, sem log, sem nada vermelho. O lojista descobre por um cliente.
     *
     * Estas asserções sao a unica coisa entre esse cenario e o ar.
     */
    const registryDeCartao = modulo.get(CARD_ONLINE_PROVIDER_REGISTRY, {
      strict: false,
    });
    expect(registryDeCartao).toBeInstanceOf(MercadoPagoCardRegistry);

    const registryDePix = modulo.get(PIX_ONLINE_PROVIDER_REGISTRY, {
      strict: false,
    });
    expect(registryDePix).toBeInstanceOf(MercadoPagoProviderRegistry);

    const registryDaMaquininha = modulo.get(POINT_TERMINAL_REGISTRY, {
      strict: false,
    });
    expect(registryDaMaquininha).toBeInstanceOf(MercadoPagoPointRegistry);

    /*
     * E O CONTROLLER DA LOJA PUBLICA RECEBEU O DELE.
     *
     * Resolver o token no container nao basta: o `@Optional()` mora no
     * CONSTRUTOR do controller, e um parametro na posicao errada continua
     * resolvendo `undefined` com o provider presente e o modulo importado. E
     * exatamente esse o defeito que ja aconteceu neste arquivo — 21 testes
     * quebraram de uma vez com um `this.config` indefinido por dependencia nova
     * inserida no meio da lista.
     */
    const controller = modulo.get(PublicStoreController, { strict: false });
    expect(
      (controller as unknown as { cardProviders?: unknown }).cardProviders,
    ).toBeInstanceOf(MercadoPagoCardRegistry);
    await modulo.close();
  }, 120_000);
});
