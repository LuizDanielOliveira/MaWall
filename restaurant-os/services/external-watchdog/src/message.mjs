// O alerta chega no celular de um DONO DE RESTAURANTE, nao de um programador.
// Ordem fixa e inegociavel: (1) o que quebrou em linguagem de restaurante,
// (2) desde quando, (3) o que fazer. O detalhe tecnico vai por ULTIMO, em uma
// linha so, para quem for consertar. Antes disto o Discord recebia
// `JSON.stringify(alert)` cru — legivel para uma maquina, ilegivel para o dono.
//
// O texto do dono leva acento de verdade; o arquivo e UTF-8. Se alguma
// ferramenta reescrever este arquivo em outra codificacao, o teste de
// codificacao em `test/message.test.mjs` fica vermelho ANTES de o dono receber
// um alerta cheio de simbolos quebrados.

// Limite duro do campo `content` de um webhook do Discord. O Telegram aceita
// 4096, entao o mesmo texto serve para os dois canais.
const DISCORD_CONTENT_LIMIT = 2_000;
const TIME_ZONE = "America/Sao_Paulo";

const FALLBACK = Object.freeze({
  title: "Uma verificação automática falhou",
  what: "O vigia externo encontrou um problema em uma verificação do sistema.",
  action:
    "Se as telas e o cardápio estiverem funcionando normalmente, isso pode esperar o suporte. Se não estiverem, chame o suporte agora.",
});

const BY_CHECK = new Map([
  [
    "api-live",
    {
      title: "O sistema saiu do ar",
      what: "Nenhuma tela responde: garçom, cozinha, caixa e cardápio online.",
      action:
        "Passe a anotar os pedidos no papel agora e chame o suporte. Não tente fechar o caixa pelo sistema enquanto isso.",
    },
  ],
  [
    "api-ready",
    {
      title: "O sistema não está conseguindo salvar",
      what: "O sistema responde, mas perdeu a ligação com o banco de dados. Pedido lançado agora pode não ser gravado.",
      action:
        "Pare de lançar pedidos novos no sistema, anote no papel e chame o suporte. Não feche o caixa até normalizar.",
    },
  ],
  [
    "api-fleet",
    {
      title: "Uma peça interna do sistema está com defeito",
      what: "O sistema ainda responde, mas uma parte interna (fila de pedidos, impressão ou processamento) está degradada.",
      action:
        "Confira se a comanda está saindo na cozinha e se os pedidos de delivery estão entrando. Chame o suporte.",
    },
  ],
  [
    "api-version",
    {
      title: "Não dá para confirmar a versão do sistema no ar",
      what: "O sistema não informa qual versão está publicada — pode ter havido uma publicação incompleta.",
      action:
        "Se alguma tela mudou de comportamento hoje, chame o suporte antes do horário de pico.",
    },
  ],
  [
    "admin-health",
    {
      title: "A tela de gestão não está abrindo",
      what: "A tela que você usa no balcão (mapa de mesas, caixa, relatórios) não está carregando.",
      action:
        "Tente abrir no celular pelo 4G, sem o wi-fi da loja. Se também não abrir, chame o suporte.",
    },
  ],
  [
    "menu-health",
    {
      title: "O cardápio digital não está abrindo",
      what: "Quem abre o link do cardápio vê uma página com erro e não consegue pedir.",
      action:
        "Abra o cardápio no seu celular para confirmar. Enquanto isso, atenda o delivery por telefone e chame o suporte.",
    },
  ],
  [
    "menu-status",
    {
      title: "O cardápio não sabe dizer se a loja está aberta",
      what: "O cardápio online pode estar mostrando a loja como fechada para quem quer comprar.",
      action:
        "Abra o cardápio no celular e confirme se aparece aberto. Se aparecer fechado com a loja aberta, chame o suporte.",
    },
  ],
  [
    "site",
    {
      title: "O site do restaurante está fora do ar",
      what: "Quem procura o restaurante na internet não consegue abrir a página de apresentação.",
      action:
        "Não afeta os pedidos nem o caixa. Chame o suporte no horário comercial.",
    },
  ],
  [
    "synthetic-monitor",
    {
      title: "O pedido de teste automático falhou",
      what: "O robô que finge ser um cliente e faz um pedido completo não conseguiu concluir.",
      action:
        "Faça você mesmo um pedido de teste pelo cardápio. Se falhar, chame o suporte.",
    },
  ],
]);

// Checks que compartilham o mesmo texto de outro (mesma consequencia pratica).
const ALIASES = new Map([
  ["admin-version", "admin-health"],
  ["menu-version", "menu-health"],
]);

// Quando o codigo muda a consequencia pratica, ele manda no texto.
const BY_CHECK_AND_CODE = new Map([
  [
    "backup-r2:BACKUP_STALE",
    {
      title: "O backup de hoje não foi feito",
      what: "A cópia de segurança mais recente está velha demais. Se der um problema grave agora, o movimento recente se perde.",
      action:
        "Chame o suporte ainda hoje. Não atrapalha o atendimento, mas atrapalha muito se algo der errado.",
    },
  ],
  [
    "backup-r2:BACKUP_CORRUPT",
    {
      title: "O backup está danificado ou sumiu",
      what: "A cópia de segurança existe no papel, mas não passou na conferência — hoje o restaurante está sem rede de proteção.",
      action: "Chame o suporte ainda hoje e peça um backup novo conferido.",
    },
  ],
  [
    "backup-r2:POSSIBLE_DATA_LEAK",
    {
      title: "O backup guardou informação que não devia",
      what: "O arquivo de backup trouxe um campo fora do contrato — pode conter dado pessoal de cliente.",
      action:
        "Chame o suporte agora e não compartilhe o arquivo de backup com ninguém.",
    },
  ],
]);

// Codigos cuja causa vale para QUALQUER verificacao. Ficam acima do texto por
// verificacao porque mudam a acao: nao adianta mandar o dono conferir a cozinha
// quando quem esta errado e o endereco que o vigia consulta.
const BY_CODE = new Map([
  [
    "HTTP_ROUTE_NOT_FOUND",
    {
      title: "O vigia está consultando um endereço que não existe",
      what: "O endereço que o vigia consulta não responde nesse caminho. Costuma ser configuração do vigia, e não queda do sistema do restaurante.",
      action:
        "Confira as telas e o cardápio. Se estiverem bons, o problema é só do aviso: chame o suporte para corrigir o endereço.",
    },
  ],
  [
    "HTTP_REDIRECTED",
    {
      title: "O endereço do sistema está sendo desviado",
      what: "A consulta do vigia está sendo redirecionada para outro lugar, o que costuma acontecer quando um endereço muda de domínio.",
      action:
        "Confira as telas e o cardápio. Se estiverem bons, chame o suporte para atualizar o endereço do vigia.",
    },
  ],
]);

const BACKUP_DEFAULT = Object.freeze({
  title: "A cópia de segurança falhou na conferência",
  what: "O vigia não conseguiu confirmar que existe um backup íntegro e recente.",
  action: "Chame o suporte ainda hoje.",
});

export function renderAlertMessage(alert) {
  const subject = describe(alert);
  const recovered = alert.code === "RECOVERED";
  const lines = [
    `${marker(alert)} — ${recovered ? `${subject.title}: resolvido` : subject.title}`,
    recovered
      ? "Voltou a funcionar sozinho. Nenhuma ação necessária."
      : subject.what,
    timeline(alert, recovered),
    recovered
      ? "O que fazer: nada agora. Se repetir hoje, chame o suporte."
      : `O que fazer: ${subject.action}`,
    technical(alert),
  ];
  return clamp(lines.join("\n"), DISCORD_CONTENT_LIMIT);
}

/**
 * O vigia falhando e a pior noticia possivel: e o aviso avisando que os avisos
 * pararam. Precisa dizer, sem jargao, que o silencio a partir daqui nao
 * significa que esta tudo bem.
 */
export function renderScheduledFailureMessage({
  code,
  environment,
  observedAt,
}) {
  return clamp(
    [
      "🔴 URGENTE — O vigia do sistema parou de rodar",
      "O programa que vigia o restaurante não conseguiu nem começar, por causa de uma configuração errada. Enquanto ele estiver assim, NENHUM aviso automático chega aqui — nem se algo quebrar de verdade.",
      `Detectado em ${formatInstant(observedAt)}.`,
      "O que fazer: chame o suporte e mostre esta mensagem. As telas e o cardápio podem estar funcionando normalmente; quem está cego é o aviso.",
      `Detalhe técnico: erro=${code} | ambiente=${environment} | guia=observability-watchdog`,
    ].join("\n"),
    DISCORD_CONTENT_LIMIT,
  );
}

function describe(alert) {
  const check = typeof alert.check === "string" ? alert.check : "";
  const byCheckAndCode = BY_CHECK_AND_CODE.get(`${check}:${alert.code}`);
  if (byCheckAndCode) return byCheckAndCode;
  const byCode = BY_CODE.get(alert.code);
  if (byCode) return byCode;
  if (check === "backup-r2") return BACKUP_DEFAULT;
  if (check.startsWith("deadman-")) return deadman(check.slice("deadman-".length));
  return BY_CHECK.get(ALIASES.get(check) ?? check) ?? FALLBACK;
}

function deadman(source) {
  const human =
    source === "watchdog"
      ? "o próprio vigia externo"
      : source === "synthetic-monitor"
        ? "o pedido de teste automático"
        : source === "alertmanager"
          ? "o painel de alertas interno"
          : source;
  return {
    title: "O vigia parou de receber sinal de vida",
    what: `Há mais de um dia ${human} não dá sinal. Enquanto isso, uma falha nessa parte pode passar sem ninguém avisar.`,
    action:
      "O atendimento continua normal, mas o aviso automático está cego nessa parte. Chame o suporte.",
  };
}

function marker(alert) {
  if (alert.code === "RECOVERED") return "🟢 NORMALIZADO";
  if (alert.severity === "SEV1") return "🔴 URGENTE";
  if (alert.severity === "SEV2") return "🟡 ATENÇÃO";
  return "🔵 AVISO";
}

function timeline(alert, recovered) {
  const since = instantMs(alert.firstFailureAt);
  const observed = instantMs(alert.observedAt);
  if (recovered) {
    return since === null || observed === null
      ? `Normalizado em ${formatInstant(alert.observedAt)}.`
      : `Ficou com problema de ${formatInstant(alert.firstFailureAt)} até ${formatInstant(alert.observedAt)} (${formatDuration(observed - since)}).`;
  }
  if (since === null) return `Detectado em ${formatInstant(alert.observedAt)}.`;
  const elapsed = observed === null ? null : observed - since;
  return elapsed === null || elapsed < 60_000
    ? `Começou agora, em ${formatInstant(alert.firstFailureAt)}.`
    : `Desde ${formatInstant(alert.firstFailureAt)}, há ${formatDuration(elapsed)}.`;
}

function technical(alert) {
  const parts = [
    `verificação=${alert.check}`,
    `erro=${alert.code}`,
    `gravidade=${alert.severity}`,
    `ambiente=${alert.environment}`,
    `falhas seguidas=${alert.consecutiveFailures}`,
  ];
  if (alert.releaseSha) parts.push(`versão=${alert.releaseSha}`);
  parts.push(`guia=${alert.runbook}`);
  return `Detalhe técnico: ${parts.join(" | ")}`;
}

function formatInstant(value) {
  const at = instantMs(value);
  if (at === null) return "momento desconhecido";
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: TIME_ZONE,
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .format(new Date(at))
      .replace(", ", " às ");
  } catch {
    // Sem ICU o horario ainda precisa aparecer: melhor um ISO feio do que nada.
    return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  }
}

function formatDuration(milliseconds) {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  const parts = [];
  if (days) parts.push(days === 1 ? "1 dia" : `${days} dias`);
  if (hours) parts.push(hours === 1 ? "1 hora" : `${hours} horas`);
  if (minutes || parts.length === 0) parts.push(`${minutes} min`);
  return parts.join(" e ");
}

function instantMs(value) {
  const at = Date.parse(typeof value === "string" ? value : "");
  return Number.isFinite(at) ? at : null;
}

function clamp(text, limit) {
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;
}
