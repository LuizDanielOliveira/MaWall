import type { Coordinate } from '../api';

/**
 * Rascunho do endereco.
 *
 * Vive no App e sobrevive ao envio do pedido: quem pede duas vezes na mesma
 * noite nao redigita o CEP. O que NAO sobrevive e a cotacao — taxa e distancia
 * sao congeladas por token e precisam ser refeitas.
 *
 * POR QUE ESTE ARQUIVO EXISTE, e nao mora em `screens/AddressStep.tsx` como
 * antes: `EMPTY_ADDRESS_FORM` e um VALOR, e o `App` o usa para montar o estado
 * inicial. Enquanto ele vinha de dentro da tela, um `import()` dinamico da tela
 * nao adiantava nada — o import estatico do valor arrastava as 982 linhas do
 * `AddressStep` (e, por tabela, o `CheckoutScreen`, de quem ele importa
 * `BlockedArrow`) para o pacote de entrada.
 *
 * Tipo nao custa byte nenhum em runtime; o objeto congelado custa quase nada.
 * Separa-los e o que permite o cardapio abrir sem baixar o fechamento.
 */
export type AddressForm = {
  postalCode: string;
  number: string;
  withoutNumber: boolean;
  complement: string;
  reference: string;
  pin: Coordinate | null;
  gps: (Coordinate & { accuracyMeters: number }) | null;
};

export const EMPTY_ADDRESS_FORM: AddressForm = {
  postalCode: '',
  number: '',
  withoutNumber: false,
  complement: '',
  reference: '',
  pin: null,
  gps: null,
};
