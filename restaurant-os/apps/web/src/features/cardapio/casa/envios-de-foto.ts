/*
 * O REGISTRO DOS ENVIOS DE FOTO, fora dos componentes e sem o cliente de
 * envio. Quem so precisa saber se ha foto subindo, ou foto que nao foi salva
 * (o selo do resumo e a guarda de saida, em casa-gravacao-resumo.ts), le
 * daqui sem carregar lib/product-media-upload.ts. O envio de verdade mora em
 * use-gravacao.ts, que escreve aqui e reexporta o que sempre exportou.
 * Comentario sem acento (catraca de i18n).
 */

export type FaseDoEnvio = "preparando" | "enviando" | "conferindo";

/**
 * O envio em andamento: a fase, quanto subiu (0 a 100) e se passou do tempo
 * esperado. `gravando`: a foto ja subiu e o PATCH dela saiu; daqui em diante
 * cancelar nao desfaz mais nada (o "Cancelar envio" sai).
 */
export type EnvioEmCurso = { fase: FaseDoEnvio; porcento: number; lento: boolean; gravando?: boolean };

/** Os erros curtos do envio (conceito 5.2): cada um vira uma frase de `cardapio.casa.comum.foto.erro`. */
export type CodigoDoErroDaFoto = "grande" | "tipo" | "ler" | "megapixels" | "rede" | "permissao" | "muitos" | "desligado";

export type RegistroDoEnvio = {
  envio: EnvioEmCurso | null;
  erro: CodigoDoErroDaFoto | null;
  cancelado: boolean;
  /** O arquivo do ultimo envio (o "Tentar de novo" manda de novo). */
  arquivo: File | null;
  /**
   * A foto que subiu e NAO foi gravada no produto (o servidor recusou o PATCH,
   * ou o produto seguiu ocupado): o campo diz "Nao foi salvo" mesmo numa
   * montagem nova, e o "Tentar de novo" refaz so o PATCH com este endereco.
   */
  semGravar: string | null;
  vez: number;
};

export const SEM_ENVIO: RegistroDoEnvio = { envio: null, erro: null, cancelado: false, arquivo: null, semGravar: null, vez: 0 };

const registros = new Map<string, RegistroDoEnvio>();
const controles = new Map<string, AbortController>();
const ouvintes = new Set<() => void>();
let vezDosEnvios = 0;

function avisar() {
  for (const ouvinte of [...ouvintes]) ouvinte();
}

/** Ouve os envios de foto (comecou, mudou de fase, terminou). Devolve quem para de ouvir. */
export function assinarEnvios(ouvinte: () => void): () => void {
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
  };
}

export function lerRegistro(chave: string): RegistroDoEnvio {
  return registros.get(chave) ?? SEM_ENVIO;
}

export function escrever(chave: string, registro: RegistroDoEnvio) {
  registros.set(chave, registro);
  avisar();
}

/** Muda o registro so se ele ainda e o do mesmo envio (`vez`). */
export function mudar(chave: string, vez: number, mudanca: (atual: RegistroDoEnvio) => RegistroDoEnvio) {
  const atual = lerRegistro(chave);
  if (atual.vez !== vez) return;
  escrever(chave, mudanca(atual));
}

/** A vez de um envio novo (o registro de uma vez antiga nao muda mais). */
export function proximaVez(): number {
  vezDosEnvios += 1;
  return vezDosEnvios;
}

export function guardarControle(chave: string, controle: AbortController) {
  controles.set(chave, controle);
}

/** Solta o controle so se ainda e o deste envio. */
export function soltarControle(chave: string, controle: AbortController) {
  if (controles.get(chave) === controle) controles.delete(chave);
}

/** A chave do envio da foto de um produto. */
export function chaveDoEnvioDoProduto(produtoId: string): string {
  return `produto:${produtoId}`;
}

/** A chave do envio da foto de uma opcao (ou de um sabor). */
export function chaveDoEnvioDaOpcao(grupoId: string, opcaoId: string): string {
  return `opcao:${grupoId}:${opcaoId}`;
}

/** Quantos envios de foto estao subindo agora (o selo diz "Salvando..." e a guarda de saida espera). */
export function enviosEmCurso(): number {
  let total = 0;
  for (const registro of registros.values()) if (registro.envio) total += 1;
  return total;
}

/** Cancela o envio em andamento desta chave ("Cancelar envio"); a foto de antes continua. */
export function cancelarEnvio(chave: string): void {
  controles.get(chave)?.abort();
}
