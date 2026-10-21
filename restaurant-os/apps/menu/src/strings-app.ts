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
  home: { here: "Você está em", branch: "Filial", bag: "Ver sacola", new: "Novo", popular: "Mais pedido", filters: "Filtrar cardápio", tableClosed: "Peça à equipe para abrir a mesa.", search: (names: string) => `Buscar em ${names}…`, banner: (n: number, total: number) => `Banner ${n} de ${total}`, delivery: "Informe o endereço para consultar a entrega", pickup: "Retirada no balcão", deliveryFee: "Taxa de entrega" },
  branches: { title: "Escolha a filial", subtitle: "Cada filial tem seu cardápio e sua sacola.", nearby: "Usar minha localização", loading: "Carregando filiais…", error: "Não foi possível carregar as filiais. Tente novamente.", retry: "Tentar novamente", geoError: "Não achamos sua localização. Escolha uma filial na lista.", current: "Filial atual", open: "Aberta agora", closed: "Fechada agora", switched: (name: string) => `Você trocou da filial ${name}. Sua sacola anterior continua guardada lá.`, notice: "Ao trocar de filial, você abre uma nova sacola." },
  welcome: { title: "Boas-vindas", gift: "Presente de boas-vindas", off: "OFF", code: "Seu cupom", use: "Usar este cupom", later: "Agora não", copied: "Cupom selecionado. O desconto será conferido no fechamento.", minimumShort: (amount: string) => `mínimo ${amount}`, first: "1º pedido", endsShort: (date: string) => `até ${date}` },
  loyalty: { earn: (n: number) => `Cada R$ 1 vira ${n} ${n === 1 ? "ponto" : "pontos"}` },
  notice: { close: "Fechar aviso" },
  banners: { label: "Destaques da loja", offer: "Ver oferta" },
  /*
   * A MESA QUE NAO FOI ACHADA, EM DUAS LINHAS (pedido do dono, 03/10/2026, com
   * a captura a 390 px): "Não foi possível identificar esta mesa. Tente
   * novamente ou peça ajuda à loja." dava tres linhas num aviso bege, com o
   * "Tentar novamente" espremido numa pilula de duas linhas. A home mostra a
   * manchete (`missing`) em negrito e a saida (`missingHint`) na mesma frase;
   * o fechamento da mesa usa a frase inteira (`unavailable`).
   */
  table: { loading: "Identificando a mesa…", missing: "Não achamos esta mesa.", missingHint: "Leia o QR de novo ou chame a equipe.", unavailable: "Não achamos esta mesa. Leia o QR de novo ou chame a equipe.", disabled: "Esta filial não aceita pedido na mesa.", retry: "Tentar novamente",mode:"Na mesa",hint:"Leia o QR code da mesa para pedir.",ready:"Seu pedido pode ser enviado a esta mesa.",changed:"Este QR é de outro atendimento. Guardamos o comprovante anterior.",closed:"Esta mesa foi encerrada. Chame a equipe para abrir um novo atendimento.",reopened:"Esta mesa começou um novo atendimento. Leia o QR da mesa de novo para pedir.",proofRequired:"Leia novamente o QR desta mesa para conferir o envio anterior.",waiting:"O envio anterior ainda está em andamento. Confira em instantes.",absent:"Não achamos a confirmação. Confira de novo ou repita o pedido.",account:"Confirme a conta ou siga como visitante.",credit:"Crédito",debit:"Débito" },
  /*
   * A CONTA QUE NAO VOLTOU e o endereco da conta (R3, m20): estas frases
   * moravam soltas no App, fora do dicionario — invisiveis para quem revisa o
   * tom e com o nome inteiro de cada chave longe do encurtador.
   */
  session: { expired: "Sua sessão expirou", unavailable: "Não conseguimos restaurar sua conta agora", required: "Confirme sua conta para pagar. Sacola e endereço continuam aqui.", optional: "Entre para guardar o pedido no histórico ou siga como visitante.", login: "Entrar na conta", retry: "Tentar novamente", visitor: "Continuar como visitante", addressSaveFailed: "Não deu para salvar o endereço na conta, mas ele vale para este pedido.", addressOpenFailed: "Não foi possível abrir o endereço. Tente novamente." },
  benefits: { freeDelivery: (amount: string) => `Entrega grátis acima de ${amount} nesta filial` },
  /*
   * POR QUE O CUPOM NAO VALEU (02/10/2026). So aparece para a conta dona do
   * pedido — o servidor so declara motivo para ela (ver `QuotedCoupon.reason`).
   * Sem motivo, a frase generica: o anonimo continua sem oraculo. Mora em `ta`
   * porque a casca anuncia a recusa na regiao viva, e as telas de sacola,
   * checkout e cupons leem a mesma frase daqui.
   *
   * "esta conta OU este telefone" (revisao da onda R0, 02/10/2026): no envio, a
   * conta por senha confere tambem o telefone DIGITADO, que pode ter pedido de
   * outro aparelho. "sua conta" acusava uma conta recem-criada de ja ter pedido.
   */
  coupon: { first: "Só no 1º pedido — esta conta ou este telefone já fez pedido aqui", limit: "Você já usou este cupom o máximo de vezes", minimum: "Falta valor em itens para este cupom valer", minimumAmount: (amount: string) => `Faltam ${amount} em itens para este cupom valer`, generic: "Confira o código com a loja: pode ter vencido ou não valer aqui.", refused: (code: string, why: string) => `Cupom ${code} não aplicado. ${why}`, applied: (code: string, amount: string) => `Cupom ${code} aplicado. Desconto de ${amount}.`, pending: "Conferindo o cupom. Aguarde e toque em Fazer pedido.", stale: "Cupom conferido de novo. Confira o total e toque em Fazer pedido.", unavailable: (code: string) => `O cupom ${code} não está mais disponível nesta loja.`, tableDropped: (code: string) => `Cupom ${code} retirado: o pedido na mesa não aceita cupom.` },
} as const;
