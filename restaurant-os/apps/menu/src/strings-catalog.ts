/**
 * DICIONARIO DAS TELAS DO CATALOGO (Loja App v5, onda 0 — 29/09/2026).
 *
 * `tp` = "textos de produto". Frases das telas que VENDEM: Home nas variantes
 * capa/promo (banners, stories, colecoes, selo "novo", "a partir de"), pagina
 * e folha do produto, montador meio a meio (`builderKind`, `pricingMode`
 * MAX_OF_SELECTED — D6) e a sacola como tela (`/sacola`, D31) — §1.2 a §1.4
 * e §1.18 do plano 09-plan-v1. O que ja existe em `strings.ts` (`t.cart`,
 * `t.menu`) continua la; aqui entra so o que a v5 acrescenta.
 *
 * NASCE VAZIO DE PROPOSITO. A onda 0 registra o dicionario em
 * `dictionary-keys.mjs` para que as chaves ja saiam encurtadas no bundle
 * desde a primeira frase — as frases entram na onda 2a/2b, com as telas.
 *
 * TOM E REGRAS: os mesmos de `strings.ts` — pt-BR, imperativo quando e acao,
 * erro nunca culpa o cliente e sempre diz COMO resolver, numero sempre com
 * unidade. `as const`: o tipo exato e o que faz o renomeio de chaves provar
 * que nenhuma referencia ficou para tras.
 */
export const tp = {
  product: {
    loading: 'Carregando produto…', missing: 'Este produto não está no cardápio desta filial.',
    back: 'Voltar ao cardápio', add: 'Adicionar', update: 'Atualizar', note: 'Alguma observação?',
    noteHint: 'Ex.: sem cebola, bem passado…', noteLength: (n: number) => `${n}/280 caracteres`,
    required: 'Obrigatório', ready: 'Pronto', optional: 'Opcional', none: 'Sem adicional',
    unavailable: 'Indisponível', noExtra: 'Sem acréscimo', choose: 'Complete as escolhas obrigatórias para adicionar.',
    minutes: (n: number) => `${n} min`, from: 'A partir de ', selected: (n: number, max: number) => max > 0 ? `${n}/${max}` : `${n} escolhidas`,
  },
  builder: {
    title: (name: string) => /^monte\b/i.test(name.trim()) ? name : `Monte ${name}`, subtitle: 'Meio a meio · vale o preço da metade mais cara',
    halves: 'Escolha as metades', first: '1ª metade', second: '2ª metade',
    emptyHint: 'Escolha as metades para montar seu pedido.', oneHint: (name: string) => `Inteira de ${name} — ou escolha a 2ª metade`,
    twoHint: (a: string, b: string) => `${a} + ${b}`, replacement: 'Ao escolher uma terceira opção, ela substitui a 2ª metade.',
    preservedNote: 'A observação e a quantidade desta linha serão mantidas.',
  },
  cart: {
    title: 'Sua sacola', count: (n: number) => `${n} ${n === 1 ? 'item' : 'itens'}`,
    empty: 'Sua sacola está vazia', emptyHint: 'Escolha algo do cardápio para começar.',
    popular: (name: string) => `Que tal começar por ${name}?`, browse: 'Ver cardápio', more: 'Adicionar mais itens',
    edit: 'Editar', removed: (name: string) => `${name} removido da sacola.`, undo: 'Desfazer',
    upsell: 'Peça também', upsellHint: 'Combina com seu pedido', addNamed: (name: string) => `Adicionar ${name}`,
    subtotal: 'Subtotal', coupon: 'Cupom', total: 'Total', continue: 'Continuar',
    freeDelivery: (value: string) => `Faltam ${value} para atingir o valor da entrega grátis.`,
    freePending: 'Valor atingido. Confirme o endereço para verificar a entrega grátis.',
    freeConfirmed: 'Entrega grátis confirmada nesta cotação.',
    freeTitle: 'Entrega grátis', points: (n: number, name: string) => `Estimativa: ${n} pontos no ${name}`,
    loginPoints: 'Entre na sua conta verificada para ganhar pontos.',
    minimum: (value: string) => `Faltam ${value} para o pedido mínimo.`,
    maximum: 'O pedido ultrapassa o limite desta filial. Ajuste a sacola para continuar.',
    closed: 'Esta filial não está recebendo pedidos agora.',
    address: 'Endereço de entrega', chooseAddress: 'Escolher endereço', newAddress: 'Novo endereço',
    addressConfirm: 'Selecione um endereço salvo para conferir os dados e calcular a entrega novamente.',
    postalCode: 'CEP',
  },
  coupon: {
    add: 'Adicionar cupom', code: 'Código do cupom', apply: 'Aplicar', applying: 'Conferindo…', remove: 'Remover',
    applied: (code: string) => `${code} aplicado`, discount: (value: string) => `Desconto de ${value}`,
    count: (n: number) => `${n} ${n === 1 ? 'cupom disponível' : 'cupons disponíveis'} nesta filial`,
    list: 'Ver cupons desta filial', refused: 'Não foi possível aplicar este cupom ao pedido atual. Confira o código e tente novamente.',
    removalFailed: 'Não foi possível remover o cupom. Tente novamente.',
    addressFirst: 'Confirme o endereço de entrega antes de conferir o cupom.',
  },
} as const;
