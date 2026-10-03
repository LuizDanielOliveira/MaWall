import { createHmac } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { StoreCustomerPasswordService } from './store-customer-password.service';

/*
 * O TETO POR IP DA SENHA DO CLIENTE CONTA O /64 DO IPv6 (seg m10, onda R3).
 *
 * O cadastro, a entrada e o "esqueci a senha" da loja dividem um teto de 30
 * por hora por IP, contado ANTES do argon e do captcha. As operadoras moveis
 * entregam IPv6 com enderecos temporarios dentro do mesmo /64: com a chave pelo
 * endereco inteiro, quem girava o endereco ganhava 30 tentativas novas a cada
 * giro. O IPv4 continua com a mesma chave de antes (os contadores no ar nao
 * zeram com o deploy).
 */
const SALT = 'sal-de-teste-com-mais-de-trinta-e-dois-caracteres';

function serviceRecordingKeys() {
  const keys: string[] = [];
  const config = {
    get: (name: string) =>
      name === 'PUBLIC_STORE_IP_HASH_SALT' ? SALT : undefined,
  } as unknown as ConfigService;
  const quota = {
    // Sem `async`: o dublê nao espera nada, so devolve a promessa (a regra
    // require-await do orcamento de lint da API conta funcao async sem await).
    reserve: (key: string) => {
      keys.push(key);
      return Promise.resolve({ allowed: true, degraded: false });
    },
  };
  const captcha = { verify: () => Promise.resolve('passed') };
  const service = new StoreCustomerPasswordService(
    {} as never,
    config,
    quota as never,
    captcha as never,
    {} as never,
    {} as never,
  );
  const admit = (ip: string) =>
    (
      service as unknown as {
        admit: (
          store: unknown,
          dto: unknown,
          ip: string,
          action: string,
          limit: number,
        ) => Promise<string>;
      }
    ).admit(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      { phone: '11987654321', captchaToken: 'prova' },
      ip,
      'login',
      10,
    );
  return { keys, admit };
}

/** A chave do teto por IP (a primeira reserva de cada `admit`). */
async function ipKeyOf(ip: string): Promise<string> {
  const { keys, admit } = serviceRecordingKeys();
  await admit(ip);
  return keys[0];
}

describe('teto por IP da senha do cliente (seg m10)', () => {
  it('dois IPv6 do mesmo /64 dividem o teto; o /64 vizinho tem o seu', async () => {
    const first = await ipKeyOf('2804:1b3:a:b:1111:2222:3333:4444');
    const rotated = await ipKeyOf('2804:1b3:a:b::9');
    const neighbour = await ipKeyOf('2804:1b3:a:c::9');
    expect(rotated).toBe(first);
    expect(neighbour).not.toBe(first);
  });

  it('o IPv4 mantem a chave de antes (contadores no ar nao zeram)', async () => {
    const digest = createHmac('sha256', SALT)
      .update('ip:203.0.113.7')
      .digest('hex');
    expect(await ipKeyOf('203.0.113.7')).toBe(
      `closed:customer-password:tenant-1:login:${digest}`,
    );
    // O IPv4 mapeado em IPv6 e o mesmo cliente do IPv4.
    expect(await ipKeyOf('::ffff:203.0.113.7')).toBe(
      await ipKeyOf('203.0.113.7'),
    );
  });

  it('o teto por telefone nao depende do IP', async () => {
    const { keys, admit } = serviceRecordingKeys();
    await admit('2804:1b3:a:b::1');
    const { keys: other, admit: admitOther } = serviceRecordingKeys();
    await admitOther('203.0.113.7');
    expect(keys).toHaveLength(2);
    expect(other[1]).toBe(keys[1]);
  });
});
