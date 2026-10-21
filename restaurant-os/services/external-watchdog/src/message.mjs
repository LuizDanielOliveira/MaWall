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

import { FLEET_MACHINES, safeFleetProblems } from "./fleet-problems.mjs";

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
  ...[
    "SYNTHETIC_HEARTBEAT_TIMEOUT",
    "SYNTHETIC_HEARTBEAT_UNAVAILABLE",
    "SYNTHETIC_HEARTBEAT_REJECTED",
  ].map((code) => [
    `synthetic-monitor:${code}`,
    {
      title: "A confirmação do teste automático não chegou",
      what: "O pedido de teste foi criado e o cancelamento foi confirmado. A falha ocorreu ao comunicar o resultado ao vigia.",
      action: "Chame o suporte para verificar a comunicação entre o robô e o vigia. Este aviso não comprova uma falha nos pedidos dos clientes.",
    },
  ]),
  [
    "synthetic-monitor:SYNTHETIC_STATE_CLEAR_FAILED",
    {
      title: "O registro local do teste automático não foi finalizado",
      what: "O cancelamento do pedido de teste foi confirmado, mas o robô não conseguiu limpar seu registro de recuperação.",
      action: "Chame o suporte para verificar o armazenamento do robô e preservar o registro até confirmar a recuperação.",
    },
  ],
  // A READINESS REPROVA POR TRES MOTIVOS DIFERENTES, E ELES PEDEM CONSELHOS
  // OPOSTOS. Ate 16/08/2026 os tres saiam com o texto do banco: o dono recebeu
  // "pare de lancar pedidos, nao feche o caixa" enquanto o banco respondia em
  // 2,44 ms e o unico item fora era a fila de tarefas. Parar de vender e a
  // acao mais cara que existe num restaurante; ela so pode sair quando o que
  // quebrou realmente impede a venda de ser gravada.
  [
    "api-ready:READY_JOBS_DOWN",
    {
      title: "As tarefas automáticas do sistema pararam",
      what: "As telas, o caixa e o cardápio continuam funcionando e todo pedido lançado é gravado normalmente. O que parou é a fila que roda por trás: impressão automática, envio de pedidos de delivery e relatórios podem atrasar ou não sair.",
      action:
        "Continue vendendo normalmente. Confira se a comanda está saindo na cozinha e se os pedidos de delivery estão entrando; se não estiverem, trabalhe com a comanda manual e chame o suporte.",
    },
  ],
  // Mesma fila, mesma consequencia pratica, mesmo texto — vista pela sonda da
  // frota em vez da sonda de readiness.
  [
    "api-fleet:FLEET_JOBS_DOWN",
    {
      title: "As tarefas automáticas do sistema pararam",
      what: "As telas, o caixa e o cardápio continuam funcionando e todo pedido lançado é gravado normalmente. O que parou é a fila que roda por trás: impressão automática, envio de pedidos de delivery e relatórios podem atrasar ou não sair.",
      action:
        "Continue vendendo normalmente. Confira se a comanda está saindo na cozinha e se os pedidos de delivery estão entrando; se não estiverem, trabalhe com a comanda manual e chame o suporte.",
    },
  ],
  [
    "api-ready:READY_FLEET_DOWN",
    {
      title: "Uma peça interna do sistema não está respondendo",
      what: "As telas e o caixa continuam funcionando e o pedido lançado é gravado. Um dos processos internos que o sistema usa por trás não está dando sinal.",
      action:
        "Continue vendendo normalmente. Confira se a comanda sai na cozinha e se o delivery entra, e chame o suporte.",
    },
  ],
  [
    "api-ready:READY_DATABASE_DOWN",
    {
      title: "O sistema não está conseguindo salvar",
      what: "O sistema responde, mas perdeu a ligação com o banco de dados. Pedido lançado agora pode não ser gravado.",
      action:
        "Pare de lançar pedidos novos no sistema, anote no papel e chame o suporte. Não feche o caixa até normalizar.",
    },
  ],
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
  // A tela ABRE; o que nao bate e o carimbo de versao que ela publica. Sem
  // estas duas linhas o dono lia "A tela de gestao nao esta abrindo" (o texto
  // de `admin-health`, herdado pelo apelido) para um problema que nenhum
  // cliente e nenhum garcom percebe.
  [
    "admin-version:RELEASE_IDENTITY_INVALID",
    {
      title: "Não dá para confirmar a versão da tela de gestão",
      what: "A tela abre normalmente, mas não informa direito qual versão está publicada — pode ter havido uma publicação incompleta.",
      action:
        "Continue trabalhando normalmente. Se alguma tela mudou de comportamento hoje, chame o suporte antes do horário de pico.",
    },
  ],
  [
    "menu-version:RELEASE_IDENTITY_INVALID",
    {
      title: "Não dá para confirmar a versão do cardápio digital",
      what: "O cardápio abre normalmente, mas não informa direito qual versão está publicada — pode ter havido uma publicação incompleta.",
      action:
        "Continue vendendo normalmente. Se o cardápio mudou de comportamento hoje, chame o suporte antes do horário de pico.",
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
  // O endereco existe e responde — o que o vigia perdeu foi a CREDENCIAL de
  // leitura das rotas fechadas (a API esconde `/health/version` e
  // `/health/fleet` devolvendo 404 para quem nao apresenta o token de
  // observabilidade). Mandar o suporte "corrigir o endereco" seria mandar
  // consertar a unica coisa que esta certa.
  [
    "HTTP_OBSERVABILITY_UNAUTHORIZED",
    {
      title: "O vigia perdeu a senha de leitura do sistema",
      what: "O sistema está no ar e respondendo; ele apenas não reconhece mais a credencial que o vigia usa para conferir a versão publicada.",
      action:
        "O atendimento não é afetado e o caixa continua normal. Chame o suporte no horário comercial para renovar a credencial do vigia.",
    },
  ],
  // "Respondeu diferente do esperado" NUNCA e "saiu do ar". Sem esta linha um
  // relogio 3 minutos adiantado no servidor derrubava a sonda no teste de
  // frescor e o dono lia "Nenhuma tela responde: passe a anotar no papel" com
  // o restaurante vendendo normalmente.
  [
    "CONTRACT_INVALID",
    {
      title: "O sistema respondeu de um jeito que o vigia não entendeu",
      what: "O sistema está no ar e respondeu, mas a resposta veio fora do formato que o vigia conhece. Costuma ser o vigia desatualizado, e não o restaurante parado.",
      action:
        "Confira as telas e o cardápio. Se estiverem funcionando, isso pode esperar o suporte no horário comercial.",
    },
  ],
  [
    "RESPONSE_TOO_LARGE",
    {
      title: "O sistema respondeu de um jeito que o vigia não entendeu",
      what: "O sistema está no ar, mas devolveu uma resposta muito maior do que o vigia aceita ler.",
      action:
        "Confira as telas e o cardápio. Se estiverem funcionando, isso pode esperar o suporte no horário comercial.",
    },
  ],
  // "CONCLUIR OU REVERTER" ERA UM CONSELHO QUE O VIGIA NAO TINHA COMO DAR.
  //
  // O Worker compara todo mundo contra o `--tag` do SEU proprio deploy. Ele
  // enxerga que dois lados discordam e nunca qual dos dois envelheceu: a API
  // servindo release antigo e o vigia esquecido numa publicacao produzem o
  // mesmo erro, com a frota igualmente saudavel nos dois. Em 26/08/2026 foi o
  // segundo caso, e o dono leu "concluir ou reverter" com a API exatamente no
  // HEAD do `main` — reverter ali derrubaria a unica peca que estava certa.
  // O texto agora manda para a UNICA coisa que decide isso e que ele passou a
  // ter na mao: os dois SHAs lado a lado na ultima linha. Afirmar de quem e a
  // culpa seria mais util e seria mentira.
  [
    "RELEASE_IDENTITY_DIVERGED",
    {
      title: "A publicação do sistema ficou com versões misturadas",
      what: "As partes do sistema estão no ar, mas uma delas não pertence ao mesmo release das demais. Isso pode fazer telas e API discordarem entre si.",
      action:
        "Continue trabalhando se as telas estiverem normais e chame o suporte antes do horário de pico, mandando esta mensagem inteira: o detalhe técnico traz a versão encontrada e a versão esperada, e é a comparação das duas que diz qual lado ficou para trás. Não peça para reverter antes disso — pode ser o próprio vigia que está desatualizado, e aí reverter tiraria do ar justamente a versão certa.",
    },
  ],
  // O scanner de vazamento e uma heuristica sobre o NOME do campo. Quando ele
  // dispara fora do backup, ele nao pode emprestar o titulo da verificacao que
  // por acaso o encontrou: em 16/08/2026 o dono leu "URGENTE — Nao da para
  // confirmar a versao do sistema no ar ... erro=POSSIBLE_DATA_LEAK", um erro
  // de LER A VERSAO carimbado como vazamento de dados.
  [
    "POSSIBLE_DATA_LEAK",
    {
      title: "Um campo fora do esperado apareceu numa resposta do sistema",
      what: "Uma resposta técnica do sistema trouxe um campo com nome de dado pessoal (algo como e-mail, telefone ou endereço). Pode ser só um campo novo com nome infeliz, mas precisa ser conferido.",
      action:
        "Não afeta o atendimento nem o caixa. Chame o suporte hoje para conferir o que esse campo carrega.",
    },
  ],
]);

// QUAL PECA CAIU, NA LINGUA DO DONO (tarefa 138).
//
// A API diz em `/health/fleet` qual processo reprovou; o vigia traz esse nome
// ate aqui como token de lista fechada (`fleet-problems.mjs`). Cada token tem
// um rotulo abaixo, conferido contra o que o processo faz no codigo:
//  - `worker-critical` roda a lane critica: prazos (`deadline-scan`), alertas
//    operacionais, expiracao de pedido online (`public-order-expire`),
//    conciliacao/estorno de Pix (`payment-reconcile`) e projecoes;
//  - `worker-outbound` roda outbox relay, entrega de webhook e sync de
//    integracao;
//  - `worker-analytics` roda captura de carga e as analises do Sinapse;
//  - `kafka-consumer` le os eventos do Kafka e publica o efeito realtime que
//    atualiza as telas.
// (`background-jobs.types.ts` e `deploy/railway/<servico>/railway.json`.)
//
// Token sem rotulo aqui cai no rotulo de `unknown`: o dono le "uma peca nao
// identificada", nunca um nome que ninguem traduziu.
const FLEET_PART_LABELS = new Map([
  [
    "api",
    {
      short: "a API",
      long: "a API (o servidor que atende as telas e o cardápio)",
    },
  ],
  [
    "worker-critical",
    {
      short: "o worker crítico",
      long: "o worker crítico (prazos e alertas dos pedidos, expiração de pedidos online e acerto de Pix)",
    },
  ],
  [
    "worker-outbound",
    {
      short: "o worker de saída",
      long: "o worker de saída (envio de eventos, webhooks e integrações)",
    },
  ],
  [
    "worker-analytics",
    {
      short: "o worker de análises",
      long: "o worker de análises (indicadores de movimento e análises automáticas)",
    },
  ],
  [
    "kafka-consumer",
    {
      short: "o consumidor do Kafka",
      long: "o consumidor do Kafka (eventos que atualizam as telas em tempo real)",
    },
  ],
  [
    "background-jobs",
    {
      short: "o sistema de tarefas automáticas",
      long: "o sistema de tarefas automáticas (a fila que roda por trás das telas)",
    },
  ],
  ["fleet", { short: "o conjunto das peças", long: "o conjunto das peças" }],
  [
    "registry",
    {
      short: "o registro de peças",
      long: "o registro onde cada peça avisa que está viva",
    },
  ],
  [
    "unknown",
    { short: "uma peça não identificada", long: "uma peça não identificada" },
  ],
]);

// O estado e o `kind` que a API deu ao problema. O texto diz o que o vigia
// SABE, e nao mais: `missing` e "nao da sinal de vida", nao "caiu" — o
// processo pode estar de pe e sem conseguir avisar.
const FLEET_STATE_TEXT = new Map([
  [
    "registry-error",
    "não pôde ser lido, então o vigia não sabe quais peças estão de pé",
  ],
  [
    "registry-off",
    "não está ligado, então não há lista de peças para conferir",
  ],
  ["missing", "não está dando sinal de vida"],
  // `stale` NAO e "parou de bater": quem para expira do registro (TTL de
  // 90 s) e aparece como `missing`. `stale` e um aviso de vida que ainda esta
  // la mas e mais velho que o TTL, ou cujo horario nem se le — relogio fora
  // de hora ou TTL nao aplicado (`fleetVerdict`, `fleet-registry.ts`). O
  // vigia so sabe isso, entao so diz isso.
  [
    "stale",
    "tem um aviso de vida mais velho que o devido ou ilegível (relógio fora de hora ou registro que não expirou)",
  ],
  ["role-mismatch", "subiu no papel errado (erro de configuração)"],
  ["jobs-unready", "está com as filas não prontas"],
  [
    "unexpected",
    "apareceu fora do esperado (peça sem cadastro ou cópia antiga ainda saindo)",
  ],
  ["no-commit", "roda sem dizer a própria versão"],
  ["no-schema", "roda sem dizer a versão do banco que espera"],
  [
    "commit-drift",
    "roda versões diferentes ao mesmo tempo (publicação em andamento ou travada no meio)",
  ],
  ["schema-drift", "discorda sobre a versão do banco"],
  ["config-drift", "tem cópias com configurações diferentes"],
  [
    "capability-drift",
    "discorda sobre quais recursos estão ligados (variáveis de liberação diferentes entre os serviços)",
  ],
  ["unknown", "tem um problema que o vigia não reconhece"],
]);

// Quantas pecas a mensagem lista antes de resumir em "e mais N". Cinco cabe
// numa linha que o dono le no celular. A lista ja chega deduplicada, entao o
// que passa de cinco sao problemas DISTINTOS — so ficam fora da frase, e a
// contagem diz quantos (a linha tecnica corta no mesmo ponto, com "+N").
const FLEET_LISTED = 5;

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
 *
 * O QUE ELE NAO PODE FAZER E INVENTAR A CAUSA. Ate 17/09/2026 este texto
 * afirmava "por causa de uma configuracao errada" para QUALQUER falha de
 * partida, e so uma parte delas e configuracao. Sao dois mundos opostos:
 *
 *  - `WatchdogConfigError` reprovou uma variavel NOMEADA, e o codigo diz qual
 *    (`MENU_STATUS_URL_INVALID`). Ali "configuracao errada" e verdade e o
 *    detalhe tecnico aponta o lugar exato do conserto.
 *  - O generico `WATCHDOG_SCHEDULED_FAILED` significa o CONTRARIO: o programa
 *    quebrou antes de reprovar configuracao nenhuma. A causa existe num lugar
 *    so, a linha `WATCHDOG_SCHEDULED_FAILED code=... reason=<...>` no log do
 *    Worker. Mandar o suporte "corrigir a configuracao" nesse caso e mandar
 *    procurar onde a resposta nao esta — foi o que aconteceu no alerta de
 *    17/09/2026, que chegou culpando uma configuracao que ninguem tinha
 *    mexido.
 *
 * Quem sabe a diferenca e quem pegou a excecao, entao ela chega aqui como
 * `configFault` em vez de ser adivinhada a partir do texto do codigo.
 */
export function renderScheduledFailureMessage({
  code,
  environment,
  observedAt,
  configFault = false,
}) {
  const cause = configFault
    ? "O programa que vigia o restaurante não conseguiu nem começar, por causa de uma configuração errada dele mesmo — o detalhe técnico no fim desta mensagem diz qual."
    : "O programa que vigia o restaurante quebrou antes de começar, e ele mesmo não soube dizer por quê — não é uma configuração que ele saiba apontar.";
  const action = configFault
    ? "O que fazer: chame o suporte e mostre esta mensagem. As telas e o cardápio podem estar funcionando normalmente; quem está cego é o aviso."
    : "O que fazer: chame o suporte, mostre esta mensagem e peça para lerem o registro do próprio vigia — o motivo está lá, não aqui. As telas e o cardápio podem estar funcionando normalmente; quem está cego é o aviso.";
  const technicalParts = [`erro=${code}`, `ambiente=${environment}`];
  if (!configFault) {
    technicalParts.push(
      "causa=só no registro do Worker (WATCHDOG_SCHEDULED_FAILED)",
    );
  }
  technicalParts.push("guia=observability-watchdog");
  return clamp(
    [
      "🔴 URGENTE — O vigia do sistema parou de rodar",
      `${cause} Enquanto ele estiver assim, NENHUM aviso automático chega aqui — nem se algo quebrar de verdade.`,
      `Detectado em ${formatInstant(observedAt)}.`,
      action,
      `Detalhe técnico: ${technicalParts.join(" | ")}`,
    ].join("\n"),
    DISCORD_CONTENT_LIMIT,
  );
}

function describe(alert) {
  const check = typeof alert.check === "string" ? alert.check : "";
  const byCheckAndCode = BY_CHECK_AND_CODE.get(`${check}:${alert.code}`);
  if (byCheckAndCode) {
    return check === "api-ready" && alert.code === "READY_FLEET_DOWN"
      ? readinessFleet(byCheckAndCode, alert)
      : byCheckAndCode;
  }
  const byCode = BY_CODE.get(alert.code);
  if (byCode) return byCode;
  if (check === "backup-r2") return BACKUP_DEFAULT;
  if (check.startsWith("deadman-"))
    return deadman(check.slice("deadman-".length));
  if (check === "api-fleet") {
    return alert.code === "RECOVERED"
      ? FLEET_RECOVERED
      : fleet(BY_CHECK.get(check), alert);
  }
  return BY_CHECK.get(ALIASES.get(check) ?? check) ?? FALLBACK;
}

// O "resolvido" da frota nao pode afirmar defeito: o aviso que ele fecha pode
// ter sido o neutro "o vigia nao conseguiu conferir as pecas", e um fecho que
// diz "esta com defeito: resolvido" contaria ao dono algo que ninguem viu.
const FLEET_RECOVERED = Object.freeze({
  title: "As peças internas do sistema voltaram a responder",
});

/**
 * A SONDA DA FROTA DIZ QUAL PECA — OU DIZ QUE NAO SABE.
 *
 * Com a lista, o dono le o nome e o estado de cada peca. Sem ela (timeout,
 * pagina de erro do proxy, corpo sem `problems`), o vigia NAO sabe qual peca
 * esta com problema, nem se alguma esta: a consulta pode ter falhado sozinha.
 * Ate a tarefa 138 esse caso afirmava "uma parte interna esta degradada" —
 * uma certeza que o vigia nunca teve.
 */
function fleet(base, alert) {
  const tokens = safeFleetProblems(alert.fleetProblems);
  if (!tokens) {
    return {
      title: "O vigia não conseguiu conferir as peças internas do sistema",
      what: "A consulta que lista as peças internas (fila de pedidos, impressão, integrações e processamento) falhou ou voltou sem dizer qual está com problema. O vigia não sabe se é uma peça parada ou só a própria consulta.",
      action: base.action,
    };
  }
  const machines = [
    ...new Set(
      tokens
        .map((token) => token.split(":")[0])
        .filter((component) => FLEET_MACHINES.includes(component)),
    ),
  ];
  const title =
    machines.length === 1
      ? `${base.title}: ${fleetLabel(machines[0]).short}`
      : machines.length > 1
        ? "Mais de uma peça interna do sistema está com defeito"
        : "O sistema informou um problema nas peças internas";
  return {
    title,
    what: `O sistema ainda responde e informou o que está com problema: ${fleetList(tokens)}.`,
    action: base.action,
  };
}

/**
 * A readiness de hoje nao publica a frota; a de antes publicava. Com lista,
 * ela diz qual peca; sem lista, diz que esta verificacao nao sabe qual.
 */
function readinessFleet(base, alert) {
  const tokens = safeFleetProblems(alert.fleetProblems);
  return {
    ...base,
    what: tokens
      ? `As telas e o caixa continuam funcionando e o pedido lançado é gravado. Por trás, o sistema informou: ${fleetList(tokens)}.`
      : "As telas e o caixa continuam funcionando e o pedido lançado é gravado. Um dos processos internos que o sistema usa por trás não está dando sinal, e esta verificação não diz qual.",
  };
}

function fleetList(tokens) {
  const shown = tokens.slice(0, FLEET_LISTED).map((token) => {
    const [component, state] = token.split(":");
    const text = FLEET_STATE_TEXT.get(state) ?? FLEET_STATE_TEXT.get("unknown");
    return `${fleetLabel(component).long} ${text}`;
  });
  const rest = tokens.length - shown.length;
  if (rest > 0) {
    shown.push(`e mais ${rest} ${rest === 1 ? "problema" : "problemas"}`);
  }
  return shown.join("; ");
}

function fleetLabel(component) {
  return FLEET_PART_LABELS.get(component) ?? FLEET_PART_LABELS.get("unknown");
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
  // O CODIGO DIZ O QUE REPROVOU; O MOTIVO DIZ PARA QUEM TELEFONAR.
  //
  // `FLEET_JOBS_DOWN` sozinho descreve cinco situacoes que exigem cinco acoes
  // diferentes — configuracao errada, Redis fora, worker sem batimento. Um
  // episodio de 55 minutos as 23:00 em 08/09/2026 chegou assim e ficou sem
  // diagnostico. O campo so entra quando a rota soube explicar; alerta sem
  // motivo continua com o texto que o dono ja aprendeu a ler.
  if (alert.diagnostic) parts.push(`motivo=${alert.diagnostic}`);
  // Os mesmos tokens da frase do dono, crus, para quem for consertar: o nome
  // do servico e o `kind` da API, os dois de lista fechada. So entra quando a
  // lista existe; o corte e o mesmo da frase, e o "+N" diz que ha mais.
  const fleetProblems = safeFleetProblems(alert.fleetProblems);
  if (fleetProblems) {
    const shown = fleetProblems.slice(0, FLEET_LISTED);
    const rest = fleetProblems.length - shown.length;
    parts.push(
      `peças=${[...shown, ...(rest > 0 ? [`+${rest}`] : [])].join(",")}`,
    );
  }
  if (alert.releaseSha) parts.push(`versão=${alert.releaseSha}`);
  // SEM O ESPERADO, "versao=" NAO E INFORMACAO — E UM NUMERO SOLTO.
  //
  // Em 26/08/2026 dois SEV2 de divergencia chegaram dizendo
  // `versão=f4875ba0d63f` e nada mais. Aquele SHA era o HEAD de `origin/main`:
  // a API estava certa, quem tinha ficado para tras era o vigia. Sem o outro
  // lado da conta o dono nao tinha como perceber isso, e a acao que a mensagem
  // oferecia era reverter — o que teria tirado producao de cima da versao boa.
  // Um alerta de divergencia que so publica um dos dois SHAs troca um deploy
  // incompleto por uma decisao no escuro.
  //
  // O campo so entra quando existe: alerta sem divergencia nao ganha coluna
  // nova, e o texto que o dono ja aprendeu a ler continua identico.
  if (alert.expectedReleaseSha) {
    parts.push(`versão esperada=${alert.expectedReleaseSha}`);
  }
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
