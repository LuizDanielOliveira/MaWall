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

/** O nome impresso: duas palavras é o mínimo que um cartão traz. */
export function isValidHolder(value: string): boolean {
  const clean = value.trim().replace(/\s+/g, ' ');
  return clean.length >= 5 && clean.includes(' ');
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
};

export type CardHolderField = keyof CardHolderFields;

export const EMPTY_CARD_HOLDER_FIELDS: CardHolderFields = Object.freeze({
  holder: '',
  taxId: '',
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
export function holderFieldError(
  fields: CardHolderFields,
): { field: CardHolderField; message: string } | null {
  if (!isValidHolder(fields.holder)) {
    return { field: 'holder', message: tc.errorHolder };
  }
  if (!isValidTaxId(fields.taxId)) {
    return { field: 'taxId', message: tc.errorTaxId };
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
