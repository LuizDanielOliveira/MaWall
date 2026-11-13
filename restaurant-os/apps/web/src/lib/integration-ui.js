/**
 * Monta o corpo de criacao de conexao.
 *
 * O `mode` NAO e escolha da tela. Cada adapter declara o modo em que pode
 * operar (`AdapterRegistryService.list()` publica isso por provider) e o
 * servidor recusa qualquer outro com `INTEGRATION_MODE_NOT_ALLOWED`. Enquanto
 * esta funcao fixava `SHADOW_READ_ONLY`, todo provider que exigisse outro modo
 * ficava impossivel de conectar pela interface: o iFood declara `READ_ONLY`, e
 * o wizard falhava na ultima etapa sem que nada na tela explicasse por que.
 *
 * Por isso o modo vem do catalogo, e a ausencia do provider no catalogo e um
 * erro em vez de um palpite: um padrao silencioso aqui reintroduz exatamente a
 * falha que ele deveria impedir, so que mais tarde e mais dificil de ligar a
 * causa.
 */
export function buildIntegrationConnectionPayload(draft, scopedSecretRef, providers = []) {
  const catalogued = providers.find((entry) => entry.provider === draft.provider);
  if (!catalogued) {
    throw new Error(`INTEGRATION_PROVIDER_NOT_CATALOGUED: ${draft.provider}`);
  }

  const config = {};
  if (draft.provider === "csv-br-pos") config.sourceRef = draft.sourceRef.trim();
  if (draft.provider === "ifood") {
    // `merchantId` diz de qual loja o polling le; `clientId` acompanha o
    // segredo porque o adapter aceita o par (config.clientId + secretRef bruto)
    // alem do JSON completo. Fica no config, nunca o clientSecret.
    config.merchantId = draft.merchantId.trim();
    config.clientId = draft.clientId.trim();
    // O modulo financeiro do iFood nao expoe a comissao real (404 no sandbox),
    // entao ela e uma ESTIMATIVA configurada aqui e congelada por pedido na
    // materializacao. Vazio fica AUSENTE do config de proposito: mandar 0 em
    // silencio faria o relatorio afirmar "sem taxa" onde ninguem respondeu.
    const commissionBps = parseCommissionPercent(draft.commissionPercent ?? "");
    if (commissionBps !== null) {
      if (!isCommissionBpsValid(commissionBps)) {
        throw new Error(`INTEGRATION_COMMISSION_OUT_OF_RANGE: ${draft.commissionPercent}`);
      }
      config.commissionBps = commissionBps;
    }
  }
  if (draft.provider === "ninetynine-food") {
    // A 99Food identifica a loja pelo AppShopID (o ID da loja no NOSSO
    // sistema, cadastrado no portal dela). Ele vai em `merchantId` porque e
    // por essa chave que o servidor acha a conexao dona de cada evento. O
    // campo `clientId` do rascunho carrega o APP ID. O segredo do app nunca
    // entra no config: vira referencia lacrada.
    config.merchantId = draft.merchantId.trim();
    config.appId = draft.clientId.trim();
  }
  if (draft.provider === "nuvem-fiscal") {
    config.environment = "sandbox";
    config.clientId = draft.clientId.trim();
    config.documentIds = draft.documentIds
      .split(/\r?\n|,/)
      .map((value) => value.trim())
      .filter(Boolean);
  }
  return {
    provider: draft.provider,
    displayName: draft.displayName.trim(),
    mode: catalogued.mode,
    ...(draft.externalAccountRef.trim() ? { externalAccountRef: draft.externalAccountRef.trim() } : {}),
    ...(scopedSecretRef ? { secretRef: scopedSecretRef } : {}),
    ...(Object.keys(config).length > 0 ? { config } : {}),
  };
}

/**
 * Percentual digitado -> basis points inteiros ("12,5" => 1250).
 *
 * A comissao vive em BASIS POINTS inteiros porque dinheiro aqui e sempre
 * centavo inteiro: um float de porcentagem entraria na conta da margem e
 * espalharia arredondamento por pedido. `Math.round` e deliberado — truncar
 * roubaria o meio ponto de quem digita "12,5".
 *
 * Tres retornos, tres significados distintos:
 * - `null`  = campo vazio, "nao configurada". NUNCA vira zero: 0% e uma
 *   afirmacao ("este canal nao cobra"), ausencia e falta de resposta, e
 *   confundir os dois esconderia a taxa do relatorio — exatamente a queixa
 *   que este campo existe para resolver.
 * - `NaN`   = texto que nao e um percentual; a tela bloqueia o envio.
 * - inteiro = bps prontos para `config.commissionBps`.
 */
export function parseCommissionPercent(input) {
  const text = String(input ?? "").trim().replace(/%\s*$/, "").trim();
  if (text === "") return null;
  // Aceita virgula E ponto: o publico da tela digita "12,5", mas quem cola de
  // uma planilha em ingles traz "12.5" — recusar um dos dois e atrito gratuito.
  if (!/^\d+(?:[.,]\d+)?$/.test(text)) return Number.NaN;
  return Math.round(Number(text.replace(",", ".")) * 100);
}

/**
 * `null`/`undefined` sao validos porque "sem comissao configurada" e um estado
 * legitimo da conexao (a tela avisa em vez de inventar 0%). O teto de 5000 bps
 * (50%) segura erro de digitacao: uma "comissao" acima disso quase sempre e o
 * percentual digitado ja em bps.
 */
export function isCommissionBpsValid(bps) {
  if (bps === null || bps === undefined) return true;
  return Number.isInteger(bps) && bps >= 0 && bps <= 5000;
}

/** Bps -> texto do campo ("" quando nao configurada; 1250 => "12,5"). */
export function commissionBpsToPercentText(bps) {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "";
  return String(bps / 100).replace(".", ",");
}

/**
 * Planos oficiais do iFood como PONTO DE PARTIDA editavel — nunca constante
 * aplicada em silencio. Valores das paginas oficiais (2026): Plano Basico 12%;
 * Plano Entrega 23%; Plano Entrega Flex 12% quando o restaurante entrega e
 * 23% quando o iFood entrega; taxa de pagamento online 3,2% SOMENTE em pedido
 * pago pelo app. As taxas variam por contrato/regiao/categoria, entao o
 * preset preenche os campos e o valor salvo e sempre o que o operador
 * confirmou na tela.
 *
 * `null` = o preset NAO opina sobre o campo (ex.: Plano Basico nao tem
 * entrega pelo iFood) — o campo fica vazio e o config nao recebe a chave.
 */
export const IFOOD_FEE_PRESETS = [
  {
    id: "basic",
    commissionBps: 1200,
    commissionBpsIfoodDelivery: null,
    paymentFeeBps: 320,
  },
  {
    id: "delivery",
    commissionBps: null,
    commissionBpsIfoodDelivery: 2300,
    paymentFeeBps: 320,
  },
  {
    id: "flex",
    commissionBps: 1200,
    commissionBpsIfoodDelivery: 2300,
    paymentFeeBps: 320,
  },
];

/** As tres chaves de taxa editaveis na conexao — e SO elas entram no PATCH. */
export const CHANNEL_FEE_CONFIG_KEYS = [
  "commissionBps",
  "commissionBpsIfoodDelivery",
  "paymentFeeBps",
];

/**
 * Monta o PATCH de config com APENAS as chaves que mudaram.
 *
 * O servidor MESCLA o patch sobre o config existente (provado em spec), entao
 * reenviar chave igual e inocuo mas reenviar chave NAO editada arriscaria
 * sobrescrever com dado velho de cache — por isso o filtro e por diferenca.
 * Campo esvaziado na tela (null) com valor configurado NAO vira patch:
 * "limpar" uma taxa apagaria a estimativa dos proximos pedidos sem uma
 * afirmacao no lugar, e null nunca pode virar zero em silencio.
 *
 * Devolve `null` quando algum valor e invalido (NaN/fora de 0..5000) — a
 * tela bloqueia o salvamento em vez de mandar lixo para o servidor.
 */
export function buildChannelFeeConfigPatch(configured, next) {
  const patch = {};
  for (const key of CHANNEL_FEE_CONFIG_KEYS) {
    const value = next[key];
    if (value === null || value === undefined) continue;
    if (!isCommissionBpsValid(value)) return null;
    const current = configured?.[key] ?? null;
    if (value !== current) patch[key] = value;
  }
  return patch;
}

export function isIntegrationDataStale(value, now = Date.now()) {
  if (!value) return true;
  const timestamp = new Date(value).getTime();
  return !Number.isFinite(timestamp) || now - timestamp > 24 * 60 * 60 * 1000;
}

export function canRunIntegrationOperations(status) {
  return status === "ACTIVE" || status === "DEGRADED";
}

/**
 * Providers cuja credencial precisa virar um handle lacrado ANTES de criar a
 * conexao. Lista explicita e nao heuristica: errar para o lado de nao registrar
 * deixa a conexao sem credencial (falha visivel, recuperavel), enquanto errar
 * para o lado de registrar manda texto sensivel de um provider que nao pediu.
 */
const PROVIDERS_REQUIRING_SEALED_SECRET = new Set([
  "nuvem-fiscal",
  "ifood",
  "ninetynine-food",
]);

export function integrationRequiresSealedSecret(provider) {
  return PROVIDERS_REQUIRING_SEALED_SECRET.has(provider);
}

/**
 * O wizard pode avancar da etapa de configuracao?
 *
 * Antes isto era um allowlist de tres providers, e qualquer adapter novo — o
 * iFood inclusive — ficava travado na etapa 2 sem nada na tela dizendo por que.
 * Agora a regra e por REQUISITO: quem nao declara requisito extra passa com os
 * campos genericos, e quem declara precisa satisfaze-los.
 */
export function isIntegrationConfigReady(draft) {
  if (draft.provider === "csv-br-pos") return Boolean(draft.sourceRef.trim());
  if (draft.provider === "nuvem-fiscal") {
    return (
      Boolean(draft.secret) &&
      draft.secret.length <= 65_536 &&
      Boolean(draft.clientId.trim())
    );
  }
  if (draft.provider === "ninetynine-food") {
    return (
      Boolean(draft.merchantId.trim()) &&
      // O APP ID e um inteiro de 64 bits: so digitos, e sempre como texto.
      /^[0-9]{1,32}$/.test(draft.clientId.trim()) &&
      Boolean(draft.secret) &&
      draft.secret.length <= 65_536
    );
  }
  if (draft.provider === "ifood") {
    return (
      Boolean(draft.merchantId.trim()) &&
      Boolean(draft.clientId.trim()) &&
      Boolean(draft.secret) &&
      draft.secret.length <= 65_536 &&
      // Comissao invalida trava a etapa AQUI, com o campo na tela — deixar
      // passar viraria um throw do builder na ultima etapa, sem contexto.
      // Vazio segue valido: comissao e opcional na criacao.
      isCommissionBpsValid(parseCommissionPercent(draft.commissionPercent ?? ""))
    );
  }
  return Boolean(draft.provider);
}

/**
 * Motivo gravado no PUT da matriz quando o dono usa "Usar o padrao do piloto"
 * (26/09/2026). E texto de auditoria do servidor, nao de tela, por isso nao
 * passa por `t()`; mora aqui, e nao no TSX, porque a catraca de adocao de
 * i18n (check-i18n-adoption.mjs) conta todo acento em .ts/.tsx.
 */
export const IFOOD_PILOT_AUTHORITY_REASON = "Padrão do piloto";
