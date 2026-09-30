/**
 * DICIONARIO DA CASCA DO APP (Loja App v5, onda 0 — 29/09/2026).
 *
 * `ta` = "textos do app". Frases do CHROME desenhado em
 * `docs/mockups/loja-app-v5/Loja App.dc.html`: as quatro abas da barra
 * inferior (Inicio, Pedidos, Cupons, Conta), a pilula de filial e o seletor
 * de filiais (D13), a faixa de fechado/abre-as, os avisos de rede e os textos
 * das transicoes entre telas (§1.1, §1.16 e §1.18 do plano 09-plan-v1).
 *
 * Registrado na onda 0. A onda 2 preenche o dicionario em
 * `dictionary-keys.mjs` para que as chaves ja saiam encurtadas no bundle
 * desde a primeira frase (o minificador encurta variaveis, nunca nomes de
 * propriedade) — as frases entram na onda 2a, com as telas que as usam.
 *
 * TOM E REGRAS: os mesmos de `strings.ts` — pt-BR, imperativo quando e acao,
 * erro nunca culpa o cliente e sempre diz COMO resolver, numero sempre com
 * unidade, nada de "Ops!" nem exclamacao enfeitando. `as const`: o tipo exato
 * e o que faz o renomeio de chaves provar que nenhuma referencia ficou para
 * tras.
 */
export const ta = {
  tabs: { home: "Cardápio", orders: "Pedidos", coupons: "Cupons", account: "Conta", label: "Navegação da loja", pending: "Indisponível no momento" },
  home: { here: "Você está em", branch: "Filial", account: "Sua conta", bag: "Ver sacola", schedule: "Agendar pedido", new: "Novo", popular: "Mais pedido", filters: "Filtrar cardápio", tablePending: "Mesa identificada. O pedido na mesa ainda não está disponível nesta versão.", tableClosed: "Esta mesa não tem uma sessão aberta.", search: (names: string) => `Buscar em ${names}…`, banner: (n: number, total: number) => `Banner ${n} de ${total}`, delivery: "Informe o endereço para consultar a entrega", pickup: "Retirada no balcão", deliveryFee: "Taxa de entrega", couponsPending: "A lista de cupons ainda não está disponível nesta versão.", accountPending: "A conta ainda não está disponível nesta versão.", screenPending: "Esta tela ainda não está disponível nesta versão.", returnMenu: "Ver cardápio" },
  branches: { title: "Escolha a filial", subtitle: "Cada filial tem seu cardápio e sua sacola.", nearby: "Usar minha localização", loading: "Carregando filiais…", error: "Não foi possível carregar as filiais. Tente novamente.", retry: "Tentar novamente", geoError: "Não foi possível consultar sua localização. Escolha uma filial na lista.", current: "Filial atual", open: "Aberta agora", closed: "Fechada agora", switched: (name: string) => `Você trocou da filial ${name}. Sua sacola anterior continua guardada lá.`, notice: "Ao trocar de filial, você abre uma nova sacola." },
  welcome: { title: "Boas-vindas", gift: "Presente de boas-vindas", off: "OFF", code: "Seu cupom", use: "Usar este cupom", later: "Agora não", copied: "Cupom selecionado. O desconto será conferido no fechamento.", minimum: (amount: string) => `Em pedidos a partir de ${amount}`, first: "Válido no primeiro pedido", ends: (date: string) => `Válido até ${date}` },
  loyalty: { earn: (n: number) => `Cada R$ 1 vira ${n} ${n === 1 ? "ponto" : "pontos"}`, login: "Entrar no clube" },
  orders: { title: "Seus pedidos", device: "Pedidos guardados neste aparelho", empty: "Você ainda não tem pedidos guardados nesta filial." },
  notice: { close: "Fechar aviso" },
  banners: { label: "Destaques da loja", pause: "Pausar banners", resume: "Retomar banners", offer: "Ver oferta" },
  table: { loading: "Identificando a mesa…", unavailable: "Não foi possível identificar esta mesa. Tente novamente ou peça ajuda à loja.", disabled: "O pedido na mesa está indisponível nesta filial.", retry: "Tentar novamente",mode:"Na mesa",hint:"Leia o QR code da mesa para enviar seu pedido.",ready:"Seu pedido pode ser enviado a esta mesa.",changed:"O QR lido pertence a outro atendimento. Mantivemos o comprovante do envio anterior.",proofRequired:"Leia novamente o QR desta mesa para conferir o envio anterior.",waiting:"O envio anterior ainda está em andamento. Confira novamente em alguns instantes.",absent:"A confirmação ainda não foi encontrada. Você pode conferir novamente ou repetir o mesmo pedido.",credit:"Crédito",debit:"Débito" },
  benefits: { freeDelivery: (amount: string) => `Entrega grátis acima de ${amount} nesta filial` },
} as const;
