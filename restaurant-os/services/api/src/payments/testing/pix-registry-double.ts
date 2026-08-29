import type {
  PixOnlineCharge,
  PixOnlineChargeInput,
  PixOnlineChargeStatus,
  PixOnlineProvider,
  PixOnlineProviderRegistry,
  PixOnlineRefund,
  PixOnlineRefundInput,
} from '../pix-online-provider.port';

/**
 * DUBLE DE REGISTRY PARA OS SPECS — e o que ele NAO faz.
 *
 * A emissao de Pix deixou de sair de uma credencial global e passou a sair do
 * vinculo da filial. Os specs que existiam antes disso construiam o servico com
 * quatro argumentos e um cliente PagSeguro; sem um registry eles passariam a
 * bater na recusa `PIX_ONLINE_NOT_CONFIGURED` — nao porque a regra que testam
 * mudou, mas porque a tubulacao mudou embaixo.
 *
 * Este duble embrulha o cliente que cada spec JA DIRIGE (com o transporte falso
 * dele) e o apresenta como um provedor de filial. As asserções sobre requisicao,
 * idempotencia, callback perdido e liquidacao por centavo continuam valendo
 * sobre exatamente o mesmo codigo — o que muda e por onde o servico chega nele.
 *
 * O que ele deliberadamente NAO faz e fingir vinculo onde o teste quer provar a
 * ausencia dele: `semVinculo()` existe para isso e lanca a mesma recusa tipada
 * que o registry real lancaria.
 */

/** O minimo que os clientes reais oferecem e que os specs exercitam. */
interface ClienteDeCobranca {
  createPixCharge(input: PixOnlineChargeInput): Promise<{
    providerChargeId: string;
    qrText: string | null;
    qrImageUrl: string | null;
    status: string;
    expiresAtIso: string | null;
  }>;
  consultCharge(providerChargeId: string): Promise<{
    providerChargeId: string;
    paid: boolean;
    providerStatus: string;
    paidCents: number | null;
    feeCents: number | null;
    settlementDateIso: string | null;
  }>;
  refundPixCharge?(input: PixOnlineRefundInput): Promise<PixOnlineRefund>;
  environment?(): 'sandbox' | 'production';
}

/** Conta ficticia, estavel entre execucoes para as asserções poderem cita-la. */
export const CONTA_DE_TESTE = '516844801';

export function pixProviderDouble(
  cliente: ClienteDeCobranca,
  accountRef = CONTA_DE_TESTE,
): PixOnlineProvider {
  return {
    provider: 'pagseguro',
    get environment() {
      return cliente.environment?.() ?? 'sandbox';
    },
    accountRef,
    async createPixCharge(
      input: PixOnlineChargeInput,
    ): Promise<PixOnlineCharge> {
      const criada = await cliente.createPixCharge(input);
      return { ...criada, accountRef };
    },
    async consultCharge(id: string): Promise<PixOnlineChargeStatus> {
      const c = await cliente.consultCharge(id);
      return {
        ...c,
        refundableChargeId: null,
        refundedChargeId: null,
        refundedCents: null,
        authorizedChargeId: null,
      };
    },
    refundPixCharge(input: PixOnlineRefundInput): Promise<PixOnlineRefund> {
      if (!cliente.refundPixCharge) {
        throw new Error('duble sem estorno; o spec nao deveria chegar aqui');
      }
      return cliente.refundPixCharge(input);
    },
  };
}

export function pixRegistryDouble(
  cliente: ClienteDeCobranca,
  accountRef = CONTA_DE_TESTE,
): PixOnlineProviderRegistry {
  const provider = pixProviderDouble(cliente, accountRef);
  return {
    // Sem parametro declarado, e nao um `_scope` que ninguem le: o duble
    // devolve o MESMO provider para qualquer escopo, e uma assinatura menor
    // continua satisfazendo `PixOnlineProviderRegistry`. Escrever o parametro
    // so para descarta-lo sugeria uma dependencia de escopo que nao existe.
    for: async () => provider,
    availableFor: async () => true,
  };
}
