import { DeliveryService } from './delivery.service';

/**
 * A TAXA DA LISTA DE CANDIDATOS E ESTIMATIVA — executada (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `apps/web/src/lib/i18n-raw-text-contract.test.mjs` procurava no texto do
 * servico `feeEstimated: true as const`. Aqui `searchAddress` real roda com a
 * busca de enderecos dublada: todo candidato sai com a taxa em linha reta E a
 * marca de estimativa (a cotacao por rua e so do ponto escolhido); sem origem
 * cadastrada nao ha distancia nem taxa para estimar.
 */
const ORIGEM = { lat: -23.5617, lng: -46.6559 };
const CANDIDATO = {
  id: 'a',
  label: 'Rua Augusta, 1000',
  lat: -23.5555,
  lng: -46.6611,
  kind: 'address',
};

function servico(origem: typeof ORIGEM | null) {
  const prisma = {
    branch: {
      findFirst: () =>
        Promise.resolve({
          latitude: origem?.lat ?? null,
          longitude: origem?.lng ?? null,
          deliveryConfig: null,
        }),
    },
  };
  const addressSearch = { search: () => Promise.resolve([{ ...CANDIDATO }]) };
  return new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    addressSearch as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('candidatos da busca de endereco', () => {
  it('cada candidato traz a taxa em linha reta e diz que e estimativa', async () => {
    const resultado = await servico(ORIGEM).searchAddress(
      'tenant-1',
      'branch-1',
      'Rua Augusta 1000',
    );
    expect(resultado.originConfigured).toBe(true);
    expect(resultado.candidates).toHaveLength(1);
    const [candidato] = resultado.candidates;
    expect(candidato.feeEstimated).toBe(true);
    expect(candidato.distanceKm).toEqual(expect.any(Number));
    expect(candidato.feeCents).toEqual(expect.any(Number));
  });

  it('sem origem cadastrada nao ha distancia nem taxa — e a marca continua', async () => {
    const resultado = await servico(null).searchAddress(
      'tenant-1',
      'branch-1',
      'Rua Augusta 1000',
    );
    expect(resultado.originConfigured).toBe(false);
    const [candidato] = resultado.candidates;
    expect(candidato.distanceKm).toBeNull();
    expect(candidato.feeCents).toBeNull();
    expect(candidato.feeEstimated).toBe(true);
  });
});
