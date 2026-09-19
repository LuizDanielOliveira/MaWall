import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCourierDto, UpdateCourierDto } from './delivery.dto';

/**
 * A FOTO DO ENTREGADOR E UM LINK, E SO `https://`.
 *
 * Pedido do dono, 18/09/2026: "pode ser personalizavel tambem via imagem link
 * no cadastro do motoboy, ficaria legal".
 *
 * POR QUE A REGRA E `https` E NAO "uma URL qualquer": a CSP do painel e
 * `img-src 'self' data: blob: https:` (apps/web/vite.config.ts). Um link
 * `http://` nao fica "meio permitido" — ele e BLOQUEADO pelo navegador, a foto
 * some sem dizer por que, e o dono fica achando que digitou errado. Recusar no
 * momento de salvar, com a frase que explica, e a unica forma honesta: o
 * sistema sabe AGORA que aquele link nunca vai aparecer.
 *
 * `data:` tambem fica de fora, e por outro motivo: caberia na CSP, mas
 * encheria a coluna — e toda resposta que carrega entregador — com o arquivo
 * inteiro em base64. Era upload disfarcado, justamente o que o link evita.
 */

const BASE = { name: 'Wellington Aparecido' };

async function erros(dto: object) {
  const achados = await validate(dto as never);
  return achados.flatMap((e) => Object.keys(e.constraints ?? {}));
}

describe('a foto do entregador e um link https', () => {
  it('aceita https e guarda o link', async () => {
    const dto = plainToInstance(CreateCourierDto, {
      ...BASE,
      photoUrl: 'https://fotos.exemplo.com/wellington.jpg',
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('recusa http porque a tela nunca mostraria essa foto', async () => {
    const dto = plainToInstance(CreateCourierDto, {
      ...BASE,
      photoUrl: 'http://fotos.exemplo.com/wellington.jpg',
    });
    expect(await erros(dto)).toContain('matches');
  });

  it('recusa data: — isso e upload disfarcado de link', async () => {
    const dto = plainToInstance(CreateCourierDto, {
      ...BASE,
      photoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    expect(await erros(dto)).toContain('matches');
  });

  it('recusa javascript: e qualquer outro esquema', async () => {
    for (const link of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      '//exemplo.com/foto.jpg',
      'fotos.exemplo.com/foto.jpg',
    ]) {
      const dto = plainToInstance(CreateCourierDto, {
        ...BASE,
        photoUrl: link,
      });
      expect(await erros(dto)).toContain('matches');
    }
  });

  it('a foto e opcional: cadastro sem link continua valendo', async () => {
    const dto = plainToInstance(CreateCourierDto, BASE);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('a edicao aceita string vazia — e assim que o dono APAGA a foto', async () => {
    /*
     * Vazio nao e link invalido: e a intencao de remover. `@IsOptional` do
     * class-validator pula a validacao para '' , e o servico traduz '' em
     * `null` na escrita (`cleanOptional`). Sem este caminho, um link que
     * quebrou ficaria gravado para sempre.
     */
    const dto = plainToInstance(UpdateCourierDto, { photoUrl: '' });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('recusa link absurdamente longo', async () => {
    const dto = plainToInstance(CreateCourierDto, {
      ...BASE,
      photoUrl: `https://exemplo.com/${'a'.repeat(2100)}.jpg`,
    });
    expect(await erros(dto)).toContain('maxLength');
  });
});
