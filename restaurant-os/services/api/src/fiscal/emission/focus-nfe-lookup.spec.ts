import type {
  HttpRequest,
  HttpResponse,
} from '../../integrations/contracts/integration-adapter';
import { FocusNfeClient } from './focus-nfe.client';

const cnpj = '11222333000181';
const master = { token: 'test-master-token' };
function setup(body: unknown, status = 200) {
  const request = jest
    .fn<Promise<HttpResponse>, [HttpRequest]>()
    .mockResolvedValue({ status, body });
  return {
    request,
    client: new FocusNfeClient({ request }),
  };
}

describe('consulta CNPJ na Focus', () => {
  it('retorna apenas campos cadastrais seguros sem inferir IE ou regime', async () => {
    const { client, request } = setup({
      cnpj,
      razao_social: 'Empresa teste',
      nome_fantasia: 'Loja',
      optante_simples_nacional: true,
      email: 'privado@example.com',
      token_producao: 'nao-retornar',
      endereco: {
        cep: '05424-150',
        logradouro: 'Rua de teste',
        numero: '12',
        bairro: 'Centro',
        uf: 'sp',
        nome_municipio: 'Sao Paulo',
        codigo_ibge: '3550308',
        codigo_siafi: '7107',
      },
    });
    const result = await client.lookupCnpj(master, cnpj);
    expect(result).toEqual({
      cnpj,
      legalName: 'Empresa teste',
      tradeName: 'Loja',
      addressPostalCode: '05424150',
      addressStreet: 'Rua de teste',
      addressNumber: '12',
      addressComplement: null,
      addressDistrict: 'Centro',
      cityName: 'Sao Paulo',
      cityIbgeCode: '3550308',
      state: 'SP',
      stateRegistration: null,
    });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        url: `https://api.focusnfe.com.br/v2/cnpjs/${cnpj}`,
      }),
    );
    expect(JSON.stringify(result)).not.toMatch(/privado|token|simples/);
  });

  it('nao usa codigo SIAFI de quatro digitos como IBGE', async () => {
    const { client } = setup({
      cnpj,
      endereco: { codigo_municipio: '7107', cep: '123', uf: 'invalida' },
    });
    await expect(client.lookupCnpj(master, cnpj)).resolves.toMatchObject({
      cityIbgeCode: null,
      addressPostalCode: null,
      state: null,
    });
  });

  it.each([{ cnpj: '11111111111111' }, { cnpj: '04252011000110' }, null])(
    'recusa resposta malformada ou pertencente a outro CNPJ',
    async (body) => {
      const { client } = setup(body);
      await expect(client.lookupCnpj(master, cnpj)).rejects.toMatchObject({
        kind: 'UNKNOWN_OUTCOME',
      });
    },
  );

  it.each(['../empresas', '11111111111111', '12ABC34501DE35'])(
    'nao consulta documento invalido: %s',
    async (value) => {
      const { client, request } = setup({ cnpj });
      await expect(client.lookupCnpj(master, value)).rejects.toMatchObject({
        kind: 'INVALID_REQUEST',
      });
      expect(request).not.toHaveBeenCalled();
    },
  );

  it('mantem indisponibilidade separada de cadastro inexistente', async () => {
    const { client } = setup(
      { codigo: 'nao_encontrado', mensagem: 'private body' },
      404,
    );
    await expect(client.lookupCnpj(master, cnpj)).rejects.toMatchObject({
      kind: 'NOT_FOUND',
    });
  });
});
