import { ApiError, api } from "./api";

/**
 * Ligar e desligar o aviso de alerta FORA da tela, neste aparelho.
 *
 * O QUE ISTO RESOLVE. O sistema detecta o problema, grava e mostra na Central
 * Operacional — e para por ai. Se o caixa nao fechar as 21h de sabado e ninguem
 * estiver com a tela aberta, o alerta fica sozinho ate segunda. Aqui o aparelho
 * pede para ser avisado mesmo com o sistema fechado.
 *
 * POR QUE WEB PUSH. E-mail e WhatsApp dependem de provedor com conta e
 * credencial que ainda nao existem. Web Push nao depende de conta nenhuma: as
 * chaves sao geradas no proprio servidor. E o unico canal que hoje alcanca uma
 * pessoa com o celular no bolso.
 *
 * POR QUE TODA SAIDA DAQUI CARREGA UM MOTIVO (16/08/2026). A versao anterior
 * devolvia so o estado final, e quem chamava tinha um `catch` que recarregava o
 * estado do zero. O resultado, medido em producao: o dono clicava em "Ligar
 * neste aparelho", QUALQUER passo falhava, o estado voltava a ser "DESLIGADO" —
 * exatamente o texto que ja estava na tela — e a tela nao mudava um pixel.
 * "Eu to clicando e n ta fazendo nada." Nao era o botao que estava morto: era o
 * erro que era apagado antes de chegar aos olhos de alguem.
 *
 * Foi medido em 16/08/2026, com permissao concedida e contra a producao real,
 * que o encanamento funciona: o service worker ativa no escopo `/`,
 * `pushManager.subscribe` devolve um endpoint do `fcm.googleapis.com` com
 * `p256dh` e `auth`, e a chave VAPID do servidor e valida. Ou seja, quando o
 * botao falha, ele falha por CONDICAO DO APARELHO — permissao, rede, sessao —, e
 * nenhuma dessas condicoes o codigo pode adivinhar. Ele so pode CONTAR.
 */

export type EstadoDoAvisoExterno =
  | "NAO_SUPORTADO"
  | "SERVIDOR_SEM_CHAVE"
  | "PERMISSAO_NEGADA"
  /**
   * Diferente de negada: o navegador perguntou e a pessoa fechou sem responder.
   * Separar as duas importa porque a saida e outra — "libere nas configuracoes
   * do navegador" e um conselho inutil para quem so precisa clicar em "Permitir"
   * no aviso que aparece.
   */
  | "PERMISSAO_SEM_RESPOSTA"
  | "DESLIGADO"
  | "LIGADO";

/**
 * O motivo de um clique nao ter conseguido o que pediu.
 *
 * `chave` e i18n porque quem le e o dono do restaurante. `detalhe` e o nome
 * tecnico do erro, curto, para a linha de apoio — e o que permite alguem dizer
 * "e AbortError" em vez de "nao funciona". Nunca carrega token nem chave.
 */
export type FalhaDoAviso = {
  chave: string;
  detalhe: string | null;
};

export type ResultadoDoAviso = {
  estado: EstadoDoAvisoExterno;
  /** `null` significa que o pedido foi atendido. Falha nenhuma sai daqui muda. */
  falha: FalhaDoAviso | null;
};

/** Quanto esperamos o service worker ativar antes de desistir e explicar. */
const LIMITE_DO_SERVICE_WORKER_MS = 15_000;

const ok = (estado: EstadoDoAvisoExterno): ResultadoDoAviso => ({
  estado,
  falha: null,
});

const comFalha = (
  estado: EstadoDoAvisoExterno,
  chave: string,
  detalhe: string | null = null,
): ResultadoDoAviso => ({ estado, falha: { chave, detalhe } });

/**
 * O nome tecnico do erro, sem vazar corpo de resposta nem credencial.
 *
 * `ApiError` vira "HTTP 403" e nao a mensagem do servidor: a mensagem pode
 * carregar detalhe interno, e o status ja e o suficiente para alguem agir.
 */
function detalheDoErro(erro: unknown): string {
  if (erro instanceof ApiError) {
    return erro.status === 0 ? "rede indisponivel" : `HTTP ${erro.status}`;
  }
  if (erro instanceof Error) {
    return erro.name === "Error" ? erro.message.slice(0, 120) : erro.name;
  }
  return "erro desconhecido";
}

/**
 * O navegador consegue receber aviso fora da tela?
 *
 * A checagem e das TRES pecas, e nao so de `Notification`: iOS mostrou por anos
 * a API de notificacao sem Push nenhum por tras, e testar so a primeira faria a
 * tela oferecer um botao que nunca funcionaria naquele aparelho.
 */
export function navegadorSuportaAviso(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/**
 * A chave publica vem em base64url e o navegador exige bytes.
 *
 * O `+` e o `/` do base64 comum viram `-` e `_` no base64url; desfazer essa
 * troca antes de decodificar e obrigatorio — sem isso, `atob` aceita a string,
 * devolve bytes errados e a inscricao falha com um erro que nao explica nada.
 */
function chaveParaBytes(base64url: string): ArrayBuffer {
  const preenchimento = "=".repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + preenchimento).replace(/-/g, "+").replace(/_/g, "/");
  const binario = window.atob(base64);
  // O buffer e criado ANTES da view, e e ele que sai daqui: `Uint8Array` sozinho
  // tipa como `ArrayBufferLike`, que abrange `SharedArrayBuffer` — e a assinatura
  // de `applicationServerKey` nao aceita memoria compartilhada.
  const buffer = new ArrayBuffer(binario.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i);
  return buffer;
}

function rotuloDoAparelho(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/i.test(ua)) return "iPhone/iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  return "Este aparelho";
}

/**
 * Espera o service worker ativar, mas nao para sempre.
 *
 * `navigator.serviceWorker.ready` NAO tem timeout: se o worker nunca instala, a
 * promessa fica pendente pelo resto da vida da aba. Quem chamava ficava com o
 * botao girando, o guarda de "ocupado" recusava os cliques seguintes e a tela
 * nao dizia nada — o desenho perfeito de um botao morto.
 */
async function serviceWorkerPronto(): Promise<ServiceWorkerRegistration | null> {
  let expirou: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        expirou = setTimeout(() => resolve(null), LIMITE_DO_SERVICE_WORKER_MS);
      }),
    ]);
  } finally {
    if (expirou) clearTimeout(expirou);
  }
}

export async function consultarEstado(
  token: string,
): Promise<ResultadoDoAviso> {
  if (!navegadorSuportaAviso()) return ok("NAO_SUPORTADO");

  let chave: { configured: boolean; publicKey: string | null };
  try {
    chave = await api.alertPushPublicKey(token);
  } catch (erro) {
    // NAO devolve "NAO_SUPORTADO" como antes: o navegador suporta, quem nao
    // respondeu foi o servidor. Dizer "este navegador nao recebe aviso" manda a
    // pessoa procurar defeito no aparelho dela por um problema que e nosso.
    return comFalha("DESLIGADO", "statusUnavailable", detalheDoErro(erro));
  }

  if (!chave.configured || !chave.publicKey) return ok("SERVIDOR_SEM_CHAVE");
  if (Notification.permission === "denied") return ok("PERMISSAO_NEGADA");

  const registro = await navigator.serviceWorker.getRegistration();
  const inscricao = await registro?.pushManager.getSubscription();
  return ok(inscricao ? "LIGADO" : "DESLIGADO");
}

/**
 * Liga o aviso neste aparelho.
 *
 * A ORDEM IMPORTA: pedir permissao ANTES de inscrever. O navegador so entrega
 * uma inscricao valida com permissao concedida, e pedir depois deixaria um
 * registro pela metade — o servidor acharia que avisa e o aparelho nunca
 * receberia.
 *
 * `aoPedirPermissao` existe porque `Notification.requestPermission()` fica
 * PENDENTE enquanto o aviso do navegador estiver aberto, e esse aviso e uma
 * bolha discreta perto da barra de endereco que passa despercebida com
 * facilidade. Sem esse gancho, o unico sinal na tela seria um botao girando —
 * de novo, "nao ta fazendo nada". Com ele, a tela consegue dizer "responda ao
 * pedido do navegador" no exato instante em que o pedido aparece.
 */
export async function ligarAviso(
  token: string,
  aoPedirPermissao?: () => void,
): Promise<ResultadoDoAviso> {
  if (!navegadorSuportaAviso()) return ok("NAO_SUPORTADO");

  let chave: { configured: boolean; publicKey: string | null };
  try {
    chave = await api.alertPushPublicKey(token);
  } catch (erro) {
    return comFalha("DESLIGADO", "serverUnreachable", detalheDoErro(erro));
  }
  if (!chave.configured || !chave.publicKey) return ok("SERVIDOR_SEM_CHAVE");

  if (Notification.permission === "denied") return ok("PERMISSAO_NEGADA");

  let permissao: NotificationPermission;
  try {
    if (Notification.permission === "default") aoPedirPermissao?.();
    permissao = await Notification.requestPermission();
  } catch (erro) {
    // Firefox e Safari exigem gesto do usuario e RECUSAM a chamada quando a
    // ativacao expirou. Isso rejeita a promessa; engolir a rejeicao devolveria a
    // tela ao mesmo texto de antes.
    return comFalha("DESLIGADO", "permissionRequestFailed", detalheDoErro(erro));
  }

  if (permissao === "denied") return ok("PERMISSAO_NEGADA");
  if (permissao !== "granted") return ok("PERMISSAO_SEM_RESPOSTA");

  // `ready` e nao `getRegistration`: logo depois de um deploy o worker novo
  // ainda esta instalando, e inscrever num registro que vai ser substituido
  // produz uma inscricao orfa — gravada no servidor e morta no aparelho.
  const registro = await serviceWorkerPronto();
  if (!registro) return comFalha("DESLIGADO", "serviceWorkerTimeout");

  let inscricao: PushSubscription;
  try {
    inscricao = await registro.pushManager.subscribe({
      // Obrigatorio `true` nos navegadores atuais: significa "todo push vai gerar
      // um aviso visivel". E o que impede um site de usar o canal para rodar
      // codigo em segundo plano sem a pessoa saber.
      userVisibleOnly: true,
      applicationServerKey: chaveParaBytes(chave.publicKey),
    });
  } catch (erro) {
    // Aqui moram os erros que mais confundem: `AbortError` quando o servico de
    // push do navegador nao responde, `InvalidStateError` quando ja existe uma
    // inscricao com OUTRA chave. Nenhum deles diz nada sozinho na tela.
    return comFalha("DESLIGADO", "subscribeFailed", detalheDoErro(erro));
  }

  const json = inscricao.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    await inscricao.unsubscribe().catch(() => undefined);
    return comFalha("DESLIGADO", "subscriptionIncomplete");
  }

  let resposta: { subscribed: boolean; reason?: string };
  try {
    resposta = await api.alertPushSubscribe(token, {
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      deviceLabel: rotuloDoAparelho(),
    });
  } catch (erro) {
    // Desfaz no navegador o que o servidor nao registrou. Sem isto o aparelho
    // fica inscrito num servico de push que ninguem consulta, e a proxima
    // consulta de estado responderia "LIGADO" para um canal que nao existe.
    await inscricao.unsubscribe().catch(() => undefined);
    return comFalha("DESLIGADO", "serverRefused", detalheDoErro(erro));
  }

  // O servidor pode RECUSAR sem erro de rede — `SEM_FILIAL_ATIVA` e o caso real.
  // A versao anterior ignorava este corpo e dizia "LIGADO" mesmo assim: o dono
  // ficaria certo de que seria avisado, e nao seria. Mentir para o lado do
  // silencio e o pior dos dois lados.
  if (!resposta.subscribed) {
    await inscricao.unsubscribe().catch(() => undefined);
    return comFalha("DESLIGADO", "serverRefused", resposta.reason ?? null);
  }

  return ok("LIGADO");
}

/**
 * Desliga neste aparelho.
 *
 * Avisa o servidor ANTES de cancelar no navegador. Na ordem inversa, uma falha
 * de rede no meio deixaria o registro vivo no servidor e morto aqui — e o dono
 * continuaria contando com um aviso que nao chega mais.
 */
export async function desligarAviso(token: string): Promise<ResultadoDoAviso> {
  const registro = await navigator.serviceWorker.getRegistration();
  const inscricao = await registro?.pushManager.getSubscription();
  if (!inscricao) return ok("DESLIGADO");

  try {
    await api.alertPushUnsubscribe(token, { endpoint: inscricao.endpoint });
  } catch (erro) {
    // Continua LIGADO de proposito: o servidor ainda tem o registro e ainda vai
    // mandar. Dizer "desligado" aqui seria prometer um silencio que nao existe.
    return comFalha("LIGADO", "unsubscribeFailed", detalheDoErro(erro));
  }

  await inscricao.unsubscribe().catch(() => undefined);
  return ok("DESLIGADO");
}
