import type {
  HttpRequest,
  HttpResponse,
} from '../../integrations/contracts/integration-adapter';
import { FocusNfeClient } from './focus-nfe.client';

describe('Focus email transport', () => {
  const ref = 'mw0f1e2d3c4b5a49788796a5b4c3d2e1f0';
  function setup(status = 200) {
    const request = jest
      .fn<Promise<HttpResponse>, [HttpRequest]>()
      .mockResolvedValue({ status, body: { mensagem: 'enfileirado' } });
    return {
      request,
      client: new FocusNfeClient({ request }),
    };
  }
  it('usa endpoint oficial, token no cabecalho e nao retorna corpo', async () => {
    const { client, request } = setup();
    await expect(
      client.emailNfce({ token: 'token-falso-123' }, 'HOMOLOGACAO', ref, [
        'a@example.com',
      ]),
    ).resolves.toBeUndefined();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: `https://homologacao.focusnfe.com.br/v2/nfce/${ref}/email`,
        body: JSON.stringify({ emails: ['a@example.com'] }),
      }),
    );
    expect(request.mock.calls[0][0].url).not.toContain('token-falso');
  });
  it('erro nao vaza destinatario nem corpo do provedor', async () => {
    const { client, request } = setup(422);
    request.mockResolvedValue({
      status: 422,
      body: {
        codigo: 'erro_validacao',
        mensagem: 'a@example.com token-falso-123',
      },
    });
    await expect(
      client.emailNfce({ token: 'token-falso-123' }, 'PRODUCAO', ref, [
        'a@example.com',
      ]),
    ).rejects.toMatchObject({ kind: 'VALIDATION' });
  });
  it('nao despacha lista vazia ou ref malformado', async () => {
    const { client, request } = setup();
    await expect(
      client.emailNfce({ token: 'token-falso-123' }, 'PRODUCAO', ref, []),
    ).rejects.toMatchObject({ kind: 'INVALID_REQUEST' });
    await expect(
      client.emailNfce({ token: 'token-falso-123' }, 'PRODUCAO', '../other', [
        'a@example.com',
      ]),
    ).rejects.toMatchObject({ kind: 'INVALID_REQUEST' });
    expect(request).not.toHaveBeenCalled();
  });
});
