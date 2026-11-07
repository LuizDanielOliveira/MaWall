const panel = (
  title: string,
  question: string,
  where: string,
  what: string,
  impact: string,
) => ({ title, question, where, what, impact });
const home = (title: string, description: string) => ({ title, description });
const inicio = (question: string) => ({
  inicio: { label: "Início", question },
});

export default {
  common: {
    atBranch: "Na filial agora",
    reviewTitle: "Escolha o que ajustar",
    fieldCount_one: "{{count}} ajuste",
    fieldCount_other: "{{count}} ajustes",
    on: "Ligado",
    off: "Desligado",
    empty: "Não informado",
    how: "Altere os campos desta tarefa e confira o resumo. Salvar aplica somente esta tarefa; Descartar devolve seus valores anteriores.",
    currentValue: "Na filial agora: {{value}}",
    saveTask: "Salvar ajustes",
    scopeSave:
      "Os ajustes valem para esta filial. Rascunhos de outras tarefas continuam guardados e não entram neste salvamento.",
    conflict:
      "Esses ajustes foram alterados por outra pessoa desde que você começou. Seu rascunho foi preservado. Confira os novos valores antes de salvar por cima ou descarte sua edição.",
    deviceValue: "Impressoras e aparelho",
    deviceSave: "O pareamento e as rotas são salvos nos próprios controles.",
    previewDraft: "Rascunho · ainda não aplicado",
    previewSaved: "Configuração lida da filial",
    unread: "Aguarde a leitura para conferir os valores.",
    scenario: {
      exampleBill: "Conta de exemplo",
      items: "Itens do pedido",
      service: "Serviço · {{percent}}%",
      total: "Total ilustrativo",
      disclaimer:
        "Ilustração dos ajustes desta filial. Não representa uma operação real.",
      financial: "Como a conta é organizada",
      cash: "Do início ao fechamento do caixa",
      stock: "Disponibilidade e reposição",
      orders: "O caminho do pedido",
      production: "O ritmo da produção",
      reservations: "A janela da reserva",
      tables: "A próxima ocupação da mesa",
      map: "Um exemplo do seu salão",
      print: "Cada impressão no destino certo",
      security: "Proteção e avisos da operação",
      steps: {
        financial: ["Pedido", "Serviço", "Recebimento"],
        cash: ["Abertura", "Movimento", "Fechamento"],
        stock: ["Entrada", "Consumo", "Reposição"],
        orders: ["Enviado", "Em preparo", "Entregue"],
        production: ["Recebido", "Em preparo", "Pronto"],
        reservations: ["Agendada", "Chegada", "Encerrada"],
        print: ["Pedido", "Fila", "Papel"],
        security: ["Identificar", "Autorizar", "Avisar"],
      },
    },
  },
  financial: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Regras da conta",
    home: home(
      "Como a conta pode ser ajustada?",
      "Confira serviço, descontos, cortesias e recebimentos. Cada tarefa reúne as decisões que precisam funcionar juntas.",
    ),
    areas: inicio("Como a conta pode ser ajustada?"),
    panels: {
      service: panel(
        "Taxa de serviço",
        "Qual percentual de serviço usar?",
        "Vale nas contas desta filial, conforme o fluxo de cobrança.",
        "Define o percentual padrão da taxa de serviço, de 0% a 100%. Zero deixa a taxa sem valor.",
        "O percentual muda a cobrança de serviço. Confira a política da casa antes de aplicá-lo; não altera preços dos produtos.",
      ),
      discounts: panel(
        "Descontos",
        "Quando a equipe pode dar desconto?",
        "Vale nas ações de desconto das contas desta filial.",
        "Permita ou bloqueie descontos, defina o limite percentual padrão e escolha se o motivo deve ser preenchido.",
        "Permitir descontos não concede permissão de usuário. O limite e a exigência de motivo continuam sujeitos às validações do servidor.",
      ),
      courtesy: panel(
        "Cortesias",
        "A casa permite cortesias?",
        "Vale nas ações de cortesia das contas desta filial.",
        "Controle se a equipe pode conceder cortesias e se deve registrar a justificativa.",
        "Cortesia reduz o valor a receber. As permissões financeiras continuam necessárias, mesmo com esta opção ligada.",
      ),
      payments: panel(
        "Recebimentos",
        "Como receber uma conta?",
        "Vale no registro de pagamentos das contas desta filial.",
        "Escolha se a conta pode receber pagamentos parciais e se aceita um recebimento maior que o saldo.",
        "Essas opções controlam os valores aceitos. Não criam meios de pagamento nem substituem as verificações de caixa e de permissão.",
      ),
    },
  },
  cash: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Rotina do caixa",
    home: home(
      "Quando o caixa pode receber e fechar?",
      "Reúna abertura, conferência e reabertura em regras claras para a equipe.",
    ),
    areas: inicio("Quando o caixa pode receber e fechar?"),
    panels: {
      opening: panel(
        "Caixa aberto",
        "Precisa abrir o caixa antes de receber?",
        "Vale ao registrar pagamentos nesta filial.",
        "Exija um caixa aberto antes que a equipe registre pagamentos.",
        "Com a exigência ligada, o recebimento é bloqueado até existir caixa aberto. Desligar esta regra não abre um caixa automaticamente.",
      ),
      closing: panel(
        "Conferência de fechamento",
        "O que precisa ser resolvido antes de fechar?",
        "Vale no fechamento do caixa desta filial.",
        "Escolha se contas pendentes bloqueiam o fechamento e se diferenças de valores exigem uma observação.",
        "Bloquear pendências evita fechar com contas em aberto. Exigir observação registra uma justificativa; não corrige nem elimina a diferença.",
      ),
      reopening: panel(
        "Reabertura",
        "Pode reabrir um caixa fechado?",
        "Vale na ação de reabrir caixas desta filial.",
        "Permita ou bloqueie a reabertura de um caixa já fechado.",
        "A reabertura é uma ação administrativa e continua exigindo a permissão correspondente. Confira o impacto na conferência antes de permitir.",
      ),
    },
  },
  stock: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Estoque e venda",
    home: home(
      "Como o estoque protege a venda?",
      "Disponibilidade, alertas e momento de baixa ficam separados. Regras que se contradizem são conferidas juntas.",
    ),
    areas: inicio("Como o estoque protege a venda?"),
    panels: {
      availability: panel(
        "Disponibilidade para venda",
        "O que acontece quando falta estoque?",
        "Vale nas verificações de estoque e disponibilidade dos produtos desta filial.",
        "Escolha se permite saldo negativo, bloqueia a venda sem estoque e marca o produto como indisponível automaticamente.",
        "Permitir saldo negativo e bloquear a venda sem estoque são regras incompatíveis. O controle depende dos insumos e fichas técnicas cadastrados.",
      ),
      alerts: panel(
        "Aviso de estoque baixo",
        "A equipe deve ver estoque baixo?",
        "Vale nos alertas de estoque desta filial.",
        "Ative o aviso quando um item atingir o limite de estoque baixo definido no cadastro.",
        "O aviso informa a falta prevista; não repõe estoque nem bloqueia uma venda por si só.",
      ),
      consumption: panel(
        "Momento da baixa",
        "Quando os insumos saem do estoque?",
        "Vale na baixa de estoque vinculada aos itens dos pedidos desta filial.",
        "Escolha a etapa: pedido enviado, item pronto, item entregue ou conta fechada.",
        "A etapa escolhida define quando a movimentação acontece. Mudar a opção não é um ajuste manual de saldo; confira fichas técnicas e rotina operacional.",
      ),
    },
  },
  orders: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Fluxo dos pedidos",
    home: home(
      "O que pode acontecer com o pedido?",
      "Defina a relação entre produção, pedido de conta e cancelamento.",
    ),
    areas: inicio("O que pode acontecer com o pedido?"),
    panels: {
      bill: panel(
        "Pedido de conta",
        "Pode pedir a conta com produção pendente?",
        "Vale no pedido de conta e no envio de novos pedidos desta filial.",
        "Escolha se a produção pendente impede pedir a conta e se novos pedidos são permitidos depois da solicitação.",
        "Essas regras organizam o atendimento enquanto a conta é solicitada. Não finalizam itens nem fecham a conta automaticamente.",
      ),
      cancellation: panel(
        "Cancelamento de itens",
        "Quando cancelar e registrar o motivo?",
        "Vale no cancelamento dos pedidos desta filial.",
        "Permita cancelar um pedido enviado antes de começar o preparo e escolha se o motivo é obrigatório.",
        "O estágio do pedido e a permissão do operador continuam sendo verificados. Cancelar após o preparo pode ter regras diferentes.",
      ),
    },
  },
  production: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Ritmo da produção",
    home: home(
      "Quando um pedido precisa de atenção?",
      "Confira prazos do KDS e as etapas usadas pela cozinha e pelo bar.",
    ),
    areas: inicio("Quando um pedido precisa de atenção?"),
    panels: {
      deadlines: panel(
        "Atraso e prioridade crítica",
        "Em quantos minutos destacar o pedido?",
        "Vale nos indicadores de tempo da produção desta filial.",
        "Defina quando um pedido passa a atrasado e quando recebe destaque crítico.",
        "O limite crítico deve ser igual ou maior que o limite de atraso. Esses indicadores chamam atenção; não alteram o estado do pedido.",
      ),
      flow: panel(
        "Etapas do KDS",
        "Como marcar e acompanhar a produção?",
        "Vale no quadro de produção desta filial.",
        "Permita marcar pronto diretamente a partir de aberto e escolha se fichas já entregues continuam aparecendo.",
        "O salto direto reduz uma etapa de registro. Mostrar entregues aumenta o histórico visível, sem colocar o item de volta na produção.",
      ),
    },
  },
  reservations: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Reservas da casa",
    home: home(
      "Como organizar as reservas?",
      "Identificação, horários e conflitos definem o que a recepção precisa conferir.",
    ),
    areas: inicio("Como organizar as reservas?"),
    panels: {
      identification: panel(
        "Cliente e mesa",
        "O que é obrigatório para reservar?",
        "Vale no cadastro de reservas desta filial.",
        "Escolha se uma reserva pode ser criada sem cliente vinculado e sem mesa definida.",
        "Permitir campos em aberto facilita o primeiro registro, mas a equipe ainda precisa identificar a pessoa e organizar a ocupação.",
      ),
      timing: panel(
        "Duração e chegada",
        "Quanto tempo reservar e esperar?",
        "Vale nos horários e indicadores de chegada das reservas desta filial.",
        "Defina duração padrão, tolerância de chegada e o prazo usado para considerar ausência.",
        "O prazo de ausência não pode ser menor que a tolerância de chegada. Os tempos orientam a agenda e os estados da reserva.",
      ),
      conflicts: panel(
        "Conflitos de horário",
        "Uma mesa pode ter reservas sobrepostas?",
        "Vale na verificação de conflitos ao cadastrar ou alterar reservas desta filial.",
        "Bloqueie reservas que disputam a mesma mesa no mesmo período.",
        "Desligar o bloqueio permite registrar conflitos; a equipe deve resolver a disponibilidade da mesa antes do atendimento.",
      ),
    },
  },
  tables: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Giro das mesas",
    home: home(
      "Quando a mesa está pronta para atender?",
      "Organize a limpeza entre atendimentos e os avisos de tempo do salão.",
    ),
    areas: inicio("Quando a mesa está pronta para atender?"),
    panels: {
      turnover: panel(
        "Limpeza entre atendimentos",
        "Precisa limpar antes de abrir a mesa?",
        "Vale ao fechar e iniciar atendimentos nas mesas desta filial.",
        "Escolha se a mesa fica suja ao encerrar um atendimento e se precisa estar limpa para iniciar o próximo.",
        "Marcar suja não confirma limpeza. Se a limpeza for exigida, a equipe precisa registrar a mesa como limpa para abrir novo atendimento.",
      ),
      timers: panel(
        "Avisos de tempo",
        "Quando destacar uma mesa parada?",
        "Vale nos indicadores de mesa ocupada, aguardando pagamento e suja desta filial.",
        "Defina um limite de minutos para cada situação da mesa.",
        "Os limites controlam destaques de tempo. Não cobram, não fecham contas e não marcam limpeza automaticamente.",
      ),
    },
  },
  map: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Mapa do salão",
    home: home(
      "O que a equipe vê no mapa?",
      "Escolha as informações nas mesas e a grade usada para organizar o salão.",
    ),
    areas: inicio("O que a equipe vê no mapa?"),
    panels: {
      visibility: panel(
        "Informações nas mesas",
        "Quais detalhes aparecem no mapa?",
        "Vale na visualização do mapa do salão desta filial.",
        "Mostre ou esconda tempos das mesas, selos de reserva e nome do cliente nas mesas ocupadas.",
        "O nome do cliente é dado pessoal visível para quem acessa o mapa. Esconder uma informação não apaga o registro correspondente.",
      ),
      grid: panel(
        "Organização da planta",
        "Como alinhar as mesas ao mover?",
        "Vale no editor da planta do salão desta filial.",
        "Ative o encaixe na grade e ajuste a distância entre seus pontos, em pixels.",
        "A grade ajuda a posicionar mesas. Mudar seu tamanho não altera a capacidade das mesas nem reorganiza automaticamente toda a planta.",
      ),
    },
  },
  print: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Impressão da casa",
    home: home(
      "O que imprimir em cada etapa?",
      "Defina as regras da filial. Em Aparelhos, confira as impressoras e os destinos deste equipamento.",
    ),
    areas: {
      ...inicio("O que imprimir em cada etapa?"),
      devices: {
        label: "Aparelhos",
        question: "Para qual impressora vai cada documento?",
      },
    },
    panels: {
      kitchen: panel(
        "Fichas da cozinha",
        "Imprimir ao enviar o pedido?",
        "Vale nas fichas e disparos de impressão da cozinha desta filial.",
        "Habilite as fichas de cozinha e escolha se o envio do pedido dispara a impressão automaticamente.",
        "A impressão automática exige as fichas habilitadas e uma rota de impressora disponível. Desligá-la não desliga o quadro de produção.",
      ),
      bar: panel(
        "Fichas do bar",
        "Imprimir ao enviar bebidas?",
        "Vale nas fichas e disparos de impressão do bar desta filial.",
        "Habilite as fichas do bar e escolha se o envio do pedido dispara a impressão automaticamente.",
        "A impressão automática exige as fichas habilitadas e uma rota de impressora disponível. Desligá-la não cancela os itens enviados ao bar.",
      ),
      copies: panel(
        "Vias da impressão automática",
        "Quantas vias saem sozinhas?",
        "Vale na comanda que a Central de impressão ou a prévia automática manda à térmica nesta filial.",
        "Escolha quantas comandas saem por pedido e quantas vias do entregador saem no pedido de entrega.",
        "Reimprimir pela tela sai com uma de cada; se a automática falhou antes de sair papel, sai com estas vias. Pela janela do Windows, vale a quantidade escolhida nela.",
      ),
      bill: panel(
        "Conta do cliente",
        "Disponibilizar a impressão da conta?",
        "Vale na impressão da conta de consumo desta filial.",
        "Habilite a impressão da conta para conferência do cliente.",
        "A conta de consumo não substitui o documento fiscal. A NFC-e e o DANFE são configurados em Nota fiscal.",
      ),
      devices: {
        ...panel(
          "Impressoras e destinos",
          "Para qual impressora vai cada documento?",
          "Vale no aparelho e nas rotas exibidas pelo painel de impressoras.",
          "Pareie o aparelho e escolha os destinos de cozinha, bar, conta e demais documentos disponíveis.",
          "Regras da filial e conexão do aparelho são independentes. Uma rota configurada não comprova que papel, rede e impressora física estão funcionando.",
        ),
        how: "Use os controles de pareamento, destino e teste do painel. As mensagens de resultado aparecem junto da operação.",
      },
    },
  },
  security: {
    preview: { title: "Efeito dos ajustes" },
    summary: "Alertas e acesso",
    home: home(
      "Como avisar a equipe e proteger o acesso?",
      "Confira avisos operacionais, política de senha e duração da sessão.",
    ),
    areas: inicio("Como avisar a equipe e proteger o acesso?"),
    panels: {
      alerts: panel(
        "Avisos operacionais",
        "Quais avisos ajudam a equipe?",
        "Vale nos alertas operacionais desta filial; som e notificações também dependem do aparelho.",
        "Controle alertas operacionais, som e notificações do navegador.",
        "Ligar notificações não concede a permissão do navegador. Som pode depender das permissões e da interação no aparelho. Esses ajustes não substituem a configuração de entrega de alertas.",
      ),
      access: panel(
        "Senha e sessão",
        "Qual política usar no acesso?",
        "Vale na política de acesso configurada para esta filial.",
        "Defina a exigência de senha forte e o tempo limite de sessão, em minutos.",
        "Essa tela não troca sua senha nem configura MFA. Para proteger sua conta individual, use Segurança pessoal. A validação da sessão continua no servidor.",
      ),
    },
  },
};
