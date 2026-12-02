/*
 * OS DADOS DO ESPELHO: o recorte do cardapio que a loja publica mostra, ja
 * montado pelas regras do servidor (`espelho-vitrine.ts`). O celular so
 * desenha; quem decide preco, ordem e esgotado e a vitrine.
 * Comentario sem acento (catraca de i18n).
 */

export type EspelhoProduto = {
  id: string;
  nome: string;
  descricao: string | null;
  fotoUrl: string | null;
  /** Preco-base do cadastro. */
  precoCents: number;
  /** O "a partir de" do servidor (`priceFromCents`); igual ao base quando nao ha diferenca. */
  aPartirDeCents?: number | null;
  /** O riscado que a loja mostra (so quando maior que o preco do cartao). */
  antesCents?: number | null;
  /** A loja deixa pedir? Falso = "Esgotado" no cartao. */
  vendendo: boolean;
  etiquetas: readonly string[];
  categoriaId: string | null;
  /** Selo "Novo" (criado dentro da janela da filial e o selo nao virou papel de parede). */
  novo?: boolean;
  /** Pizza montavel (HALF_AND_HALF): na loja ela sai da grade e vira o trilho de sabores. */
  montador?: boolean;
};

/** Um sabor do trilho de pizza da loja (`PizzaFlavor`). */
export type EspelhoSabor = {
  opcaoId: string;
  nome: string;
  fotoUrl: string | null;
  /** "a partir de": o preco da broto quando ela existe; senao o da pizza no menor tamanho. */
  aPartirDeCents: number;
  aVenda: boolean;
};

/** O trilho de sabores de uma pizza montavel e do par broto (`PizzaRail`). */
export type EspelhoTrilho = {
  montadorId: string;
  grupoId: string;
  brotoId: string | null;
  sabores: EspelhoSabor[];
  /** O grupo aceita duas metades (meio a meio). */
  metades: boolean;
  /** O montador esta a venda (o "Monte sua pizza" so aparece assim). */
  montadorAVenda: boolean;
};

export type EspelhoCategoria = {
  id: string;
  nome: string;
  nota?: string | null;
  destaque?: boolean;
  /** Aparece na loja que o espelho mostra. */
  naLoja: boolean;
};

export type EspelhoOpcao = {
  id: string;
  nome: string;
  descricao: string | null;
  fotoUrl: string | null;
  precoCents: number;
  /** Multiplicador do tamanho sobre o sabor (pontos-base; 10000 = 1x). */
  bps?: number;
  ativa: boolean;
};

export type EspelhoGrupo = {
  id: string;
  nome: string;
  /** A descricao do grupo, que a loja usa como dica quando a escolha e unica. */
  descricao?: string | null;
  papel: "STANDARD" | "HALVES" | "SIZE";
  /** Como o grupo cobra: soma das escolhas ou so a mais cara (meio a meio). */
  cobranca?: "ADDITIVE" | "MAX_OF_SELECTED";
  /** Obrigatorio como a loja le: marcado como obrigatorio OU minimo acima de zero. */
  obrigatorio: boolean;
  min: number;
  max: number;
  opcoes: readonly EspelhoOpcao[];
};
