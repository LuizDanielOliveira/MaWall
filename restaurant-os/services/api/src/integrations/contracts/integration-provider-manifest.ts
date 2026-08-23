import {
  IntegrationAdapterError,
  type IntegrationAdapter,
} from './integration-adapter';

export const INTEGRATION_PROVIDER_CAPABILITIES = [
  'orders',
  'store',
  'catalog',
  'reviews',
  /// Financeiro do canal lido do parceiro (Financial v3): vendas, eventos,
  /// liquidacoes, antecipacoes e conciliacao.
  'finance',
  'activity',
  'health',
  'settings',
] as const;

export type IntegrationProviderCapability =
  (typeof INTEGRATION_PROVIDER_CAPABILITIES)[number];

export type ProviderSetupField = {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'select' | 'multiline';
  required: boolean;
  configTarget: 'config' | 'secret';
  options?: readonly { value: string; label: string }[];
};

export type IntegrationProviderManifest = {
  displayName: string;
  capabilities: readonly IntegrationProviderCapability[];
  setupSchema: {
    version: 1;
    fields: readonly ProviderSetupField[];
  };
};

const COMMON_CAPABILITIES = ['activity', 'health', 'settings'] as const;

const KNOWN_PROVIDER_MANIFESTS: Readonly<
  Record<string, IntegrationProviderManifest>
> = {
  ifood: {
    displayName: 'iFood',
    capabilities: [
      'orders',
      'store',
      'catalog',
      'reviews',
      'finance',
      ...COMMON_CAPABILITIES,
    ],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'merchantId',
          label: 'Merchant ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'clientId',
          label: 'Client ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'clientSecret',
          label: 'Client secret',
          type: 'secret',
          required: true,
          configTarget: 'secret',
        },
        {
          key: 'commissionBps',
          label: 'Comissao (pontos-base)',
          type: 'text',
          required: false,
          configTarget: 'config',
        },
      ],
    },
  },
  'nuvem-fiscal': {
    displayName: 'Nuvem Fiscal',
    capabilities: COMMON_CAPABILITIES,
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'environment',
          label: 'Ambiente',
          type: 'select',
          required: true,
          configTarget: 'config',
          options: [{ value: 'sandbox', label: 'Sandbox' }],
        },
        {
          key: 'clientId',
          label: 'Client ID',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'clientSecret',
          label: 'Client secret',
          type: 'secret',
          required: true,
          configTarget: 'secret',
        },
        {
          key: 'documentIds',
          label: 'IDs de documentos',
          type: 'multiline',
          required: false,
          configTarget: 'config',
        },
      ],
    },
  },
  'fixture-br-pos': {
    displayName: 'Fixture BR POS',
    capabilities: ['catalog', ...COMMON_CAPABILITIES],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'fixtureRecords',
          label: 'Registros da fixture',
          type: 'multiline',
          required: false,
          configTarget: 'config',
        },
      ],
    },
  },
  'csv-br-pos': {
    displayName: 'CSV BR POS',
    capabilities: ['catalog', ...COMMON_CAPABILITIES],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'sourceRef',
          label: 'Referencia do arquivo CSV',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
      ],
    },
  },
};

/**
 * Providers com manifesto ESCRITO neste modulo, em ordem estavel.
 *
 * Existe para o golden do manifesto poder ser bidirecional: sem a lista, um
 * provider novo entraria na tabela sem nenhum arquivo versionado cobrindo o
 * que ele passa a declarar, e a conferencia de golden ficaria cega justamente
 * para a adicao — que e o caso que ela precisa pegar.
 */
export function knownProviderIds(): readonly string[] {
  return Object.keys(KNOWN_PROVIDER_MANIFESTS).sort();
}

/**
 * COPIA defensiva do manifesto, uma leitura por chamada.
 *
 * `providerManifestFor` e exportada e chamada FORA do registro (o boot, specs
 * de harness), e ate 23/08/2026 ela devolvia o objeto VIVO de
 * `KNOWN_PROVIDER_MANIFESTS` — a anotacao `Readonly<Record<...>>` e rasa e so
 * existe em tipo, entao `manifest.capabilities.push(...)` de um unico chamador
 * (ou um `sort`/`splice` acidental) reescrevia a tabela do modulo para o
 * processo inteiro: todo leitor seguinte, em todo tenant, passava a ver o
 * manifesto contaminado, e nada no boot voltaria a validar. `list()` ja se
 * protegia copiando de novo; quem chama a funcao direto nao tinha protecao
 * nenhuma. A copia mora aqui, na fronteira, para valer para os dois.
 */
function copyManifest(
  manifest: IntegrationProviderManifest,
): IntegrationProviderManifest {
  return {
    displayName: manifest.displayName,
    capabilities: [...manifest.capabilities],
    setupSchema: {
      version: manifest.setupSchema.version,
      fields: manifest.setupSchema.fields.map((field) => ({
        ...field,
        ...(field.options
          ? { options: field.options.map((option) => ({ ...option })) }
          : {}),
      })),
    },
  };
}

/**
 * Safe generic presentation for future adapters unknown to the current UI.
 *
 * A ordem de precedencia e deliberada: o manifesto DECLARADO pelo proprio
 * adapter vence a tabela estatica, e a tabela vence a apresentacao generica.
 * Sem o primeiro degrau um adapter novo nao tinha como dizer o que sabe fazer
 * — herdava em silencio as tres capabilities comuns — e a validacao de
 * capability desconhecida nunca teria caminho para rodar em quem nao esta na
 * tabela deste arquivo.
 */
export function providerManifestFor(
  adapter: IntegrationAdapter,
): IntegrationProviderManifest {
  return copyManifest(
    adapter.manifest ??
      KNOWN_PROVIDER_MANIFESTS[adapter.provider] ?? {
        displayName: humanizeProvider(adapter.provider),
        capabilities: COMMON_CAPABILITIES,
        setupSchema: { version: 1, fields: [] },
      },
  );
}

/**
 * A forma LARGA do manifesto — o que chega, nao o que ja foi validado.
 *
 * `IntegrationProviderManifest` e o tipo estreito de quem passou pela porta;
 * este e o de quem esta batendo nela. Existe porque a validacao abaixo so tem
 * sentido sobre dados que o compilador NAO policiou: manifesto declarado por
 * um adapter escrito fora desta tabela, tabela editada a mao, valor vindo de
 * um client de schema mais novo. Estreitar o parametro para o tipo ja validado
 * faria a funcao aceitar apenas o que nunca precisaria dela.
 */
export type DeclaredProviderManifest = {
  displayName: string;
  capabilities: readonly string[];
  setupSchema: {
    version: number;
    fields: readonly {
      key: string;
      label: string;
      type: string;
      required: boolean;
      configTarget: string;
      options?: readonly { value: string; label: string }[];
    }[];
  };
};

/**
 * O manifesto publicado por um provider e bem formado?
 *
 * Roda no BOOT (construtor do registro), nao na primeira leitura da UI: um
 * manifesto malformado descoberto em runtime ja teria virado tela quebrada ou,
 * pior, uma capability inexistente autorizando aba que ninguem implementou. O
 * vocabulario de capability e FECHADO de proposito — quem le a lista (UI, kill
 * switch, matriz de autoridade) so sabe decidir sobre os valores de
 * `INTEGRATION_PROVIDER_CAPABILITIES`, e um valor fora dele seria ignorado em
 * silencio no melhor caso.
 *
 * A mensagem carrega provider, codigo e no maximo a CHAVE do campo — nunca o
 * conteudo declarado. Um manifesto e escrito por quem integra o parceiro e
 * pode trazer rotulo, opcao ou referencia com material sensivel; ecoar o valor
 * transformaria a recusa de boot num vazamento em log.
 */
export function assertProviderManifest(
  provider: string,
  manifest: DeclaredProviderManifest,
): void {
  const refuse = (reason: string): never => {
    throw new IntegrationAdapterError(
      'INTEGRATION_PROVIDER_MANIFEST_INVALID',
      `Manifesto invalido para ${provider}: ${reason}.`,
    );
  };

  if (
    typeof manifest.displayName !== 'string' ||
    manifest.displayName.trim().length === 0
  ) {
    refuse('nome de exibicao ausente');
  }

  const capabilities = [...manifest.capabilities];
  if (capabilities.length === 0) refuse('nenhuma capability declarada');
  if (new Set(capabilities).size !== capabilities.length) {
    refuse('capability declarada em duplicata');
  }
  for (const capability of capabilities) {
    if (!KNOWN_CAPABILITIES.includes(capability)) {
      refuse(`capability desconhecida ${capability}`);
    }
  }

  const setupSchema = manifest.setupSchema;
  if (!setupSchema || setupSchema.version !== 1) {
    refuse('versao de setupSchema fora do contrato');
    return;
  }

  const fields = [...setupSchema.fields];
  const keys = fields.map((field) => field.key);
  if (new Set(keys).size !== keys.length) {
    refuse('campo de setup repetido');
  }
  for (const field of fields) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(field.key)) {
      refuse('chave de campo invalida');
    }
    if (typeof field.label !== 'string' || field.label.trim().length === 0) {
      refuse(`campo ${field.key} sem rotulo`);
    }
    if (!SETUP_FIELD_TYPES.includes(field.type)) {
      refuse(`campo ${field.key} com tipo fora do contrato`);
    }
    if (!SETUP_FIELD_TARGETS.includes(field.configTarget)) {
      refuse(`campo ${field.key} com destino fora do contrato`);
    }
    // Um par trocado aqui e o pior defeito possivel deste arquivo: campo de
    // segredo gravado em `config` fica em texto claro na configuracao da
    // conexao, e campo comum enviado ao cofre nunca mais e lido pela UI.
    if ((field.type === 'secret') !== (field.configTarget === 'secret')) {
      refuse(`campo ${field.key} confunde segredo e configuracao`);
    }
    const options = field.options ? [...field.options] : [];
    if (field.type === 'select' && options.length === 0) {
      refuse(`campo ${field.key} de selecao sem opcoes`);
    }
    if (field.type !== 'select' && options.length > 0) {
      refuse(`campo ${field.key} com opcoes fora de um campo de selecao`);
    }
    const values = options.map((option) => option.value);
    if (new Set(values).size !== values.length) {
      refuse(`campo ${field.key} com opcao repetida`);
    }
  }
}

/**
 * Os tres vocabularios FECHADOS, alargados para `string` de proposito: a
 * pergunta que a validacao faz e "este valor esta na lista?", e ela so pode
 * ser feita sobre um valor que ainda nao se sabe pertencer a ela.
 */
const KNOWN_CAPABILITIES: readonly string[] = INTEGRATION_PROVIDER_CAPABILITIES;

const SETUP_FIELD_TYPES: readonly string[] = [
  'text',
  'secret',
  'select',
  'multiline',
] satisfies readonly ProviderSetupField['type'][];

const SETUP_FIELD_TARGETS: readonly string[] = [
  'config',
  'secret',
] satisfies readonly ProviderSetupField['configTarget'][];

function humanizeProvider(provider: string) {
  return provider
    .split('-')
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join(' ');
}
