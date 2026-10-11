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
 * Auditoria de testes (item 12, fase 2, continuacao): as duas viraram teste
 * de tela. `o-cartao-e-a-ficha.behavior` monta a Central e confere a ficha com
 * foto (iniciais no DOM, `referrerpolicy="no-referrer"`, iniciais de pe
 * depois do erro da imagem); `courier-photo-preview.behavior` monta o
 * cadastro (previa so para https, sem contar de onde, icone quando quebra e
 * nova tentativa quando o link muda). Fica aqui a folha: o jsdom nao aplica
 * `object-fit`.
 */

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
