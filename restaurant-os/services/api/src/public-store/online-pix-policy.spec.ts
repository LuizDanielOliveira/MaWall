import { PublicOrderOnlinePixMode } from '@prisma/client';
import { podeOferecerPix, resolveOnlinePixMode } from './online-pix-policy';

/**
 * O QUE ESTES CASOS PROTEGEM: nenhuma loja anuncia Pix que ela nao tem como
 * cobrar.
 *
 * A pergunta ficou cara no dia em que a coluna passou a nascer `OFFERED`. Antes
 * disso, "a filial ligou o Pix" e "a filial vinculou a conta" andavam juntos na
 * pratica, porque ligar era um gesto manual de quem acabara de vincular. Agora
 * o padrao liga sozinho, e a UNICA coisa entre uma filial sem provedor e um
 * cliente escolhendo Pix e esta funcao.
 */

const LIGADO = {
  releaseEnabled: true,
  branchMode: PublicOrderOnlinePixMode.OFFERED,
  accountReady: true,
};

describe('o Pix do link so aparece com conta de recebimento', () => {
  it('oferece quando as tres pecas existem', () => {
    expect(resolveOnlinePixMode(LIGADO)).toBe('offered');
  });

  it('EXIGE quando a filial escolheu exigir', () => {
    expect(
      resolveOnlinePixMode({
        ...LIGADO,
        branchMode: PublicOrderOnlinePixMode.REQUIRED,
      }),
    ).toBe('required');
  });

  it('sem conta vinculada NAO oferece, mesmo com a coluna ligada', () => {
    /*
     * O caso que a mudanca de default criou, e o motivo deste arquivo existir.
     * Sem esta linha, toda filial do sistema passaria a anunciar "pague por
     * Pix" — inclusive as que nunca autorizaram o Mercado Pago —, o cliente
     * fecharia a sacola inteira e descobriria no fim que nao ha QR.
     */
    expect(resolveOnlinePixMode({ ...LIGADO, accountReady: false })).toBe(
      'disabled',
    );
  });

  it('"nao sabemos" fecha o Pix, e nao o abre', () => {
    // `null` e o processo sem registry, ou a consulta que nao aconteceu.
    // Tratar ausencia de resposta como "tem conta" seria a falha ABERTA
    // exatamente onde ela custa uma venda perdida no ultimo toque.
    expect(resolveOnlinePixMode({ ...LIGADO, accountReady: null })).toBe(
      'disabled',
    );
  });

  it('a capability fechada vence a coluna e a conta', () => {
    expect(resolveOnlinePixMode({ ...LIGADO, releaseEnabled: false })).toBe(
      'disabled',
    );
  });

  it('filial que DESLIGOU o Pix continua desligada, com conta e tudo', () => {
    expect(
      resolveOnlinePixMode({
        ...LIGADO,
        branchMode: PublicOrderOnlinePixMode.DISABLED,
      }),
    ).toBe('disabled');
  });

  it('filial sem linha de settings nao oferece', () => {
    // `null` aqui e "nao ha configuracao", e nao "ha e esta no default": o
    // payload nao pode inventar politica para uma filial que nunca gravou uma.
    expect(resolveOnlinePixMode({ ...LIGADO, branchMode: null })).toBe(
      'disabled',
    );
  });
});

describe('a pergunta barata evita a consulta cara', () => {
  it('nao vale consultar a conta quando a filial nem oferece', () => {
    // A rota do cardapio e recarregada por todo visitante anonimo. Uma consulta
    // por pageview para descobrir que a filial desligou o Pix seria trabalho
    // puro no caminho mais quente da loja.
    expect(podeOferecerPix(true, PublicOrderOnlinePixMode.DISABLED)).toBe(
      false,
    );
    expect(podeOferecerPix(true, null)).toBe(false);
    expect(podeOferecerPix(false, PublicOrderOnlinePixMode.OFFERED)).toBe(
      false,
    );
  });

  it('vale consultar quando a capability e a coluna concordam', () => {
    expect(podeOferecerPix(true, PublicOrderOnlinePixMode.OFFERED)).toBe(true);
    expect(podeOferecerPix(true, PublicOrderOnlinePixMode.REQUIRED)).toBe(true);
  });
});
