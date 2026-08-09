import { api } from "./api";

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
 */

export type EstadoDoAvisoExterno =
  | "NAO_SUPORTADO"
  | "SERVIDOR_SEM_CHAVE"
  | "PERMISSAO_NEGADA"
  | "DESLIGADO"
  | "LIGADO";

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

export async function consultarEstado(
  token: string,
): Promise<EstadoDoAvisoExterno> {
  if (!navegadorSuportaAviso()) return "NAO_SUPORTADO";

  const chave = await api.alertPushPublicKey(token);
  if (!chave.configured || !chave.publicKey) return "SERVIDOR_SEM_CHAVE";
  if (Notification.permission === "denied") return "PERMISSAO_NEGADA";

  const registro = await navigator.serviceWorker.getRegistration();
  const inscricao = await registro?.pushManager.getSubscription();
  return inscricao ? "LIGADO" : "DESLIGADO";
}

/**
 * Liga o aviso neste aparelho.
 *
 * A ORDEM IMPORTA: pedir permissao ANTES de inscrever. O navegador so entrega
 * uma inscricao valida com permissao concedida, e pedir depois deixaria um
 * registro pela metade — o servidor acharia que avisa e o aparelho nunca
 * receberia.
 */
export async function ligarAviso(
  token: string,
): Promise<EstadoDoAvisoExterno> {
  if (!navegadorSuportaAviso()) return "NAO_SUPORTADO";

  const chave = await api.alertPushPublicKey(token);
  if (!chave.configured || !chave.publicKey) return "SERVIDOR_SEM_CHAVE";

  const permissao = await Notification.requestPermission();
  if (permissao !== "granted") return "PERMISSAO_NEGADA";

  // `ready` e nao `getRegistration`: logo depois de um deploy o worker novo
  // ainda esta instalando, e inscrever num registro que vai ser substituido
  // produz uma inscricao orfa — gravada no servidor e morta no aparelho.
  const registro = await navigator.serviceWorker.ready;
  const inscricao = await registro.pushManager.subscribe({
    // Obrigatorio `true` nos navegadores atuais: significa "todo push vai gerar
    // um aviso visivel". E o que impede um site de usar o canal para rodar
    // codigo em segundo plano sem a pessoa saber.
    userVisibleOnly: true,
    applicationServerKey: chaveParaBytes(chave.publicKey),
  });

  const json = inscricao.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return "DESLIGADO";
  }

  await api.alertPushSubscribe(token, {
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    deviceLabel: rotuloDoAparelho(),
  });
  return "LIGADO";
}

/**
 * Desliga neste aparelho.
 *
 * Avisa o servidor ANTES de cancelar no navegador. Na ordem inversa, uma falha
 * de rede no meio deixaria o registro vivo no servidor e morto aqui — e o dono
 * continuaria contando com um aviso que nao chega mais.
 */
export async function desligarAviso(token: string): Promise<EstadoDoAvisoExterno> {
  const registro = await navigator.serviceWorker.getRegistration();
  const inscricao = await registro?.pushManager.getSubscription();
  if (!inscricao) return "DESLIGADO";

  await api.alertPushUnsubscribe(token, { endpoint: inscricao.endpoint });
  await inscricao.unsubscribe().catch(() => undefined);
  return "DESLIGADO";
}
