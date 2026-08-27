import { tc } from '../card-strings.ts';
import type { OnlineCardPolicy } from './online-payment.ts';

/**
 * O QUE SOBROU PARA NÓS VALIDAR DEPOIS DOS SECURE FIELDS — e o que sobrou é
 * pouco de propósito.
 *
 * ESTE ARQUIVO ENCOLHEU NESTA MIGRAÇÃO, e o encolhimento é a mudança. Até o
 * trilho do PagBank ele tinha `detectBrand`, `passesLuhn`, `maskCardNumber`,
 * `maskExpiry` e `expiryState`: uma tabela de prefixos, um dígito verificador e
 * duas máscaras, tudo isso operando sobre os dezesseis dígitos que os NOSSOS
 * `<input>` seguravam.
 *
 * Com o Mercado Pago Secure Fields, número, validade e código de segurança
 * vivem em iframes do provedor e nunca chegam aqui. As funções que os
 * manipulavam ficariam sem chamador — e código morto que sabe mexer em PAN é
 * exatamente como a promessa "nosso JavaScript não vê o número" volta a ser
 * falsa: basta alguém, daqui a seis meses, encontrar `maskCardNumber` pronta e
 * pendurar um `<input>` nela para "melhorar a experiência". Apagar é o que
 * transforma a promessa em propriedade da arquitetura, e não em disciplina.
 *
 * O que ficou é o que o provedor NÃO cobre: o nome impresso e o CPF do titular,
 * que continuam sendo campos nossos porque o SDK os recebe como texto comum
 * (`cardholderName`, `identificationNumber`), e o plano de parcelamento, que é
 * regra da filial e não do banco.
 *
 * Puro pelo mesmo motivo que `checkout-rules.ts` é: `apps/menu` não tem
 * renderizador de DOM nos testes e o gate de navegador do repositório sobe
 * `apps/web`, não esta loja. Validação escrita dentro do `.tsx` é validação que
 * nenhum comando desta casa consegue conferir.
 */

/** `111.444.777-35` -> `11144477735`. Aceita o que o cliente colou. */
export function cardDigits(value: string): string {
  return value.replace(/\D+/g, '');
}

export function maskTaxId(value: string): string {
  const digits = cardDigits(value).slice(0, 11);
  const parts = [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)]
    .filter((part) => part.length > 0)
    .join('.');
  return digits.length > 9 ? `${parts}-${digits.slice(9)}` : parts;
}

/**
 * O CPF, com os dois dígitos verificadores.
 *
 * Não é rigor por rigor: o emissor confere o CPF contra o cartão, e um dígito
 * trocado volta como RECUSA — indistinguível, para o cliente, de "sem limite".
 * Conferir aqui transforma uma recusa misteriosa num campo vermelho com o
 * cursor dentro.
 *
 * Com o Mercado Pago há um segundo motivo, mais duro: o documento entra na
 * emissão do token (`identificationNumber`), e um CPF malformado derruba a
 * TOKENIZAÇÃO inteira — não a cobrança. O cliente veria "não foi possível
 * preparar o cartão" sem nenhuma pista de qual campo consertar.
 */
export function isValidTaxId(value: string): boolean {
  const digits = cardDigits(value);
  if (digits.length !== 11) return false;
  // `111.111.111-11` passa na conta dos verificadores e não é CPF de ninguém.
  if (/^(\d)\1{10}$/.test(digits)) return false;
  for (const size of [9, 10]) {
    let sum = 0;
    for (let index = 0; index < size; index += 1) {
      sum += (digits.charCodeAt(index) - 48) * (size + 1 - index);
    }
    const rest = (sum * 10) % 11 % 10;
    if (rest !== digits.charCodeAt(size) - 48) return false;
  }
  return true;
}

/**
 * Os NOMES-COMANDO do sandbox do Mercado Pago. No modo teste, o nome impresso
 * é o que decide o desfecho (APRO aprova, CONT pendura, FUND recusa por
 * saldo...), e a regra de "duas palavras" abaixo os recusava.
 *
 * POR QUE SEMPRE, e não só atrás de `ehAmbienteDeTeste`: aquela detecção lê o
 * prefixo `TEST-` da chave pública, e uma CONTA DE TESTE vinculada por OAuth
 * (test user do MP Developer) emite credenciais com cara de produção —
 * `APP_USR-...`. Em 27/08 a loja vinculou a conta de teste e o formulário
 * recusou `APRO` mesmo assim, matando o único jeito de exercitar o trilho.
 * O conjunto é FECHADO (8 códigos de 4 letras maiúsculas): nome real de
 * cliente nunca colide, um "ABCD" qualquer continua inválido, e em produção
 * um APRO digitado de propósito só rende uma recusa do provedor.
 */
const MP_TEST_HOLDER_NAMES = new Set([
  "APRO",
  "CONT",
  "OTHE",
  "CALL",
  "FUND",
  "SECU",
  "EXPI",
  "FORM",
]);

/** O nome impresso: duas palavras é o mínimo que um cartão traz. */
export function isValidHolder(value: string): boolean {
  const clean = value.trim().replace(/\s+/g, ' ');
  if (MP_TEST_HOLDER_NAMES.has(clean.toUpperCase())) return true;
  return clean.length >= 5 && clean.includes(' ');
}

/**
 * O E-MAIL DO PAGADOR — e esta função existe para proteger o pedido, não para
 * julgar o endereço.
 *
 * DELIBERADAMENTE FROUXA. A regra é: tem exatamente um `@`, tem algo antes,
 * tem um ponto depois com letra dos dois lados, e não tem espaço. Isso recusa
 * `joao`, `joao@`, `joao@casa` e `jo ao@casa.com` — que são os erros de digitação
 * reais — e ACEITA tudo que a norma aceita e a intuição estranha, de
 * `a+b@c.co` a domínios que ninguém desta casa conhece. Uma regex severa aqui
 * recusaria e-mail VÁLIDO de cliente pagante, e o cliente não tem como
 * argumentar com um campo vermelho.
 *
 * O MOTIVO DE CONFERIR ANTES DE SAIR DAQUI é que o servidor valida o campo com
 * `@IsEmail()`: um endereço malformado não vira "e-mail ignorado", vira 400 no
 * pedido INTEIRO — cartão já tokenizado e nenhuma tela que explique o quê. É a
 * mesma razão do CPF logo acima: transformar uma falha muda num campo vermelho
 * com o cursor dentro.
 *
 * O LIMITE DE 120 é o `@MaxLength(120)` do DTO. Está repetido aqui de propósito:
 * o corte tem de acontecer antes do envio, senão o pedido inteiro volta 400
 * por causa de um endereço colado com lixo no fim.
 */
export function isValidEmail(value: string): boolean {
  const clean = value.trim();
  if (clean.length === 0 || clean.length > 120) return false;
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(clean);
}

/**
 * OS DOIS CAMPOS QUE CONTINUAM SENDO NOSSOS.
 *
 * O nome mudou de `CardFields` para `CardHolderFields` junto com o conteúdo, e
 * não por gosto: `CardFields` prometia guardar o cartão, e um tipo que promete
 * isso é um tipo que alguém acrescenta `number` de volta sem sentir que mudou
 * de assunto. Este só sabe do TITULAR.
 */
export type CardHolderFields = {
  holder: string;
  taxId: string;
  /**
   * VAZIO É UM VALOR LEGÍTIMO, e é o único campo deste tipo em que isso vale.
   * Ver `holderFieldError`: string vazia passa, string preenchida tem de ser um
   * endereço. Quem ler `string` aqui e concluir "campo obrigatório como os
   * outros dois" vai escrever a validação errada.
   */
  email: string;
};

export type CardHolderField = keyof CardHolderFields;

export const EMPTY_CARD_HOLDER_FIELDS: CardHolderFields = Object.freeze({
  holder: '',
  taxId: '',
  email: '',
});

/**
 * O PRIMEIRO campo inválido, na ordem em que ele aparece na tela.
 *
 * Um só, e não a lista inteira, pela mesma razão do `submitBlock` do checkout:
 * pintar erros de uma vez faz o cliente reler o formulário todo, e o foco só
 * cabe em um lugar.
 *
 * O QUE ESTA FUNÇÃO NÃO CONSEGUE MAIS DIZER, e é bom que não consiga: se o
 * número ou a validade estão errados. Isso agora é conferido dentro dos iframes
 * do provedor, que pintam o próprio erro em português (ver o `locale` em
 * `createCardSdk`). Fingir aqui uma validação que não temos como fazer daria ao
 * checkout um "está tudo certo" que o SDK contradiz meio segundo depois.
 */
/**
 * A LOJA ESTA NO AMBIENTE DE TESTE DO PROVEDOR?
 *
 * O provedor prefixa a chave publica pelo ambiente (`TEST-` em teste,
 * `APP_USR-` em producao), e o produto inteiro ja deriva o ambiente dai —
 * `online-card-policy.ts` no servidor faz a mesma leitura, e o registry recusa
 * quando as duas metades da credencial discordam. Repetir a leitura aqui nao
 * inventa configuracao nova: le o mesmo byte que ja decide tudo.
 */
export function ehAmbienteDeTeste(publicKey: string): boolean {
  return publicKey.startsWith('TEST-');
}

export function holderFieldError(
  fields: CardHolderFields,
  publicKey = '',
): { field: CardHolderField; message: string } | null {
  /*
   * EM TESTE, O NOME NAO E UM NOME — E UM COMANDO.
   *
   * O provedor decide o desfecho do cartao de teste pelo que esta escrito no
   * campo do titular: `APRO` aprova, `FUND` recusa por limite, `CALL` manda
   * ligar para o banco, `OTHE` recusa generico. Sao quatro letras, sem
   * sobrenome — e a regra de producao logo abaixo exige duas palavras e cinco
   * caracteres.
   *
   * O RESULTADO ERA UM SANDBOX INUTILIZAVEL: a loja podia vincular uma conta de
   * teste, abrir o formulario, e nao conseguir exercitar UM cenario sequer,
   * porque a nossa propria validacao recusava todos os valores documentados. E
   * o pior tipo de trava, porque parece defeito do provedor.
   *
   * A regra de producao NAO afrouxa. Ela continua exigindo nome com sobrenome
   * em toda loja de verdade; o que muda e so o que acontece quando a credencial
   * diz, no proprio prefixo, que ali nao ha dinheiro nenhum em jogo. Em teste o
   * campo so nao pode estar VAZIO — o provedor precisa de alguma coisa para
   * ler.
   */
  if (ehAmbienteDeTeste(publicKey)) {
    if (fields.holder.trim().length === 0) {
      return { field: 'holder', message: tc.errorHolder };
    }
    if (!isValidTaxId(fields.taxId)) {
      return { field: 'taxId', message: tc.errorTaxId };
    }
    if (fields.email.trim() !== '' && !isValidEmail(fields.email)) {
      return { field: 'email', message: tc.errorEmail };
    }
    return null;
  }
  if (!isValidHolder(fields.holder)) {
    return { field: 'holder', message: tc.errorHolder };
  }
  if (!isValidTaxId(fields.taxId)) {
    return { field: 'taxId', message: tc.errorTaxId };
  }
  /*
   * O E-MAIL É O ÚLTIMO, e só é conferido se a pessoa digitou alguma coisa.
   *
   * Campo em branco NÃO é erro: é a escolha de não informar, e o pedido segue.
   * A ordem importa pelo mesmo motivo que a função devolve um erro só — o
   * último campo da tela é o último a reclamar, senão o foco pula para baixo
   * enquanto o nome lá em cima ainda está errado.
   */
  if (fields.email.trim() !== '' && !isValidEmail(fields.email)) {
    return { field: 'email', message: tc.errorEmail };
  }
  return null;
}

export type Installment = {
  count: number;
  /** Valor de CADA parcela, já arredondado para centavo. */
  amountCents: number;
  /** Soma das parcelas. Igual ao total: esta loja não repassa juros. */
  totalCents: number;
};

/**
 * AS PARCELAS QUE ESTA LOJA OFERECE PARA ESTE VALOR.
 *
 * Duas regras, e as duas são da filial e não do banco:
 *
 *   - o teto de parcelas (`maxInstallments`);
 *   - o piso por parcela (`minInstallmentCents`). Sem ele, um pedido de R$ 60
 *     apareceria como "12x de R$ 5,00" — o que custa à loja doze tarifas de
 *     antecipação para receber sessenta reais.
 *
 * NÃO HÁ JUROS. Toda parcela oferecida aqui soma exatamente o total, e é por
 * isso que `totalCents` existe no tipo: no dia em que a loja repassar juros, a
 * tela vai precisar mostrar o total DAQUELA opção, e um campo que não existe é
 * um número que alguém calcula na hora, errado. A sobra da divisão vai na
 * PRIMEIRA parcela, que é a convenção do mercado — e a única que não deixa o
 * cliente pagando um centavo a mais no fim.
 */
export function installmentPlan(
  totalCents: number,
  policy: Pick<OnlineCardPolicy, 'maxInstallments' | 'minInstallmentCents'>,
): Installment[] {
  const total = Math.max(0, Math.trunc(totalCents));
  const out: Installment[] = [];
  const max = Math.max(1, Math.trunc(policy.maxInstallments));
  const floor = Math.max(0, Math.trunc(policy.minInstallmentCents));
  for (let count = 1; count <= max; count += 1) {
    const base = Math.floor(total / count);
    // A vista nunca some, mesmo abaixo do piso: o piso governa o
    // PARCELAMENTO, e travar o pagamento inteiro por causa dele seria recusar
    // o pedido pequeno de uma loja que aceita cartão.
    if (count > 1 && (base < floor || base <= 0)) break;
    out.push({
      count,
      amountCents: count === 1 ? total : base,
      totalCents: total,
    });
  }
  return out;
}

/** A opção escolhida continua existindo depois de o total mudar? */
export function coerceInstallments(
  chosen: number,
  plan: readonly Installment[],
): number {
  return plan.some((option) => option.count === chosen) ? chosen : 1;
}
