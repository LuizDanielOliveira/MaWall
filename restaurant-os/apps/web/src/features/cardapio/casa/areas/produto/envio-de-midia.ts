import { useCallback, useSyncExternalStore } from "react";
import { authenticationTransitionPending, onAuthenticationTransition } from "../../../../../lib/authorization-session";
import {
  productUploadErrorKey,
  uploadProductMedia,
  validateProductMediaFile,
  type ProductMediaKind,
} from "../../../../../lib/product-media-upload";
import {
  assinarEnvios,
  escrever,
  guardarControle,
  lerRegistro,
  mudar,
  proximaVez,
  soltarControle,
  type CodigoDoErroDaFoto,
  type FaseDoEnvio,
  type RegistroDoEnvio,
} from "../../envios-de-foto";
import { ENVIO_LENTO_MS } from "../../use-gravacao";

/*
 * O ENVIO DA GALERIA E DO VIDEO (conceito 5.2: "varias de uma vez, ate
 * completar 7"; "MP4 ou WebM ate 50 MB, sem conversao"). O mesmo caminho da
 * foto de capa (`lib/product-media-upload`: prepara no aparelho, pede o
 * bilhete, envia com o andamento e confirma) e o mesmo registro dos envios
 * (envios-de-foto.ts), com chaves proprias ("galeria:ID", "video:ID"): o selo
 * do resumo diz "Salvando..." enquanto sobe, a saida espera, e o envio
 * sobrevive a "Proximo" (o alvo e o produto do momento em que comecou; o PATCH
 * le o produto mais novo do cache quando a foto sobe).
 * A galeria manda os arquivos um de cada vez (o aparelho decodifica uma foto
 * por vez) e grava cada um que sobe: o que subiu nao se perde se o seguinte
 * falhar. O que subiu e nao foi gravado fica em `semGravar` e para a fila
 * (o campo diz "Nao foi salvo - Tentar de novo" com ele, `useRecusaDaMidia`).
 * Cancelar desiste do que falta; o que ja gravou fica.
 * Comentario sem acento (catraca de i18n).
 */

export function chaveDaGaleria(produtoId: string): string {
  return `galeria:${produtoId}`;
}

export function chaveDoVideo(produtoId: string): string {
  return `video:${produtoId}`;
}

/** Quantos arquivos o envio da galeria tem e em qual esta (para "Enviando 2 de 3"). */
const filas = new Map<string, { atual: number; total: number }>();

const ETAPA: Readonly<Record<string, FaseDoEnvio>> = { preparing: "preparando", uploading: "enviando", confirming: "conferindo" };
const LIMITE_DE_PIXELS = 50_000_000;
const ESPERA_DA_MEDIDA_MS = 5000;
const VEZ_TENTATIVAS = 20;
const VEZ_ESPERA_MS = 150;

function cancelado(falha: unknown, sinal: AbortSignal): boolean {
  return sinal.aborted || (falha instanceof Error && falha.name === "AbortError");
}

/** Quantos pixels a foto tem (le so o tamanho); null quando o aparelho nao consegue ler. */
function pixelsDe(arquivo: File): Promise<number | null> {
  if (typeof Image === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return Promise.resolve(null);
  return new Promise((resolver) => {
    const endereco = URL.createObjectURL(arquivo);
    const imagem = new Image();
    const fim = (valor: number | null) => {
      window.clearTimeout(prazo);
      imagem.onload = null;
      imagem.onerror = null;
      imagem.src = "";
      URL.revokeObjectURL(endereco);
      resolver(valor);
    };
    const prazo = window.setTimeout(() => fim(null), ESPERA_DA_MEDIDA_MS);
    imagem.onload = () => fim(imagem.naturalWidth * imagem.naturalHeight || null);
    imagem.onerror = () => fim(null);
    imagem.src = endereco;
  });
}

/** O erro curto da validacao do arquivo, antes de enviar (o mesmo da foto de capa). */
export function codigoDaValidacao(falha: unknown): CodigoDoErroDaFoto {
  const chave = productUploadErrorKey(falha);
  if (chave === "size") return "grande";
  if (chave === "type") return "tipo";
  return "ler";
}

/** O erro curto de uma falha do envio (a validacao ja passou). */
async function codigoDoErro(falha: unknown, arquivo: File, tipo: ProductMediaKind): Promise<CodigoDoErroDaFoto> {
  const chave = productUploadErrorKey(falha);
  if (chave === "type") return "tipo";
  if (chave === "configuration") return "desligado";
  if (chave === "permission") return "permissao";
  if (chave === "rate") return "muitos";
  if (chave === "size") return tipo === "PRODUCT_VIDEO" ? "grande" : "ler";
  if (chave === "image") {
    const pixels = await pixelsDe(arquivo);
    return pixels !== null && pixels > LIMITE_DE_PIXELS ? "megapixels" : "ler";
  }
  return "rede";
}

/** Espera o produto parar de gravar (ate 3 s) e grava: a acao recusa calada quem grava outra coisa. */
export async function gravarNaVez(livre: () => boolean, fazer: () => Promise<boolean>, sinal?: AbortSignal): Promise<boolean> {
  for (let tentativa = 0; tentativa < VEZ_TENTATIVAS && !livre(); tentativa++) {
    if (sinal?.aborted) return false;
    await new Promise((resolve) => window.setTimeout(resolve, VEZ_ESPERA_MS));
  }
  if (sinal?.aborted) return false;
  try {
    return await fazer();
  } catch {
    return false;
  }
}

/**
 * Envia os arquivos desta chave, um de cada vez; cada um que sobe chama
 * `aoSubir(url)` (o PATCH da galeria ou do video). Um envio por chave de cada
 * vez. O arquivo recusado antes de enviar (grande, tipo) diz o erro e segue
 * para o proximo; a falha do envio para a fila (o "Tentar de novo" manda de
 * novo o arquivo que falhou). Cancelar ou trocar de login aborta o resto.
 */
export async function enviarMidias(
  chave: string,
  arquivos: readonly File[],
  tipo: ProductMediaKind,
  aoSubir: (url: string, sinal: AbortSignal) => Promise<boolean>,
): Promise<void> {
  if (lerRegistro(chave).envio || !arquivos.length) return;
  const controle = new AbortController();
  guardarControle(chave, controle);
  const soltarLogin = onAuthenticationTransition(() => {
    if (authenticationTransitionPending()) controle.abort();
  });
  let erro: CodigoDoErroDaFoto | null = null;
  try {
    for (let indice = 0; indice < arquivos.length; indice++) {
      if (controle.signal.aborted) break;
      const arquivo = arquivos[indice];
      try {
        validateProductMediaFile(arquivo, tipo);
      } catch (falha) {
        erro = codigoDaValidacao(falha);
        continue;
      }
      filas.set(chave, { atual: indice + 1, total: arquivos.length });
      const vez = proximaVez();
      escrever(chave, { envio: { fase: "preparando", porcento: 0, lento: false }, erro: null, cancelado: false, arquivo, semGravar: null, vez });
      const relogio = window.setTimeout(() => {
        mudar(chave, vez, (atual) => (atual.envio ? { ...atual, envio: { ...atual.envio, lento: true } } : atual));
      }, ENVIO_LENTO_MS);
      try {
        const url = await uploadProductMedia(arquivo, tipo, {
          signal: controle.signal,
          onProgress: (etapa, porcento) => {
            if (controle.signal.aborted) return;
            const fase = ETAPA[etapa] ?? "enviando";
            mudar(chave, vez, (atual) =>
              atual.envio ? { ...atual, envio: { fase, porcento: Math.max(0, Math.min(100, porcento)), lento: atual.envio.lento } } : atual,
            );
          },
        });
        window.clearTimeout(relogio);
        if (controle.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
        mudar(chave, vez, (atual) => (atual.envio ? { ...atual, envio: { fase: "conferindo", porcento: 100, lento: atual.envio.lento, gravando: true } } : atual));
        const gravou = await aoSubir(url, controle.signal);
        /* Cancelado enquanto o PATCH esperava a vez: nada foi gravado, o de antes continua. */
        if (!gravou && controle.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
        mudar(chave, vez, (atual) => ({ ...atual, envio: null, semGravar: gravou ? null : url }));
        /* Subiu e nao foi gravado: a fila para aqui, e o campo diz "Nao foi salvo - Tentar de novo" com
           este endereco (o arquivo seguinte apagaria o registro dele). */
        if (!gravou) break;
      } catch (falha) {
        window.clearTimeout(relogio);
        if (cancelado(falha, controle.signal)) {
          mudar(chave, vez, (atual) => ({ ...atual, envio: null, erro: null, cancelado: true }));
          break;
        }
        const codigo = await codigoDoErro(falha, arquivo, tipo);
        mudar(chave, vez, (atual) => ({ ...atual, envio: null, erro: codigo, cancelado: false, arquivo }));
        erro = null;
        break;
      }
    }
  } finally {
    filas.delete(chave);
    soltarLogin();
    soltarControle(chave, controle);
    /* O arquivo recusado antes de enviar fica dito no lugar (nada subiu). */
    if (erro) {
      const atual = lerRegistro(chave);
      if (!atual.envio && !atual.erro) escrever(chave, { ...atual, erro, cancelado: false, arquivo: null, vez: proximaVez() });
    }
  }
}

/** Esquece o erro e o cancelado de um envio (a pessoa tentou outra coisa). */
export function esquecerEnvio(chave: string): void {
  const atual = lerRegistro(chave);
  if (atual.envio || !(atual.erro || atual.cancelado || atual.semGravar)) return;
  escrever(chave, { ...atual, erro: null, cancelado: false, semGravar: null });
}

/** O registro vivo desta chave e, na galeria, em qual arquivo da fila ele esta. */
export function useEnvioDeMidia(chave: string): RegistroDoEnvio & { fila: { atual: number; total: number } | null } {
  const ler = useCallback(() => lerRegistro(chave), [chave]);
  const registro = useSyncExternalStore(assinarEnvios, ler, ler);
  return { ...registro, fila: registro.envio ? (filas.get(chave) ?? null) : null };
}
