/*
 * Parte "managerApproval" do catálogo pt-BR: a caixa em que o gerente confirma
 * um ajuste no aparelho do caixa (11/11/2026). Fora do núcleo e fora de
 * `LOCALE_PARTS`: chega com a própria caixa (`components/manager-approval`),
 * nos Ajustes do novo pedido e na tela da Conta. Mensagens de até 2 linhas.
 */
const ptBRManagerApproval = {
  managerApproval: {
    region: "Confirmação do gerente",
    whatDiscount: "Desconto de {{amount}} · {{why}}",
    whatFee: "Taxa de entrega: {{amount}} (era {{was}})",
    whatService: "Serviço: {{pct}}%",
    hint: "O gerente confirma com o código do app.",
    youChip: "Você",
    hintSelf: "Digite o código do seu app.",
    codePlaceholderSelf: "Seu código",
    codeAriaSelf: "O código de 6 números do seu app",
    errCodeSelf: "Código não confere. Confira o código do seu app.",
    errSelfLockedFor: "Seu acesso travou por códigos errados: tente em {{minutes}} min.",
    errSelfThrottle: "Muitos códigos em um minuto. Espere um pouco e digite de novo.",
    errNoMfaSelf: "Você não tem o app de código. Cadastre em Configurações › Minha segurança.",
    errLockedDaily: "Aprovações deste gerente travadas por segurança. Ele destrava entrando na conta dele.",
    who: "Quem confirma",
    codePlaceholder: "Código",
    codeAria: "Código de 6 números de {{name}}",
    cancel: "Cancelar",
    confirm: "Confirmar",
    loading: "Buscando os gerentes…",
    noneFound: "Ninguém nesta loja tem o app de código.",
    noneWhere: "Cadastre o app de código em Configurações › Minha segurança.",
    back: "Voltar",
    retry: "Tentar de novo",
    errDigits: "O código tem 6 números (o do app do gerente).",
    errCode: "Código não confere. Peça um código novo ao gerente.",
    errUsed: "Esse código já foi usado. Espere o próximo aparecer no app.",
    errBusy: "Outra aprovação deste gerente está em andamento. Tente de novo.",
    errLocked: "Aprovações travadas por um tempo. Tente daqui a pouco.",
    errLockedFor: "Aprovações travadas para {{name}}: tente em {{minutes}} min.",
    errLacks: "{{name}} não pode aprovar desconto.",
    errLacksFee: "{{name}} não pode aprovar a taxa.",
    errLacksService: "{{name}} não pode aprovar o serviço.",
    errNoMfa: "{{name}} não tem o app cadastrado.",
    errGone: "Esse gerente não está mais nesta loja.",
    errNetwork: "Sem conexão com o servidor. Tente de novo.",
    errRefused: "O servidor recusou a confirmação. Tente de novo.",
    errAmount: "Valor fora do que o gerente pode aprovar. Confira o ajuste.",
    errAction: "O servidor não reconheceu este ajuste. Atualize a tela.",
    errBranch: "Escolha a filial antes de pedir o gerente.",
    errUnavailable: "Aprovação do gerente fora do ar. Tente daqui a pouco.",
  },
} as const;

export default ptBRManagerApproval;
