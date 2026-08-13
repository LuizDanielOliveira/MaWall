import { DeliveryQuoteService } from './delivery-quote.service';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * SESSAO DE CARRINHO — AF9(b).
 *
 * O ATAQUE QUE ELA ENCARECE, medido no plano (§2.2-d): `POST /quote` nao grava
 * nada, entao escapa de TODOS os tetos de pedido, e cada chamada aceita gasta
 * um geocode E uma rota PAGOS da Mapbox. Com IP rotacionado o teto por IP some,
 * e a filial queima os 240/h em minutos. Duas perdas ao mesmo tempo: a fatura
 * queima, e quando a cota fecha a loja vira so-retirada pelo resto da hora sem
 * ninguem ter decidido isso.
 *
 * A sessao nao e identidade nem prova de humanidade — quem quiser continua
 * conseguindo uma. O que ela da e um identificador ESTAVEL que sobrevive a
 * troca de IP. Sem ela, a unica chave era o IP, que e gratis de trocar.
 */

const LOJA: Pick<ResolvedStore, 'tenantId' | 'branchId'> = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
};

const VIZINHA: Pick<ResolvedStore, 'tenantId' | 'branchId'> = {
  tenantId: 'tenant-1',
  branchId: 'branch-2',
};

function servico(segredo = 'segredo-de-teste', anterior?: string) {
  // A ordem e (prisma, routing, config, coupons): so o terceiro importa aqui,
  // porque a assinatura nao toca banco, roteador nem cupom — e e isso que a
  // torna barata o bastante para rodar antes do geocoder, que e quem custa
  // dinheiro.
  //
  // O quarto vai VAZIO e nao ausente. `ts-jest` roda em `isolatedModules` e nao
  // checa tipo: um argumento faltando nao vira erro de compilacao, vira
  // `undefined` e explode em runtime no primeiro caminho que o tocar. Passar o
  // objeto vazio deixa a omissao visivel aqui em vez de virar investigacao.
  return new DeliveryQuoteService(
    {} as never,
    {} as never,
    {
      get: jest.fn((key: string) => {
        if (key === 'PUBLIC_STORE_TOKEN_SECRET') return segredo;
        if (key === 'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS') return anterior;
        return undefined;
      }),
    } as never,
    {} as never,
  );
}

describe('sessao de carrinho do storefront', () => {
  it('a sessao emitida por uma loja vale nela', () => {
    const service = servico();
    const sessao = service.issueCartSession(LOJA);

    expect(service.verifyCartSession(sessao, LOJA)).toBe(true);
  });

  it('sessao da loja VIZINHA nao vale aqui', () => {
    const service = servico();
    const daVizinha = service.issueCartSession(VIZINHA);

    // A assinatura confere — o segredo e da plataforma. O destinatario e que
    // nao. Sem esta checagem, uma sessao tirada na loja da esquina pagaria o
    // geocoder desta, que e exatamente o custo que a sessao existe para amarrar.
    expect(service.verifyCartSession(daVizinha, LOJA)).toBe(false);
  });

  it('sessao vencida nao vale', () => {
    const service = servico();
    const sessao = service.issueCartSession(LOJA);

    const seteHorasDepois = Date.now() + 7 * 3_600_000;
    jest.spyOn(Date, 'now').mockReturnValue(seteHorasDepois);
    expect(service.verifyCartSession(sessao, LOJA)).toBe(false);
    jest.restoreAllMocks();
  });

  it('sessao forjada nao vale, mesmo com o corpo certo', () => {
    const service = servico();
    const sessao = service.issueCartSession(LOJA);
    const corpo = sessao.slice(0, sessao.lastIndexOf('.'));

    // Quem le o corpo (base64url, nao criptografado) consegue reescreve-lo. O
    // que ele nao consegue e assinar: e a assinatura que sustenta a promessa.
    expect(
      service.verifyCartSession(`${corpo}.assinatura-inventada`, LOJA),
    ).toBe(false);
  });

  it('sessao assinada com OUTRO segredo nao vale', () => {
    const outroServidor = servico('segredo-de-outra-plataforma');
    const daqui = servico();

    expect(
      daqui.verifyCartSession(outroServidor.issueCartSession(LOJA), LOJA),
    ).toBe(false);
  });

  it('rotacao emite somente com current e verifica current+previous', () => {
    const antiga = servico('chave-antiga');
    const sessaoAntiga = antiga.issueCartSession(LOJA);
    const rotacionada = servico('chave-nova', 'chave-antiga');
    const sessaoNova = rotacionada.issueCartSession(LOJA);

    expect(rotacionada.verifyCartSession(sessaoAntiga, LOJA)).toBe(true);
    expect(rotacionada.verifyCartSession(sessaoNova, LOJA)).toBe(true);
    expect(antiga.verifyCartSession(sessaoNova, LOJA)).toBe(false);
  });

  it('lixo nao derruba a verificacao — ela devolve false, nunca lanca', () => {
    const service = servico();

    // Recusa em silencio e o contrato: quem chama trata todo `false` como
    // "recarregue a loja". Lancar daqui transformaria entrada malformada em
    // 500, e 500 numa rota anonima e um sinal gratuito para quem sonda.
    for (const lixo of [
      undefined,
      null,
      42,
      {},
      '',
      '.',
      'sem-ponto',
      'a'.repeat(5000),
    ]) {
      expect(service.verifyCartSession(lixo, LOJA)).toBe(false);
    }
  });

  it('duas sessoes da mesma loja sao diferentes, e as duas valem', () => {
    const service = servico();
    // Relogio deslocado a partir de AGORA, e nao valores absolutos pequenos:
    // fixar em 1970 e depois restaurar faria a sessao nascer ja vencida, e o
    // teste reprovaria o codigo por um defeito do proprio teste.
    const agora = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(agora);
    const primeira = service.issueCartSession(LOJA);
    jest.spyOn(Date, 'now').mockReturnValue(agora + 1_000);
    const segunda = service.issueCartSession(LOJA);
    jest.restoreAllMocks();

    // Nao ha registro de sessao em lugar nenhum: ela e um portador assinado, e
    // nao uma linha no banco. Emitir uma nova a cada carga da loja e o
    // comportamento esperado, e nenhuma invalida a outra — o cliente que abriu
    // duas abas continua conseguindo cotar nas duas.
    expect(primeira).not.toBe(segunda);
    expect(service.verifyCartSession(primeira, LOJA)).toBe(true);
    expect(service.verifyCartSession(segunda, LOJA)).toBe(true);
  });
});
