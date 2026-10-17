import { FocusNfeClient } from './focus-nfe.client';
import {
  type HttpRequest,
  type HttpResponse,
} from '../../integrations/contracts/integration-adapter';

const input = {
  cnpj: '11222333000181',
  series: 1,
  firstNumber: 50,
  lastNumber: 60,
  reason: 'Faixa nao utilizada na operacao',
};
const body = {
  status: 'autorizado',
  cnpj: input.cnpj,
  modelo: '65',
  serie: '1',
  numero_inicial: '50',
  numero_final: '60',
  status_sefaz: '102',
  protocolo_sefaz: '135260000000001',
  caminho_xml: '/xml/inutilizacao.xml',
};
const credential = { token: 'tokendetestefiscal' };
function setup(response: HttpResponse) {
  const request = jest
    .fn<Promise<HttpResponse>, [HttpRequest]>()
    .mockResolvedValue(response);
  return { request, client: new FocusNfeClient({ request }) };
}
describe('contrato Focus de inutilizacao', () => {
  it('envia o corpo documentado sem inventar ano/ref; segredo apenas Basic', async () => {
    const { request, client } = setup({ status: 200, body });
    await expect(
      client.voidNfceNumbers(credential, 'HOMOLOGACAO', input),
    ).resolves.toMatchObject({
      status: 'AUTHORIZED',
      firstNumber: 50,
      xmlUrl: 'https://homologacao.focusnfe.com.br/xml/inutilizacao.xml',
    });
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      url: 'https://homologacao.focusnfe.com.br/v2/nfce/inutilizacao',
      body: JSON.stringify({
        cnpj: input.cnpj,
        serie: '1',
        numero_inicial: '50',
        numero_final: '60',
        justificativa: input.reason,
      }),
    });
  });
  it('consulta no ano da operacao e confere corpo em array', async () => {
    const { request, client } = setup({ status: 200, body: [body] });
    expect(
      await client.listNfceNumberVoids(credential, 'PRODUCAO', {
        ...input,
        year: 2026,
      }),
    ).toHaveLength(1);
    const url = new URL(request.mock.calls[0][0].url);
    expect(url.searchParams.get('data_recebimento_inicial')).toBe('2026-01-01');
    expect(url.searchParams.get('data_recebimento_final')).toBe('2026-12-31');
    expect(url.searchParams.has('token')).toBe(false);
  });
  it('malformado e timeout permanecem resultado desconhecido', async () => {
    const { request, client } = setup({
      status: 200,
      body: { ...body, modelo: 55 },
    });
    await expect(
      client.voidNfceNumbers(credential, 'HOMOLOGACAO', input),
    ).rejects.toMatchObject({ kind: 'UNKNOWN_OUTCOME' });
    request.mockRejectedValueOnce(new Error('secret transport detail'));
    await expect(
      client.voidNfceNumbers(credential, 'HOMOLOGACAO', input),
    ).rejects.toMatchObject({ kind: 'UNKNOWN_OUTCOME' });
  });
  it('formato invalido nao vai a rede', async () => {
    const { request, client } = setup({ status: 200, body });
    await expect(
      client.voidNfceNumbers(credential, 'HOMOLOGACAO', {
        ...input,
        firstNumber: 61,
      }),
    ).rejects.toMatchObject({ kind: 'INVALID_REQUEST' });
    expect(request).not.toHaveBeenCalled();
  });
});
