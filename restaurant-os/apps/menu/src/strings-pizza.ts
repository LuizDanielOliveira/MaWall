/**
 * AS FRASES DA PIZZA (Loja publica 2.0, 17/11/2026): pergunta inicial,
 * montador com palco, ficha do sabor. Mesma forma de `tp` (strings-catalog.ts):
 * objeto literal lido so por `.chave`, nunca por colchete — pronto para entrar
 * em `DICTIONARIES` (dictionary-keys.mjs) e ter as chaves encurtadas no build.
 */
export const tz = {
  choose: {
    title: 'Como você quer a pizza?', kind: (kind: string) => `Pizza ${kind}`, hint: 'Dá para mudar depois, sem perder nada.',
    one: '1 sabor', oneHint: 'Uma pizza, um sabor.', half: 'Meio a meio', halfHint: 'Dois sabores, uma pizza.',
    halfTag: 'paga só a mais cara', from: (value: string) => `a partir de ${value}`,
    broto: 'Prefiro a broto', brotoHint: (value: string) => `1 sabor · a partir de ${value}`,
    count: (n: number) => `${n} ${n === 1 ? 'sabor' : 'sabores'} hoje`,
  },
  stage: {
    subtitle: 'Monte do seu jeito', small: 'Broto', large: 'Grande', one: '1 sabor', half: 'Meio a meio',
    title: 'Sua pizza', kindLabel: 'Tipo de pizza', slices: (count: number) => `${count} fatias`,
    sizeLabel: 'Tamanho', modeLabel: 'Quantos sabores', onlyOne: 'Broto é de 1 sabor',
    change: 'Trocar', first: '1ª', second: '2ª', firstHalf: '1ª metade', secondHalf: '2ª metade', yourFlavor: 'Seu sabor',
    pickBelow: 'Escolha abaixo', tapToPick: 'Toque para escolher', remove: (name: string) => `Tirar ${name}`,
    chooseHalf: (half: string) => `Escolher a ${half}`,
  },
  rule: {
    paysBefore: 'Paga só a ', paysAfter: ', a metade mais cara.', tie: 'As duas metades custam o mesmo.',
    half: 'Meio a meio: vale o preço da metade mais cara.', one: 'Pizza inteira de 1 sabor.', small: 'Broto é de 1 sabor.',
  },
  tabs: { label: 'Monte a pizza', flavors: 'Sabores', crust: 'Borda', twoHalves: '2 metades', oneFlavor: '1 sabor', choose: 'Escolher', optional: 'Opcional' },
  list: {
    search: (n: number) => `Buscar entre ${n} sabores`, searchLabel: 'Buscar sabor ou ingrediente',
    classic: 'Clássicas', house: 'Da casa', special: 'Especiais',
    count: (n: number) => `${n} ${n === 1 ? 'sabor' : 'sabores'}`, range: (a: string, b: string) => `de ${a} a ${b}`,
    none: (query: string) => `Nenhum sabor com “${query}”.`, soldOut: 'Esgotado',
    off: (n: number) => `Esgotados hoje (${n})`, show: 'Ver', hide: 'Esconder',
    info: (name: string) => `Ver ingredientes de ${name}`,
  },
  crust: { hint: 'A borda aparece no disco. Vem “Sem borda”; toque para rechear.', none: 'Sem borda', free: 'Grátis', plus: (value: string) => `+ ${value}` },
  account: {
    title: 'Sua conta', pizza: (size: string) => (size ? `Pizza ${size}` : 'Pizza'), worth: (name: string) => `vale ${name}`,
    otherHalf: (name: string) => `${name} na outra metade`, noCost: 'sem custo', free: 'grátis', extras: 'Outras escolhas', total: 'Total',
    large: 'grande', small: 'broto',
  },
  cta: {
    firstHalf: 'Escolha a 1ª metade', flavor: 'Escolha o sabor', secondHalf: 'Escolha a 2ª metade', pending: (group: string) => `Escolher: ${group}`,
    add: 'Adicionar à sacola', update: 'Atualizar item', onlyOne: (name: string) => `Quero só ${name}, 1 sabor`,
    checkCrust: 'Agora é só conferir a borda, ou adicionar direto.', ready: 'Pronta! Toque para adicionar.',
  },
  invite: {
    call: 'Chamar alguém para a 2ª metade', callShort: 'Chamar alguém', waiting: 'Esperando a 2ª metade chegar', title: 'Meio a meio a dois',
    bodyLead: 'Você já escolheu ', bodyTail: '. Mande o link: a outra pessoa escolhe a 2ª metade no celular dela e a pizza aparece pronta aqui.',
    creating: 'Criando o link…', copy: 'Copiar link', copied: 'Copiado', whatsapp: 'Enviar no WhatsApp', valid: 'O link vale por 30 minutos.',
    failed: 'Não deu para criar o link agora.', retry: 'Tentar de novo',
    message: (store: string, first: string, link: string) => `Vamos dividir uma pizza da ${store}? Eu já escolhi ${first}. Escolhe a sua metade aqui: ${link}`,
    arrived: (name: string) => `A 2ª metade chegou: ${name}.`,
    guestTitle: 'Escolha a sua metade', guestSub: (first: string) => `A 1ª metade já é ${first}.`,
    guestSend: 'Enviar minha metade', guestSending: 'Enviando…',
    guestDone: 'Pronto! Sua metade chegou.', guestDoneHint: 'Ela já apareceu para quem está pedindo. Pode fechar esta página.',
    guestExpired: 'Este convite venceu.', guestExpiredHint: 'Mande a pizza montada de volta pelo WhatsApp: quem está pedindo abre o link e ela aparece pronta.',
    guestFailed: 'Não deu para enviar agora. Tente de novo ou mande pelo WhatsApp.',
    guestBack: 'Mandar pelo WhatsApp', guestMenu: 'Ver o cardápio',
    opening: 'Abrindo o convite…', gone: 'Este convite venceu', goneHint: 'O link vale por 30 minutos. Peça um novo para quem está montando a pizza.',
    guestBackMessage: (first: string, second: string, link: string) => `Minha metade é ${second}! A pizza ${first} + ${second} está montada aqui: ${link}`,
  },
  sheet: {
    price: (value: string, size: string) => `${value} a pizza ${size}`, made: 'Do que é feita',
    putIn: (half: string) => `Colocar na ${half}`, pick: 'Escolher este sabor', soldOut: 'Esgotado hoje',
  },
  flavor: {
    badge: 'Pizza · 1 sabor', badgeKind: (kind: string) => `Pizza ${kind} · 1 sabor`, made: 'Do que é feita', tapHint: 'Não gosta de algum? Toque na palavra para tirar.',
    kitchen: 'A cozinha recebe: ', without: (word: string) => `Sem ${word}`,
    size: 'Tamanho', crust: 'Borda', ready: 'Pronto', add: 'Adicionar',
    split: 'Dividir com outro sabor', splitHint: (name: string) => `Meio a meio: ${name} numa metade`,
    missing: 'Este sabor não está mais no cardápio.',
  },
};
