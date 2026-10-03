/** Copy used only by lazy account/entry surfaces. Phone entry is device-local. */
export const tu = {
  profile: {
    title: 'Seus dados', device: 'Neste aparelho', guest: 'Sua conta',
    intro: 'Esta loja ainda não oferece conta online. Você pode pedir como visitante e salvar seus dados neste aparelho.',
    entry: 'Preencher meus dados', edit: 'Editar dados neste aparelho', name: 'Seu nome', nameHint: 'Como você quer ser chamado',
    phone: 'Celular', invalidPhone: 'Informe um celular com DDD e 11 dígitos.',
    save: 'Salvar', cancel: 'Cancelar', saved: 'Perfil atualizado neste aparelho.',
    local: 'Seu telefone fica neste aparelho. Ele não recupera contas de outros celulares.',
    remember: 'Lembrar meus dados neste aparelho por 30 dias',
    memory: 'Sem marcar esta opção, seus dados ficam apenas nesta aba.',
    remove: 'Apagar meus dados deste aparelho', removeTitle: 'Apagar dados salvos?',
    removeBody: 'O perfil, os endereços e o histórico salvo serão apagados. Pedidos em andamento e os dados necessários para recuperar o envio permanecem disponíveis.',
    removed: 'Perfil, endereços e histórico salvo apagados.', erase: 'Apagar dados',
    logout: 'Sair deste perfil', back: 'Voltar',
  },
  login: {
    title: 'Facilite seu próximo pedido', question: 'Qual seu celular?',
    subtitle: 'Preencha seus dados neste aparelho para facilitar o pedido. Esta loja ainda não oferece conta online.', enter: 'Salvar neste aparelho', guest: 'Continuar sem perfil',
    device: 'Perfil neste aparelho', address: 'Endereços salvos neste aparelho', history: 'Histórico e pedir de novo neste aparelho',
    privacy: 'Seus dados e privacidade', changed: 'Usar outro telefone?',
    changedBody: 'Os dados de perfil e endereços deste aparelho serão substituídos. Digitar um número não recupera uma conta existente.',
    changedConfirm: 'Usar este telefone',
    // "Não deu para…", e nao "Não abrimos…": em pt-BR a primeira pessoa soa
    // como recusa deliberada da loja, e e uma falha (revisao de UX da R3, m8;
    // a mesma troca nas falhas da entrada, do Clube e do cartao salvo).
    unavailable: 'Conta indisponível', unavailableBody: 'Não deu para abrir a conta agora. Tente de novo em instantes.',
    backToBag: 'Voltar para a sacola',
  },
  addresses: {
    title: 'Meus endereços', empty: 'Você ainda não salvou um endereço neste aparelho.',
    subtitle: 'Até 3 endereços. A taxa de entrega é consultada de novo a cada pedido.',
    add: 'Novo endereço', edit: 'Editar endereço', label: 'Nome do endereço', labelHint: 'Casa, Trabalho…',
    postal: 'CEP', number: 'Número', noNumber: 'Sem número', complement: 'Complemento', reference: 'Referência',
    incomplete: 'Informe um nome, um CEP com 8 dígitos e o número, ou marque sem número.',
    full: 'Você já tem 3 endereços. Remova um para salvar outro.',
    saved: 'Endereço salvo neste aparelho.', use: 'Usar neste pedido',
    removeLabel: (label: string) => `Remover endereço ${label}`, editLabel: (label: string) => `Editar endereço ${label}`,
    postalLabel: (postal: string, number: string) => `CEP ${postal.slice(0, 5)}-${postal.slice(5)} · ${number}`,
    unavailable: 'A entrega não está disponível nesta filial.',
  },
  options: {
    payment: 'Formas de pagamento', paymentHint: 'Escolha a cada pedido', paymentBody: 'Veja as formas disponíveis e confirme o pagamento no checkout. Dados de cartão não são guardados neste perfil.',
    checkout: 'Ir para o checkout', emptyCart: 'Adicione um produto à sacola para escolher o pagamento.',
    notifications: 'Avisos da loja', notificationsHint: 'Neste navegador', notificationBody: 'Mostrar avisos enquanto a loja estiver aberta neste navegador.',
    noPush: 'Esta opção não envia SMS e não ativa notificações com a loja fechada.',
    branch: 'Filial preferida', branchHint: 'Escolha sua filial', preferred: 'Preferida', branchSaved: 'Filial preferida atualizada neste aparelho.',
    branchBody: 'Salve sua preferência. O link aberto continua na filial indicada no endereço.', help: 'Ajuda e contato', helpHint: 'Fale com a loja',
    contactUnavailable: 'Esta filial ainda não publicou um telefone de contato.', call: 'Ligar para a loja',
    privacy: 'Privacidade', privacyHint: 'Uso e controle dos seus dados',
  },
} as const;
