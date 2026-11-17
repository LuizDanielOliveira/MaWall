import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent, mount } from "./test-support/component-harness.mjs";

/*
 * PN-1 (revisao independente de 16/11): a janela de 24 h da Tela de Tudo conta
 * pela diferenca servidor - aparelho. Na troca de janela, o keepPreviousData
 * mostra os dados provisorios com `dataUpdatedAt` 0, e essas amostras nao
 * valem. Sem o ready-clock no cache, NENHUMA amostra valia e a diferenca caia
 * para 0; a chave voltava para a janela antiga, a medida voltava, e a tela
 * alternava entre a hora do aparelho e a do servidor ate a busca nova chegar.
 * A regra: sem nenhuma medida valida, fica a ultima diferenca medida.
 */

const BASE = Date.UTC(2026, 10, 16, 22, 0, 0);
const SEIS_MIN = 6 * 60_000;
const { useServerOffset } = loadComponent("features/tudo/use-tudo-data.ts");

function Sonda({ samples, out }) {
  out.push(useServerOffset(samples));
  return null;
}

/**
 * As 4 paginas de pedidos; o ready-clock ainda sem resposta (null). O servidor
 * esta 6 min atras do aparelho; a pagina provisoria (receivedAt 0) carrega a
 * hora da resposta antiga.
 */
function paginas(receivedAt) {
  const serverNow = new Date((receivedAt > 0 ? receivedAt : BASE) - SEIS_MIN).toISOString();
  return [null, ...[0, 1, 2, 3].map(() => ({ serverNow, receivedAt }))];
}

test("PN-1: dados provisorios (dataUpdatedAt 0) nao derrubam a diferenca medida para 0", async () => {
  const out = [];
  // Aparelho 6 min adiantado: a primeira pagina mede -6 min.
  const view = await mount(Sonda, { samples: paginas(BASE), out });
  assert.ok(out.at(-1) === -SEIS_MIN, `medida inicial: ${out.at(-1)}`);
  // A janela troca: as 4 paginas viram provisorias, sem amostra valida.
  await view.render({ samples: paginas(0), out });
  assert.ok(out.at(-1) === -SEIS_MIN, `sem amostra a diferenca caiu para ${out.at(-1)}`);
  // A resposta nova chega e mede de novo a mesma diferenca: nada muda.
  await view.render({ samples: paginas(BASE + 30_000), out });
  assert.ok(out.at(-1) === -SEIS_MIN, `medida nova: ${out.at(-1)}`);
  // Nenhum valor intermediario de 0 em nenhum render (sem vai-e-vem).
  assert.ok(!out.includes(0), `a tela passou pela hora do aparelho: ${out.join(", ")}`);
  await view.unmount();
});

test("PN-1: sem medida nenhuma desde a abertura, 0 (a hora do aparelho, como antes)", async () => {
  const out = [];
  const view = await mount(Sonda, { samples: paginas(0), out });
  assert.ok(out.at(-1) === 0, `sem medida: ${out.at(-1)}`);
  await view.render({ samples: paginas(BASE), out });
  assert.ok(out.at(-1) === -SEIS_MIN, `primeira medida: ${out.at(-1)}`);
  await view.unmount();
});

test("PN-1: uma medida nova de verdade (acima de 2 s) ainda troca a diferenca", async () => {
  const out = [];
  const view = await mount(Sonda, { samples: paginas(BASE), out });
  const outra = [{ serverNow: new Date(BASE + 60_000).toISOString(), receivedAt: BASE + 60_000 }];
  await view.render({ samples: outra, out });
  assert.ok(out.at(-1) === 0, `a medida nova (0) nao entrou: ${out.at(-1)}`);
  await view.unmount();
});
