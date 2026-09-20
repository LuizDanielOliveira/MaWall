import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A FOTO NAO APAGA A PESSOA — E NAO CONTA AO HOST ONDE ELA FOI PEDIDA.
 *
 * Pedido do dono, 18/09/2026: "pode ser personalizavel tambem via imagem link
 * no cadastro do motoboy, ficaria legal".
 *
 * Duas coisas podem dar errado num retrato que vem de um endereco que a gente
 * nao controla, e as duas sao silenciosas:
 *
 * 1. O LINK QUEBRA e some a pessoa. O host caiu, a imagem foi apagada, o dono
 *    colou o endereco de uma PAGINA em vez de o de uma imagem. Se o JSX
 *    trocasse as iniciais PELA foto, o que sobraria na faixa seria um buraco
 *    cinza onde havia um entregador. As iniciais ficam sempre no DOM e a foto
 *    se sobrepoe: link morto devolve a ficha de sempre.
 *
 * 2. O HOST DESCOBRE DE ONDE A FOTO FOI PEDIDA. Sem `referrerPolicy`, todo
 *    carregamento manda para o dono do endereco a URL do painel — quem e o
 *    restaurante, em que tela, as vezes com identificador. E vazamento de
 *    graca, num pedido que so queria uma imagem.
 *
 * Nenhuma das duas aparece em teste de tela: a foto carrega na maquina de
 * quem desenvolve e o cabecalho nao tem cor. Por isso e contrato de fonte.
 */

const tela = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);
const cadastro = await readFile(
  new URL("../components/delivery/CourierOperationsModal.tsx", import.meta.url),
  "utf8",
);

/** As tags `<img ...>` de um arquivo, cada uma como um bloco de texto. */
function imagens(fonte) {
  return [...fonte.matchAll(/<img\b[\s\S]*?\/>/g)].map((m) => m[0]);
}

test("as duas telas realmente desenham a foto", () => {
  /*
   * DUAS FOTOS NA TELA DE ROTAS desde 20/09/2026, e isso e o conserto e nao
   * uma duplicata: a ficha da base do dock sempre teve o rosto, e a LINHA DA
   * ESCOLHA de entregador passou a ter tambem. Ela era o lugar onde o
   * operador decide para quem o pedido vai, e mostrava duas letras num
   * circulo enquanto a fileira logo abaixo mostrava a pessoa.
   *
   * A contagem continua existindo pelo motivo de sempre — sem ela o contrato
   * passaria verde num arquivo onde a foto nem existe.
   */
  assert.equal(imagens(tela).length, 2, "a doca perdeu uma das duas fotos");
  assert.equal(imagens(cadastro).length, 1, "a previa do cadastro sumiu");
});

test("toda foto de link pede para NAO contar de onde veio", () => {
  for (const [nome, fonte] of [
    ["a ficha da doca", tela],
    ["a previa do cadastro", cadastro],
  ]) {
    for (const tag of imagens(fonte)) {
      assert.match(
        tag,
        /referrerPolicy="no-referrer"/,
        `${nome} carrega a foto sem \`referrerPolicy\`: o host do link passa a ` +
          "saber a URL do painel do dono a cada carregamento",
      );
    }
  }
});

test("a ficha mantem as iniciais no DOM, por baixo da foto", () => {
  /*
   * O teste e posicional de proposito: as iniciais tem de vir ANTES da foto
   * e FORA da condicional dela. Um `courier.photoUrl ? <img/> : <b/>` passaria
   * em qualquer teste de "tem iniciais" e ainda assim deixaria o buraco
   * cinza quando o link morresse.
   */
  /*
   * O avatar da FICHA, e nao o primeiro da folha: o botao "Cadastrar" usa a
   * mesma classe com um icone dentro, e ancorar no primeiro faria este caso
   * medir o elemento errado — que foi exatamente o que aconteceu ao escrever
   * este contrato.
   */
  /*
   * OS DOIS ROSTOS DA DOCA, e cada um com a sua marca: a ficha da base
   * (`rd-courier-av`) e a linha da escolha (`rd-chooser-face`). O botao
   * "Cadastrar" usa a classe da ficha com um icone dentro, entao o recorte
   * filtra por quem desenha iniciais — ancorar no primeiro faria este caso
   * medir o elemento errado, que foi o que aconteceu ao escrever o contrato.
   */
  const avatares = [];
  for (const marca of [
    '<span className="rd-courier-av">',
    '<span className="rd-chooser-face">',
  ]) {
    for (let de = tela.indexOf(marca); de !== -1; de = tela.indexOf(marca, de + 1)) {
      avatares.push(tela.slice(de, tela.indexOf("</span>", de)));
    }
  }
  const comIniciais = avatares.filter((bloco) => bloco.includes("initialsOf("));
  assert.equal(
    comIniciais.length,
    2,
    "os dois rostos da doca (ficha e linha da escolha) precisam das iniciais",
  );
  for (const av of comIniciais) {
    const iniciais = av.indexOf("initialsOf(courier.name)");
    const foto = av.indexOf("<img");
    assert.ok(iniciais !== -1, "o rosto perdeu as iniciais");
    assert.ok(foto !== -1, "o rosto perdeu a foto");
    assert.ok(
      iniciais < foto,
      "as iniciais tem de vir antes da foto: e elas que aparecem quando o link morre",
    );
    assert.doesNotMatch(
      av,
      /photoUrl\s*\?[\s\S]*initialsOf/,
      "trocar iniciais POR foto deixa um buraco cinza quando o link quebra",
    );
  }
});

test("a foto cobre o circulo sem deformar o rosto", () => {
  // `object-fit: cover` nos dois lugares. Sem ele, um retrato em pe entra
  // achatado — e o rosto e a unica coisa que essa foto precisa mostrar.
  return readFile(
    new URL("../components/delivery/delivery-v2.css", import.meta.url),
    "utf8",
  ).then((css) => {
    for (const alvo of [".rd-courier-photo", ".rd-photo-preview img"]) {
      const de = css.indexOf(alvo);
      assert.notEqual(de, -1, `${alvo} nao existe na folha`);
      const corpo = css.slice(de, css.indexOf("\n}", de));
      assert.match(
        corpo,
        /object-fit:\s*cover/,
        `${alvo} sem \`object-fit: cover\`: retrato em pe entra achatado`,
      );
    }
  });
});
