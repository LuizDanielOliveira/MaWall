import type { AiProviderErrorCode } from './ai-provider.errors';

/**
 * Por que o fallback aconteceu, em portugues, dizendo ONDE mexer.
 *
 * O texto anterior era um so — "IA textual indisponivel (sem chave de LLM)" —
 * para todas as causas. Na mais comum delas a chave EXISTIA: o que faltava era
 * a flag do tenant. Quem lia a tela ia conferir a variavel de ambiente,
 * encontrava a chave la, e concluia que o sistema estava quebrado. Uma causa
 * que aponta para o lugar errado custa mais caro que causa nenhuma.
 *
 * `Record` e nao `switch` de proposito: se alguem acrescentar um codigo em
 * `AiProviderErrorCode`, o compilador exige a frase aqui em vez de deixar o
 * caso novo cair num `default` generico — que e como o texto unico nasceu.
 *
 * MORA AQUI, e nao no servico de chat, porque nao e do chat: o briefing da
 * Sinapse cai pelos MESMOS motivos e precisa dizer o MESMO nome para cada um.
 * Duas listas paralelas divergiriam na primeira vez que alguem editasse uma.
 */
export const MOTIVO_DO_FALLBACK: Readonly<Record<AiProviderErrorCode, string>> =
  {
    // O caminho abaixo e conferido pelo teste `motivo do fallback aponta para uma
    // aba e um item que existem no catalogo pt-BR` — se a aba ou o item forem
    // renomeados na interface, o teste quebra em vez de a frase virar mentira.
    disabled:
      'A IA textual está desligada para esta conta. Ligue em Administração › ' +
      'Recursos › IA com modelo de linguagem.',
    // No beta em modo leitura este estado e o DESENHO, nao um defeito: a parede
    // de producao exige o servidor sem provedor de rede, e as analises vem do
    // motor deterministico. A frase precisa dizer isso, senao o dono le como
    // sistema quebrado — a mesma armadilha que este arquivo existe para evitar.
    misconfigured:
      'As análises vêm do motor determinístico, sem provedor de linguagem — ' +
      'no modo leitura do beta este é o comportamento esperado. O assistente ' +
      'completo volta quando AI_PROVIDER=anthropic e ANTHROPIC_API_KEY ' +
      'entrarem no deploy com crédito na conta do Claude.',
    budget_exceeded:
      'Esta leitura foi interrompida por um limite antigo da IA da conta. ' +
      'A franquia foi removida; faça uma nova pergunta.',
    quota_denied:
      'Não foi possível autorizar e registrar esta chamada de IA. Tente ' +
      'novamente; se persistir, confira o acesso à IA e a assinatura da conta.',
    rate_limited:
      'O provedor de IA recusou por excesso de chamadas simultâneas. Isso ' +
      'passa sozinho: tente de novo em alguns instantes.',
    // Esta e a unica frase que manda o dono para FORA do sistema, porque o
    // conserto esta fora dele: nenhuma configuracao daqui repoe saldo.
    credit_exhausted:
      'A conta do Claude (Anthropic) está sem crédito — todas as chamadas ' +
      'voltam recusadas até alguém adicionar saldo em platform.claude.com › ' +
      'Settings › Billing. Não é falha do sistema nem excesso de uso: é saldo ' +
      'zerado.',
    refused:
      'O provedor de IA recusou esta pergunta pela política de segurança dele. ' +
      'Reformule com foco na operação do restaurante; o resumo abaixo vem ' +
      'direto dos dados.',
    truncated:
      'A resposta do provedor passou do limite de tamanho e foi descartada ' +
      'para não mostrar uma análise pela metade. Tente uma pergunta mais ' +
      'específica.',
    timeout: 'O provedor de IA demorou demais para responder a esta pergunta.',
    upstream_failure:
      'O provedor de IA falhou ao responder. O resumo abaixo vem direto dos ' +
      'dados, sem passar por ele.',
    rejected_request:
      'O provedor de IA recusou o pedido que o sistema montou. É defeito do ' +
      'sistema, não da sua pergunta; o resumo abaixo vem direto dos dados.',
    invalid_response:
      'O provedor de IA respondeu em um formato que não foi possível ler.',
    invalid_tool:
      'A IA pediu uma ferramenta que não existe — a resposta foi recusada por ' +
      'segurança.',
  };

/**
 * O MESMO motivo em forma curta, para caber num chip de estado.
 *
 * A frase longa explica e manda consertar; esta cabe ao lado do rotulo sem
 * empurrar o resto da tela para fora do campo de visao.
 */
export const MOTIVO_CURTO: Readonly<Record<AiProviderErrorCode, string>> = {
  disabled: 'Desligada para esta conta',
  misconfigured: 'Motor determinístico',
  budget_exceeded: 'Limite antigo da IA',
  quota_denied: 'Chamada não autorizada ou registrada',
  rate_limited: 'Provedor congestionado',
  credit_exhausted: 'Provedor sem crédito',
  refused: 'Pergunta recusada pelo provedor',
  truncated: 'Resposta cortada pelo limite',
  timeout: 'Provedor não respondeu a tempo',
  upstream_failure: 'Provedor falhou',
  rejected_request: 'Pedido recusado pelo provedor',
  invalid_response: 'Resposta ilegível do provedor',
  invalid_tool: 'Ferramenta recusada',
};

/**
 * Onde se conserta cada causa. `null` quando nao ha nada a fazer no sistema —
 * o que ja e uma informacao: evita o dono procurar uma configuracao que nao
 * existe.
 */
export const ONDE_CONSERTAR: Readonly<
  Record<AiProviderErrorCode, { label: string; href: string } | null>
> = {
  disabled: { label: 'Abrir Administração › Recursos', href: '/app/settings' },
  misconfigured: null,
  budget_exceeded: null,
  quota_denied: {
    label: 'Ver acesso à IA e assinatura',
    href: '/app/settings',
  },
  rate_limited: null,
  credit_exhausted: {
    label: 'Adicionar crédito no Claude',
    href: 'https://platform.claude.com/settings/billing',
  },
  refused: null,
  truncated: null,
  timeout: null,
  upstream_failure: null,
  rejected_request: null,
  invalid_response: null,
  invalid_tool: null,
};
