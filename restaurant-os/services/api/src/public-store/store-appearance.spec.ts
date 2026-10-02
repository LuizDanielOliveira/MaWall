/**
 * O TEMA E O PIX NA FRONTEIRA PUBLICA.
 *
 * Dois campos que existiam no banco e nao chegavam a lugar nenhum:
 *
 *  - `publicStoreTheme` nao existia. A vitrine aplicava o escuro por
 *    `prefers-color-scheme` com os MESMOS tokens do sistema de gestao, entao
 *    toda loja aberta num celular no modo escuro virava "um painel
 *    administrativo escuro com a logo do restaurante" — e filial nenhuma podia
 *    optar por outra coisa.
 *
 *  - `publicOrderOnlinePixMode` e `publicOrderPrepayAboveCents` eram LIDOS em
 *    quatro pontos do servico de pedidos e nao tinham caminho de escrita
 *    nenhum: o dono so conseguia ligar pre-pagamento com SQL direto no banco.
 *
 * O que este arquivo guarda e a TRADUCAO entre os dois vocabularios (o enum do
 * banco, maiusculo e interno; o contrato da vitrine, minusculo e estavel) e a
 * HONESTIDADE do Pix — gravar o modo nao pode fazer a loja anunciar Pix quando
 * a release desliga a capacidade.
 */
/*
 * PRIMEIRO, antes de qualquer DTO: `@Type(() => LoyaltyTeaserDto)` (#406) chama
 * `Reflect.getMetadata` no carregamento de `update-storefront.dto.ts`. O Nest
 * importa o polyfill no boot; um spec que carrega o DTO sozinho precisa
 * importa-lo, senao a suite inteira nem roda — e esta e a suite que prova a
 * politica de Pix online (achado m1 de 01/10/2026).
 */
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { PublicOrderOnlinePixMode } from '@prisma/client';
import { resolveOnlinePixMode } from './online-pix-policy';
import { validate } from 'class-validator';
import { UpdateStorefrontDto } from './dto/update-storefront.dto';

/** ts-jest roda em CommonJS neste projeto: `__dirname`, nunca `import.meta`. */
const read = (relative: string) =>
  readFileSync(join(__dirname, relative), 'utf8');

/**
 * A mesma expressao do `public-store.controller.ts`. Ela e uma linha so, e por
 * isso o teste a reproduz em vez de instanciar o controller inteiro com Prisma,
 * guards e keyring — o que estaria testando o Nest, nao a regra.
 */
const themeForPayload = (stored: string | null | undefined) =>
  (stored ?? 'LIGHT').toLowerCase();

/**
 * O PIX DEIXOU DE SER UMA EXPRESSAO COPIADA AQUI.
 *
 * Ate 26/08/2026 este arquivo REPRODUZIA a linha do controller — a mesma
 * razao escrita acima para o tema: era uma expressao unica e instanciar o Nest
 * inteiro estaria testando o Nest. O preco era conhecido: duas copias da mesma
 * regra, e um teste que so podia falhar depois que alguem lembrasse de mudar as
 * duas.
 *
 * A regra saiu para um modulo puro (`online-pix-policy.ts`) quando ganhou a
 * terceira entrada — a CONTA QUE RECEBE. Entao o teste passa a chamar a funcao
 * de verdade, e a copia morre. O que ele mede continua igual: capacidade
 * desligada responde `disabled` mesmo com o modo gravado.
 */
const pixForPayload = (
  stored: PublicOrderOnlinePixMode | null | undefined,
  releaseAllowsPix: boolean,
) =>
  resolveOnlinePixMode({
    releaseEnabled: releaseAllowsPix,
    branchMode: stored ?? null,
    // A conta vinculada tem casos proprios em `online-pix-policy.spec.ts`.
    // Aqui ela e verdadeira para que estes casos meçam a capacidade e o modo,
    // que e o que este arquivo sempre mediu.
    accountReady: true,
  });

describe('tema da vitrine na fronteira publica', () => {
  it('traduz o enum do banco para o vocabulario minusculo da loja', () => {
    expect(themeForPayload('LIGHT')).toBe('light');
    expect(themeForPayload('DARK')).toBe('dark');
    expect(themeForPayload('AUTO')).toBe('auto');
  });

  it('cai no CLARO quando a filial nunca configurou', () => {
    // Nao `auto`: seguir o aparelho era exatamente o defeito. Uma filial que
    // nunca abriu esta tela merece a vitrine clara, e nao a heranca de uma
    // decisao que pertencia ao painel administrativo.
    expect(themeForPayload(null)).toBe('light');
    expect(themeForPayload(undefined)).toBe('light');
  });

  it('o padrao do banco e LIGHT, e nao AUTO', () => {
    // A migracao e o schema tem de concordar: se o default virar AUTO, toda
    // filial existente volta a herdar o modo escuro do celular do cliente sem
    // ninguem ter pedido.
    const schema = read('../../prisma/schema.prisma');
    expect(schema).toMatch(
      /publicStoreTheme\s+PublicStoreTheme\s+@default\(LIGHT\)/,
    );

    const migration = read(
      '../../prisma/migrations/20260817180000_public_store_theme/migration.sql',
    );
    expect(migration).toMatch(/DEFAULT 'LIGHT'/);
    // Aditiva: nada de DROP nem de ALTER destrutivo numa coluna que ja existia.
    expect(migration).not.toMatch(/DROP\s+(COLUMN|TABLE)/i);
  });
});

describe('Pix online: gravavel, mas nunca mentiroso', () => {
  it('reflete o modo da filial quando a release autoriza', () => {
    expect(pixForPayload(PublicOrderOnlinePixMode.OFFERED, true)).toBe(
      'offered',
    );
    expect(pixForPayload(PublicOrderOnlinePixMode.REQUIRED, true)).toBe(
      'required',
    );
    expect(pixForPayload(PublicOrderOnlinePixMode.DISABLED, true)).toBe(
      'disabled',
    );
  });

  it('devolve `disabled` com a capacidade desligada, MESMO com o modo gravado', () => {
    /*
     * ATE 25/08/2026 este comentario dizia que `release-capabilities.ts` forca
     * `PUBLIC_PIX_ONLINE=false` em producao, e que por isso o campo era
     * gravavel sem risco. A parede virou canario e essa frase deixou de ser
     * verdade — em producao o campo agora VALE. Deixa-la seria repetir o erro
     * de comentario que explica errado, que ja custou caro neste repositorio.
     *
     * O que este caso mede continua igual e continua sendo o motivo de a guarda
     * existir: com a capacidade DESLIGADA — hoje isso e a env, nao mais o
     * catalogo — o payload responde `disabled` mesmo com o modo gravado. Sem
     * isso a loja ofereceria "Pague com Pix" onde o provedor nao esta ligado, e
     * o cliente descobriria DEPOIS de escolher a forma de pagamento.
     */
    expect(pixForPayload(PublicOrderOnlinePixMode.OFFERED, false)).toBe(
      'disabled',
    );
    expect(pixForPayload(PublicOrderOnlinePixMode.REQUIRED, false)).toBe(
      'disabled',
    );
  });

  it('o controller publico usa exatamente esta regra', () => {
    const controller = read('./public-store.controller.ts');
    /*
     * A guarda tem de estar no PAYLOAD, e nao so no servico de pedidos: recusar
     * no envio depois de a tela ter oferecido e o pior dos dois mundos.
     *
     * A assercao passou a exigir a CHAMADA da funcao pura, e nao mais o texto
     * de uma expressao inline. Isso e mais forte, e nao menos: uma expressao
     * reescrita a mao no controller volta a divergir da funcao que os casos
     * acima medem, e agora ela nao casa aqui.
     *
     * `accountReady` no mesmo bloco e parte do contrato: sem ele a filial sem
     * conta vinculada anunciaria Pix, que e justamente o que a mudanca de
     * default tornou possivel.
     */
    expect(controller).toMatch(
      /pix:\s*resolveOnlinePixMode\(\{[\s\S]{0,320}accountReady:/,
    );
    // E o tema NAO tem release capability — aparencia nao liga capacidade.
    expect(controller).toMatch(
      /theme:\s*\(settings\?\.publicStoreTheme\s*\?\?\s*'LIGHT'\)\.toLowerCase\(\)/,
    );
  });
});

describe('o caminho de escrita existe', () => {
  /**
   * Roda o validador DE VERDADE, em vez de casar o texto do decorador.
   *
   * A diferenca importa: `@IsIn` escrito e `@IsIn` aplicado sao duas coisas, e
   * um `@IsOptional()` esquecido acima dele passaria por qualquer varredura
   * textual enquanto recusa o corpo inteiro em producao.
   */
  const validateDto = async (payload: Record<string, unknown>) => {
    const instance = plainToInstance(UpdateStorefrontDto, payload);
    const errors = await validate(instance, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    return errors.map((error) => error.property);
  };

  it('aceita os tres temas e recusa qualquer outro', async () => {
    for (const theme of ['light', 'dark', 'auto']) {
      expect(await validateDto({ theme })).toEqual([]);
    }
    // Maiuscula tambem e recusada: a fronteira fala minusculo, e aceitar as
    // duas grafias criaria dois vocabularios para o mesmo campo.
    for (const invalid of ['sepia', 'LIGHT', '', null, 3]) {
      expect(await validateDto({ theme: invalid })).toEqual(['theme']);
    }
  });

  it('aceita os tres modos de Pix e recusa qualquer outro', async () => {
    for (const onlinePixMode of ['DISABLED', 'OFFERED', 'REQUIRED']) {
      expect(await validateDto({ onlinePixMode })).toEqual([]);
    }
    for (const invalid of ['offered', 'ENABLED', true]) {
      expect(await validateDto({ onlinePixMode: invalid })).toEqual([
        'onlinePixMode',
      ]);
    }
  });

  it('o limiar de pre-pagamento recusa negativo e valor absurdo', async () => {
    expect(await validateDto({ prepayAboveCents: 0 })).toEqual([]);
    expect(await validateDto({ prepayAboveCents: 15_000 })).toEqual([]);
    expect(await validateDto({ prepayAboveCents: -1 })).toEqual([
      'prepayAboveCents',
    ]);
    expect(await validateDto({ prepayAboveCents: 999_999_999 })).toEqual([
      'prepayAboveCents',
    ]);
  });

  it('vale-refeicao e booleano, e nao um modo de tres estados', async () => {
    // NAO existe "exigir vale": exigir uma bandeira de beneficio excluiria quem
    // nao trabalha com carteira assinada, e nao ha pre-pagamento a orquestrar.
    // Um `@IsIn(['DISABLED','OFFERED','REQUIRED'])` aqui seria a copia
    // irrefletida do vizinho.
    for (const acceptsVoucher of [true, false]) {
      expect(await validateDto({ acceptsVoucher })).toEqual([]);
    }
    for (const invalid of ['true', 'OFFERED', 1, null]) {
      expect(await validateDto({ acceptsVoucher: invalid })).toEqual([
        'acceptsVoucher',
      ]);
    }
  });

  it('`null` e recusado nos cinco booleanos da operacao', async () => {
    /*
     * `null` NAO e "nao mexe" — quem nao quer mexer OMITE o campo. A diferenca
     * era visivel em producao: com `@IsOptional()` o validador pulava `null`
     * junto com `undefined`, o servico grava estes campos com
     * `input.X !== undefined`, e `null` chegava ao Prisma numa coluna
     * `Boolean NOT NULL`. O corpo passava pela fronteira e o erro aparecia como
     * 500 la dentro, quando a resposta certa era 400 aqui.
     *
     * `defensiveMode` entra na lista mesmo so sendo lido como `=== true`: hoje
     * ele nao quebra, e este teste e o que impede a proxima mao de lhe dar uma
     * regra diferente das outras quatro.
     */
    for (const campo of [
      'enabled',
      'autoAccept',
      'acceptsDelivery',
      'acceptsPickup',
      'defensiveMode',
    ]) {
      expect(await validateDto({ [campo]: null })).toEqual([campo]);
      // O par que prova que a recusa e do `null`, e nao do campo inteiro.
      expect(await validateDto({ [campo]: true })).toEqual([]);
      expect(await validateDto({ [campo]: false })).toEqual([]);
    }
  });

  it('campo ausente continua sendo "nao mexe", e nao "zera"', async () => {
    // O `@IsOptional()` e o que separa "o dono nao tocou nisto" de "o dono
    // apagou isto". Sem ele, salvar so o aviso zeraria tema e Pix.
    expect(await validateDto({ notice: 'Hoje fechamos as 22h' })).toEqual([]);
  });

  it('o servico grava os tres e devolve os tres na leitura', () => {
    const service = read('./storefront-admin.service.ts');
    // Ler de volta e o que permite o dono CONFERIR o que gravou; gravar sem ler
    // deixa a tela mostrando o valor antigo ate o proximo F5.
    for (const field of [
      'publicStoreTheme',
      'publicOrderOnlinePixMode',
      'publicOrderPrepayAboveCents',
      'publicOrderAcceptsVoucher',
    ]) {
      expect(service).toContain(`${field}: true,`);
    }
    expect(service).toMatch(/publicStoreTheme: input\.theme\.toUpperCase\(\)/);
    expect(service).toMatch(/publicOrderOnlinePixMode: input\.onlinePixMode/);
    expect(service).toMatch(/publicOrderAcceptsVoucher: input\.acceptsVoucher/);
  });

  it('o modo defensivo NAO desliga o vale-refeicao', () => {
    /*
     * O conjunto defensivo existe para conter fraude e gasto. Recusar vale nao
     * contem nem um nem outro — o vale passa pela maquininha com senha e nao
     * tem troco a entregar —, entao desliga-lo durante um ataque so tiraria
     * venda legitima. Este teste existe porque a tentacao de "desligar tudo" no
     * atalho e exatamente o tipo de generalizacao que a proxima mao faz.
     */
    const service = read('./storefront-admin.service.ts');
    const defensivo = service.slice(
      service.indexOf('input.defensiveMode === true'),
    );
    expect(defensivo).not.toContain('publicOrderAcceptsVoucher');
  });
});
