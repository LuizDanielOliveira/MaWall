import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

// These are source identities, not a request for one output chunk per module.
// Rolldown can merge or rename chunks without changing the lazy boundary.
export const LAZY_BOUNDARY_MODULES = Object.freeze({
  "DispatchPresenceConfirm-":
    "src/components/delivery/DispatchPresenceConfirm.tsx",
  "RouteSimulationPanel-": "src/components/delivery/RouteSimulationPanel.tsx",
  "pt-BR.deliveryOnDemand-": "src/i18n/locales/parts/pt-BR.deliveryOnDemand.ts",
  "RunReplanPanel-": "src/components/delivery/RunReplanPanel.tsx",
  "RunCard-": "src/components/delivery/RunCard.tsx",
  "pt-BR.deliveryRun-": "src/i18n/locales/parts/pt-BR.deliveryRun.ts",
  "run-collect-view-": "src/components/delivery/run-collect-view.ts",
  "RunInspector-": "src/components/delivery/RunInspector.tsx",
  "DeliveryIncidentPanel-": "src/components/delivery/DeliveryIncidentPanel.tsx",
  "delivery-incident-": "src/components/delivery/delivery-incident-view.ts",
  "pt-BR.deliveryIncident-": "src/i18n/locales/parts/pt-BR.deliveryIncident.ts",
  "DeliveryDestinationForm-":
    "src/components/delivery/DeliveryDestinationForm.tsx",
  "incident-api-": "src/components/delivery/incident-api.ts",
  "SinapseDispatchDialog-": "src/components/delivery/SinapseDispatchDialog.tsx",
  "pt-BR.sinapseDispatch-": "src/i18n/locales/parts/pt-BR.sinapseDispatch.ts",
  "SinapseOutcomeSection-": "src/components/settings/SinapseOutcomeSection.tsx",
  "pt-BR.sinapseOutcome-": "src/i18n/locales/parts/pt-BR.sinapseOutcome.ts",
  "StorefrontPanel-": "src/components/settings/StorefrontPanel.tsx",
  "pt-BR.storefrontV5-": "src/i18n/locales/parts/pt-BR.storefrontV5.ts",
  "en-US.storefrontV5-": "src/i18n/locales/parts/en-US.storefrontV5.ts",
  "StorefrontPreview-":
    "src/components/settings/storefront/preview/StorefrontPreview.tsx",
  "RunReceiptView-": "src/components/delivery/run-receipt/RunReceiptView.tsx",
  "RunHistoryList-": "src/components/delivery/run-receipt/RunHistoryList.tsx",
  "CashDeliveryRuns-":
    "src/components/delivery/run-receipt/CashDeliveryRuns.tsx",
  // O modal "Novo pedido" (08/11/2026) e o texto dele: Pedidos e a Tela de
  // Tudo so importam a porta (`novo-pedido-door.ts`); o modal chega no toque.
  "NovoPedidoModal-": "src/features/novo-pedido/NovoPedidoModal.tsx",
  "pt-BR.novoPedido-": "src/i18n/locales/parts/pt-BR.novoPedido.ts",
  "en-US.novoPedido-": "src/i18n/locales/parts/en-US.novoPedido.ts",
  // O passo de cliente e endereco da entrega (W3, 09/11/2026) e o mapa do
  // endereco: chegam so quando o canal Entrega abre dentro do modal.
  "ClienteEntrega-": "src/features/novo-pedido/entrega/ClienteEntrega.tsx",
  "AddressMiniMap-": "src/components/delivery/AddressMiniMap.tsx",
  // O passo da mesa (W4, 09/11/2026): a grade e a conta da mesa chegam so
  // quando o canal Mesa abre dentro do modal.
  "MesaPanel-": "src/features/novo-pedido/mesa/MesaPanel.tsx",
  // A montagem: a folha da Comanda viva (de 1280 px para cima, 13/11/2026) e o
  // Builder (abaixo de 1280, retrato e celular) chegam sob demanda, o da vez
  // pedido quando o modal abre.
  "Montagem-": "src/features/novo-pedido/ui/Montagem.tsx",
  "Builder-": "src/features/novo-pedido/ui/Builder.tsx",
  // Os Ajustes do pedido: chegam no toque em "Ajustes", em pedaco proprio.
  "Ajustes-": "src/features/novo-pedido/ui/Ajustes.tsx",
  // A comanda e a acao do pedido do link que espera aceite (Onda 2 de
  // Pedidos, 12/11/2026): chegam so quando um ticket e escolhido na fila.
  "StorefrontTicketSheet-": "src/components/orders/StorefrontTicketSheet.tsx",
  // O pronto pelo tempo (15/11/2026): o texto da folha, da recusa e do lote
  // da Tela de Tudo chega por import(), nunca no fecho estatico da rota.
  "pt-BR.tudoReady-": "src/i18n/locales/parts/pt-BR.tudoReady.ts",
  "en-US.tudoReady-": "src/i18n/locales/parts/en-US.tudoReady.ts",
  // Os paineis da barra da Tela de Tudo (27/11/2026): canais, esgotados e
  // prazo, com o texto deles, chegam no primeiro toque, por import().
  "TudoPanels-": "src/features/tudo/TudoPanels.tsx",
  // Configuracoes > Producao > Pronto do pedido (15/11/2026): as notas, as 4
  // partes do celular, a cena e o texto delas chegam por import(), nunca no
  // fecho estatico da rota (que mora a poucos bytes do teto).
  "BranchReadyExtras-":
    "src/components/settings/branch-tabs/BranchReadyExtras.tsx",
  "pt-BR.settingsReady-": "src/i18n/locales/parts/pt-BR.settingsReady.ts",
  "en-US.settingsReady-": "src/i18n/locales/parts/en-US.settingsReady.ts",
  // O Cardapio novo, a casa "Prato" (troca de 01/12/2026): a secao abre o
  // Cardapio de antes e a faixa "Experimentar"; a casa (`CardapioScreen`, que
  // monta `casa/CardapioCasa.tsx`) e o texto dela chegam por import(). Dentro
  // da casa, cada destino, pagina longa e bloco pesado do produto, a loja na
  // coluna, a busca do trilho e o Inicio da camada 1 do celular sao pedacos
  // proprios (plano de construcao 1.6), so na chegada a eles.
  "CardapioScreen-": "src/features/cardapio/CardapioScreen.tsx",
  "pt-BR.cardapio-": "src/i18n/locales/parts/pt-BR.cardapio.ts",
  "en-US.cardapio-": "src/i18n/locales/parts/en-US.cardapio.ts",
  "ObjetoLoja-": "src/features/cardapio/casa/coluna/ObjetoLoja.tsx",
  "PalcoInicio-": "src/features/cardapio/casa/areas/inicio/PalcoInicio.tsx",
  "PalcoProdutos-": "src/features/cardapio/casa/areas/produtos/PalcoProdutos.tsx",
  "PalcoSabores-": "src/features/cardapio/casa/areas/sabores/PalcoSabores.tsx",
  "PalcoComplementos-":
    "src/features/cardapio/casa/areas/complementos/PalcoComplementos.tsx",
  "PalcoCategorias-":
    "src/features/cardapio/casa/areas/categorias/PalcoCategorias.tsx",
  "PalcoProducao-": "src/features/cardapio/casa/areas/producao/PalcoProducao.tsx",
  "PalcoCanais-": "src/features/cardapio/casa/areas/canais/PalcoCanais.tsx",
  "PaginaDoProduto-":
    "src/features/cardapio/casa/areas/produto/PaginaDoProduto.tsx",
  "PaginaOrdemDosProdutos-":
    "src/features/cardapio/casa/areas/categorias/PaginaOrdemDosProdutos.tsx",
  "PaginaDaConexao-":
    "src/features/cardapio/casa/areas/canais/PaginaDaConexao.tsx",
  "PaginaTrazerCardapio-":
    "src/features/cardapio/casa/areas/trazer/PaginaTrazerCardapio.tsx",
  "BlocoComplementosDoProduto-":
    "src/features/cardapio/casa/areas/complementos/BlocoComplementosDoProduto.tsx",
  "BlocoCanaisDoProduto-":
    "src/features/cardapio/casa/areas/canais/BlocoCanaisDoProduto.tsx",
  "BlocoCustoENota-": "src/features/cardapio/casa/areas/custo/BlocoCustoENota.tsx",
  "BuscaDoCardapio-": "src/features/cardapio/casa/indice/BuscaDoCardapio.tsx",
  "InicioNaCamadaUm-":
    "src/features/cardapio/casa/areas/inicio/InicioNaCamadaUm.tsx",
});

const RECEIPT_FILE = "lazy-boundaries.json";
const SCRIPT_ASSET = /^assets\/[^/]+\.js$/;
const normalized = (path) => path.replaceAll("\\", "/");
const identityDigest = (identities) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        Object.keys(identities)
          .sort()
          .map((label) => [label, identities[label]]),
      ),
    )
    .digest("hex");

export function scriptAssetDigest(assets) {
  const digest = createHash("sha256");
  for (const name of Object.keys(assets)
    .filter((name) => SCRIPT_ASSET.test(name))
    .sort()) {
    const bytes = Buffer.from(assets[name]);
    digest.update(JSON.stringify([name, bytes.length]));
    digest.update(bytes);
  }
  return digest.digest("hex");
}

export function createLazyBoundaryReceipt(
  bundle,
  root,
  identities = LAZY_BOUNDARY_MODULES,
) {
  const paths = new Map(
    Object.entries(identities).map(([label, source]) => [
      normalized(resolve(root, source)),
      label,
    ]),
  );
  const owners = Object.fromEntries(
    Object.keys(identities).map((label) => [label, []]),
  );
  const assets = {};
  for (const [fileName, output] of Object.entries(bundle)) {
    if (!SCRIPT_ASSET.test(fileName)) continue;
    assets[fileName] = output.type === "chunk" ? output.code : output.source;
    if (output.type !== "chunk") continue;
    for (const moduleId of Object.keys(output.modules)) {
      const label = paths.get(normalized(moduleId));
      if (label) owners[label].push(fileName);
    }
  }
  for (const [label, files] of Object.entries(owners)) {
    if (files.length === 0)
      throw new Error(`Lazy boundary source missing from build: ${label}`);
    files.sort();
  }
  return {
    schema: 1,
    identityDigest: identityDigest(identities),
    scriptDigest: scriptAssetDigest(assets),
    owners,
  };
}

export function verifyLazyBoundaryReceipt(
  receipt,
  assets,
  identities = LAZY_BOUNDARY_MODULES,
) {
  if (
    receipt?.schema !== 1 ||
    receipt.identityDigest !== identityDigest(identities) ||
    receipt.scriptDigest !== scriptAssetDigest(assets)
  ) {
    throw new Error("Lazy boundary receipt missing or stale; rebuild apps/web");
  }
  const owners = new Map();
  for (const label of Object.keys(identities)) {
    const files = receipt.owners?.[label];
    if (
      !Array.isArray(files) ||
      files.length === 0 ||
      new Set(files).size !== files.length ||
      files.some(
        (name) =>
          typeof name !== "string" ||
          !SCRIPT_ASSET.test(name) ||
          !Object.hasOwn(assets, name),
      )
    ) {
      throw new Error(`Lazy boundary owner missing or invalid: ${label}`);
    }
    owners.set(
      label,
      files.map((name) => basename(name)),
    );
  }
  return owners;
}

export function lazyBoundaryLeaked(owners, label, reached) {
  const files = owners.get(label);
  if (!files)
    throw new Error(`Lazy boundary identity not registered: ${label}`);
  return files.some((name) => reached.has(name));
}

export function readLazyBoundaryOwners(dist, root) {
  const assets = Object.fromEntries(
    readdirSync(join(dist, "assets"))
      .filter((name) => name.endsWith(".js"))
      .map((name) => [
        `assets/${name}`,
        readFileSync(join(dist, "assets", name)),
      ]),
  );
  const receipt = JSON.parse(
    readFileSync(join(root, ".cache", RECEIPT_FILE), "utf8"),
  );
  return verifyLazyBoundaryReceipt(receipt, assets);
}

/** Local evidence only: never emit module metadata into dist or the PWA. */
export function lazyBoundaryOwnershipPlugin(root) {
  const webRoot = resolve(root);
  return {
    name: "lazy-boundary-ownership",
    apply: "build",
    writeBundle(_options, bundle) {
      const receipt = createLazyBoundaryReceipt(bundle, webRoot);
      const directory = join(webRoot, ".cache");
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, RECEIPT_FILE),
        `${JSON.stringify(receipt)}\n`,
      );
    },
  };
}
