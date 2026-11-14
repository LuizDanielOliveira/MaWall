import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/*
 * O QUE SAIU DAQUI (auditoria de testes, item 12, fase 2, continuacao,
 * 11/10/2026): o manifesto (`floor` exige mapa E mesas, `delivery` abre com
 * `delivery.view` sem pedir relatorio, cada comando com a sua permissao) e os
 * perfis por cargo agora sao EXECUTADOS em `operational-rbac.behavior.test.mjs`
 * — `sectionAccessDecision`, `sectionAllowsAction` e `getOperationalProfile`
 * reais. O que fica abaixo e a FIACAO das telas (o painel repassando a decisao
 * ao mapa e ao balcao, e os botoes da Central atras de cada permissao), que so
 * se prova montando o `OperationalDashboard` e a Central de Entregas inteiros.
 */
const [
  dashboardSource,
  deliverySource,
  courierSource,
  orderIntakeSource,
  intakeAbilitiesSource,
  intakeHeadSource,
] = await Promise.all([
    readFile(
      new URL("../pages/OperationalDashboard.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../components/delivery/CourierOperationsModal.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    /*
     * O "Novo pedido" (08/11/2026): as abas do canal nascem das capacidades
     * (`abilities.ts`, pelos manifestos) e o controle so as oferece se houver.
     */
    readFile(
      new URL("../features/novo-pedido/hooks/use-novo-pedido.ts", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../features/novo-pedido/model/abilities.ts", import.meta.url),
      "utf8",
    ),
    // A Sacola e as linhas dela (`SacolaLinha.tsx`, separadas em 68c3d23b1):
    // um texto so, para a varredura nao encolher quando um pedaco muda de arquivo.
    Promise.all(
      ["Sacola.tsx", "SacolaLinha.tsx"].map((name) =>
        readFile(new URL(`../features/novo-pedido/ui/${name}`, import.meta.url), "utf8"),
      ),
    ).then((parts) => parts.join("\n")),
  ]);

test("the floor map edit affordance is wired to the manifest decision", () => {
  assert.match(
    dashboardSource,
    /canEditMap=\{\s*tablesRemoteState === "ready" \|\|\s*tablesRemoteState === "ready-empty"\s*\? sectionAllowsAction\(\s*"floor",\s*"floor-map-edit",\s*sectionAccessContext,\s*\)\s*: false\s*\}/,
  );
});

test("delivery commands are rendered only behind their granular permissions", () => {
  for (const permission of [
    "delivery.assign",
    "delivery.dispatch",
    "delivery.deliver",
    "delivery.return",
    "delivery.courier.manage",
  ]) {
    assert.match(deliverySource, new RegExp(permission.replaceAll(".", "\\.")));
  }
  assert.match(deliverySource, /canAssign &&/);
  assert.match(deliverySource, /canDispatch && d\.status === "ASSIGNED"/);
  /*
   * A BAIXA E O RETORNO DEIXARAM DE SER GUARDAS DE UMA LINHA (19/09/2026).
   *
   * Eram `canDeliver && d.status === "DISPATCHED"` e o irmao do retorno,
   * escritos inteiros no `&&` do JSX. Com o toque do motoboy marcando a
   * entrega, os dois ganharam a pergunta do DINHEIRO e viraram expressoes de
   * varias linhas — a da baixa com nome proprio, `podeBaixar`.
   *
   * O que este contrato protege nao mudou: a acao so existe atras da
   * permissao. E ele passou a proteger MAIS do que protegia, porque agora
   * afirma a ORDEM da conjuncao (permissao primeiro) e o guarda de dinheiro
   * que antes nem existia — e afirma, separado, que o botao renderizado e
   * mesmo o que esta atras dela.
   *
   * 4.8 (Entregas V3): a tentativa encerrada entra no guarda, depois da
   * permissao e dos estados — a parada voltando nao se baixa.
   */
  assert.match(
    deliverySource,
    /const podeBaixar =\s*canDeliver &&\s*\(d\.status === "DISPATCHED" \|\| d\.status === "DELIVERED"\) &&\s*!d\.attemptEndedAt &&\s*!d\.settledAt;/,
  );
  assert.match(deliverySource, /\{podeBaixar && \(/);
  assert.match(
    deliverySource,
    /canConfirmReturn &&\s*d\.status === "DELIVERED" &&\s*d\.settledAt &&\s*!d\.returnedAt/,
  );
  assert.match(courierSource, /tab === ["']team["']\s*&&\s*canManage/);
  // Entrega so com `delivery.create` E a capacidade DELIVERY_ENABLED; mesa
  // so com lancar e enviar no salao; cobrar so com `bill.payment.register`.
  assert.match(
    intakeAbilitiesSource,
    /delivery:\s*action\("orders", "order-create-delivery"\) &&\s*sectionAccessDecision\("delivery", \{ \.\.\.context, permissions: \["delivery\.view"\] \}\)\.allowed/,
  );
  // O que `POST /bills/:id/payments` cobra, e so isso (como o Vender).
  assert.match(intakeAbilitiesSource, /receive: can\("bill\.payment\.register"\)/);
  assert.match(orderIntakeSource, /\.\.\.\(abilities\.delivery \? \(\["entrega"\] as const\) : \[\]\)/);
  assert.match(orderIntakeSource, /\.\.\.\(abilities\.table \? \(\["mesa"\] as const\) : \[\]\)/);
  assert.match(intakeHeadSource, /channel === "balcao" && !np\.canReceive && !draft\.created/);
  // A entrega mora dentro do "Novo pedido" (W3): Pedidos passa o contexto de
  // acesso inteiro e o modal decide pelo manifesto (acima), sem prop solta.
  assert.doesNotMatch(dashboardSource, /canCreateDelivery=/);
});
