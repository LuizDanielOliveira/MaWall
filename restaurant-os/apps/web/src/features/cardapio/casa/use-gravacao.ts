import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierGroup, Product } from "../../../lib/api";
import { authenticationTransitionPending, onAuthenticationTransition } from "../../../lib/authorization-session";
import { productUploadErrorKey, uploadProductMedia, validateProductMediaFile } from "../../../lib/product-media-upload";
import { formatTime } from "../../../ui/formatters";
import type { CardapioActions } from "../hooks/use-cardapio-actions";
import type { CasaGravacao, CasaTextosCampo, CasaTextosFoto } from "./casa-campos";
import * as contextoDaCasa from "./casa-contexto";
import { nomeCurto } from "./coluna/alcance";
import {
  SEM_ENVIO,
  assinarEnvios,
  cancelarEnvio,
  chaveDoEnvioDaOpcao,
  chaveDoEnvioDoProduto,
  escrever,
  guardarControle,
  lerRegistro,
  mudar,
  proximaVez,
  soltarControle,
  type CodigoDoErroDaFoto,
  type EnvioEmCurso,
  type FaseDoEnvio,
  type RegistroDoEnvio,
} from "./envios-de-foto";
import type { TextosDaChave } from "./pecas/ChaveDeVenda";
import type { TextosDoDesfazer } from "./pecas/DesfazerNoLugar";

const { useCasa } = contextoDaCasa;
/* O selo le a casa sem exigir que ela exista (o teste do proprio selo monta
   sem a casa); o duble dos testes de peca e de area so tem `useCasa`. */
const useCasaDoSelo: () => contextoDaCasa.CasaContexto | null =
  (contextoDaCasa as { useCasaSeHouver?: () => contextoDaCasa.CasaContexto | null }).useCasaSeHouver ?? contextoDaCasa.useCasa;

/*
 * O SELO DE GRAVACAO ligado as acoes de verdade do Cardapio
 * (`useCardapioActions`, `useCatalogActions`): "Salvando" enquanto grava,
 * "Salvo" quando o servidor aceitou, "Nao foi salvo" com a frase do servidor
 * quando recusou, e "Tentar de novo" repete o ultimo envio. As acoes recusam
 * mexer num produto que ja esta gravando outra coisa; aqui o campo ESPERA a
 * vez (como a foto da pagina de antes) em vez de perder a mudanca calado.
 *
 * O ENVIO DA FOTO (conceito 5.2, "A FOTO"; risco R6): as tres fases que o
 * botao mostra ("Preparando...", "Enviando 42%", "Conferindo..."), o
 * "Cancelar envio", o aviso de envio demorado e os erros curtos de cada caso.
 * O envio mora fora do componente (um registro por produto ou opcao): trocar
 * de produto ("Proximo", "Anterior") ou sair dele nao cancela a foto, e a
 * linha do produto mostra o andamento (`useEnvioEmCurso`). So cancelam o
 * "Cancelar envio" e a troca de login.
 *
 * O ALVO E PRESO QUANDO O ENVIO COMECA: o produto (ou o grupo e a opcao)
 * daquele momento. A pagina que vira para o proximo produto sem desmontar
 * ("Proximo") continua mostrando o andamento do produto certo, a foto que
 * subiu grava nele, e o selo do campo so pinta se o campo ainda e o daquele
 * produto. A foto que subiu e nao gravou fica no registro (`semGravar`): a
 * montagem nova do campo diz "Nao foi salvo", e o "Tentar de novo" refaz so
 * o PATCH.
 *
 * A FALHA POR FORA (`useFalhaPorFora`): a recusa de uma gravacao que a area
 * fez por fora das acoes da casa entra no selo e na pergunta de saida. Custo
 * e Producao usam este gancho. Canais tem duas excecoes que chamam
 * `gravacao.registrarFalha` direto: o preco do canal (use-preco-no-canal.ts),
 * cuja falha sobrevive ao campo, e Sem confirmacao (SemConfirmacao.tsx, com
 * a chave de use-sem-confirmacao.ts), cujo 409 nao e falha da casa. O Trazer tambem chama direto (a recusa fica
 * guardada fora do componente).
 *
 * Os textos de sempre dos campos e das pecas (`useTextosDoCampo`,
 * `useTextosDaFoto`, `useTextosDaChave`, `useTextosDoDesfazer`) saem do ramo
 * `cardapio.casa.comum`: as pecas nao tem texto proprio, e cada area nao
 * precisa repetir as frases.
 * Comentario sem acento (catraca de i18n).
 */

const VEZ_TENTATIVAS = 20;
const VEZ_ESPERA_MS = 150;

/**
 * Espera `livre()` (ate 3 s), ou ate o sinal desistir. Quem grava chama a acao
 * depois mesmo que o tempo acabe: a acao confere a vez de verdade (o `can`
 * dela) e recusa calada se o produto ainda grava. Assim o `livre` que ficou
 * velho (o campo saiu da tela e o retrato das acoes parou) nao segura a
 * gravacao para sempre.
 */
async function esperarVez(livre: () => boolean, sinal?: AbortSignal): Promise<void> {
  for (let tentativa = 0; tentativa < VEZ_TENTATIVAS; tentativa++) {
    if (sinal?.aborted || livre()) return;
    await new Promise((resolve) => window.setTimeout(resolve, VEZ_ESPERA_MS));
  }
}

/** Grava sem selo (o campo que pediu ja mostra outra coisa): espera a vez e chama a acao. */
async function gravarSemSelo(fazer: () => Promise<boolean>, livre?: () => boolean, sinal?: AbortSignal): Promise<boolean> {
  if (livre) await esperarVez(livre, sinal);
  if (sinal?.aborted) return false;
  try {
    return await fazer();
  } catch {
    return false;
  }
}

type Estado = "gravando" | "salvo" | "erro" | null;

/**
 * `erro` e a frase que o servidor deixou para este campo (ou a do envio).
 * `gravar(fazer, livre, sinal)` espera `livre()` antes de chamar `fazer`; o
 * sinal que desiste antes de `fazer` (o "Cancelar envio") tira o selo e nao
 * grava. `limpar` tira o selo e o "Tentar de novo" (o envio que a pessoa
 * cancelou nao e uma falha; o campo que passou a outro produto nao repete a
 * gravacao do anterior). `tentar` repete o ultimo envio e devolve a promessa
 * dele (undefined quando nao ha o que repetir).
 * `chave` (opcional) e a chave da falha deste campo em `gravacao.falhas`
 * ("produto:ID:price", "catalogo:modifier:ID:name"): com ela, a recusa que
 * este campo viu (ele tem o que repetir) registra o "Tentar de novo" da
 * pergunta de saida; o registro sai quando a falha some ou o campo desmonta.
 */
export function useGravacao(erro: string | null, chave?: string | null) {
  const [estado, setEstado] = useState<Estado>(null);
  /* A hora em que o servidor aceitou ("Salvo as 19:41"). */
  const [quando, setQuando] = useState<string | null>(null);
  const ultimo = useRef<{ fazer: () => Promise<boolean>; livre?: () => boolean } | null>(null);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  /* Duas gravacoes seguidas no mesmo campo: so a ULTIMA decide o selo (a
     primeira terminando depois nao pinta "Salvo" sobre a que ainda grava). */
  const vez = useRef(0);
  const gravar = useCallback(async (fazer: () => Promise<boolean>, livre?: () => boolean, sinal?: AbortSignal) => {
    const pedido = { fazer, livre };
    ultimo.current = pedido;
    const minha = ++vez.current;
    setEstado("gravando");
    let ok = false;
    let desistiu = false;
    try {
      if (livre) await esperarVez(livre, sinal);
      if (sinal?.aborted) desistiu = true;
      else ok = await fazer();
    } catch {
      ok = false;
    }
    if (desistiu && ultimo.current === pedido) ultimo.current = null;
    if (vivo.current && minha === vez.current) {
      if (desistiu) setEstado(null);
      else {
        if (ok) setQuando(formatTime(new Date()));
        setEstado(ok ? "salvo" : "erro");
      }
    }
    return ok;
  }, []);

  /* Devolve a promessa do reenvio: a pergunta de saida (`tentativas.rodar`)
     espera o campo gravar de novo antes de ler o selo. */
  const tentar = useCallback(() => {
    const anterior = ultimo.current;
    return anterior ? gravar(anterior.fazer, anterior.livre) : undefined;
  }, [gravar]);

  const registrar = useCasaDoSelo()?.gravacao?.registrarTentativa;
  const falhou = estado === "erro";
  useEffect(() => {
    if (!falhou || !chave || !registrar) return;
    return registrar(chave, tentar);
  }, [falhou, chave, registrar, tentar]);

  const limpar = useCallback(() => {
    vez.current += 1;
    ultimo.current = null;
    setEstado(null);
  }, []);

  const gravacao: CasaGravacao | null =
    estado === null ? null : estado === "erro" ? { estado: "erro", mensagem: erro } : estado === "salvo" ? { estado, quando } : { estado };
  return { gravacao, gravar, tentar, limpar };
}

/** O selo de um campo da casa com a chave da falha (a forma que diz o nome: `useGravacao(erro, chave)`). */
export function useGravacaoDoCampo(erro: string | null, chave: string) {
  return useGravacao(erro, chave);
}

/* ---------- a falha por fora, no selo da casa ---------- */

export type FalhaNoSelo = {
  /** Poe (ou troca) a falha desta chave: o nome que a pergunta de saida diz e o "Tentar de novo" dela. */
  registrar: (nome: string, tentar: () => unknown) => void;
  /** Tira a falha (o envio passou, ou a recusa saiu do lugar). */
  soltar: () => void;
};

/**
 * A recusa de uma gravacao por fora das acoes da casa (por `acompanhar`: a
 * praca nova, voltar a herdar os codigos, copiar da original) que a area diz
 * no lugar entra no selo e na pergunta de saida pelo registro da casa
 * (`gravacao.registrarFalha`): sem ele o selo voltava a "Tudo salvo" ao lado
 * da recusa. `registrar` poe a falha da chave, ou troca a que estava
 * (chama antes o descadastro dela); `soltar` tira, uma vez so (soltar de
 * novo nada faz). O "Tentar de novo" da pergunta refaz o mesmo envio, e o
 * envio que passa solta a falha antes de devolver (a saida que espera o
 * tentar le o selo logo depois). Desmontar, ou trocar de chave, solta;
 * depois de desmontado nada registra (a falha ficaria sem dono). Custo e
 * Producao usam este. Nao e o gancho de toda area: em Canais, o preco do
 * canal (use-preco-no-canal.ts, cuja falha sobrevive ao campo) e Sem
 * confirmacao (SemConfirmacao.tsx, com a chave de use-sem-confirmacao.ts,
 * cujo 409 nao e falha da casa) chamam
 * `registrarFalha` direto, e o Trazer tambem (a falha sobrevive a
 * desmontagem).
 */
export function useFalhaPorFora(chave: string): FalhaNoSelo {
  const { gravacao } = useCasa();
  const { registrarFalha } = gravacao;
  const solta = useRef<(() => void) | null>(null);
  const vivo = useRef(false);
  const soltar = useCallback(() => {
    const atual = solta.current;
    solta.current = null;
    atual?.();
  }, []);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
      soltar();
    };
  }, [chave, soltar]);
  const registrar = useCallback(
    (nome: string, tentar: () => unknown) => {
      soltar();
      if (vivo.current) solta.current = registrarFalha(chave, nome, tentar);
    },
    [registrarFalha, chave, soltar],
  );
  return useMemo(() => ({ registrar, soltar }), [registrar, soltar]);
}

/** O que o "Ligar" no lugar devolve a quem desenha o botao e a recusa. */
export type LigarNoLugar = {
  /** Liga a categoria ou a praca (nada enquanto grava, nem sem o alvo no cardapio). */
  ligar: () => void;
  gravando: boolean;
  /** A recusa no lugar (a frase do servidor ou "Nao foi salvo"), com o "Tentar de novo" ao lado; null sem recusa. */
  recusa: string | null;
  tentar: () => void;
};

const HISTORICO_DO_LIGAR = {
  categoria: "cardapio.casa.produtos.historico.categoriaLigou",
  praca: "cardapio.casa.produtos.historico.pracaLigou",
} as const;

/**
 * "LIGAR" NO LUGAR (conceito 4.3 e 4.6: "Nao vende: a categoria Bebidas esta
 * desligada - Ligar"): o conserto do produto que nao vende porque a categoria
 * ou a praca dele esta desligada. Liga ali mesmo pelo catalogo da casa
 * (`catalog.patch`, que entra no historico e desfaz), e a recusa fica no
 * lugar com "Tentar de novo", o mesmo que a pergunta de saida roda pela chave
 * "catalogo:entidade:ID:active". A linha de Produtos e a cabeca do produto
 * aberto usam este gancho: o mesmo botao faz a mesma coisa nos dois lugares
 * (nunca uma ida a outro destino com o nome "Ligar").
 */
export function useLigarNoLugar(entidade: "categoria" | "praca", id: string): LigarNoLugar {
  const { t } = useTranslation();
  const { catalog, data } = useCasa();
  const doCatalogo = entidade === "categoria" ? "category" : "station";
  const alvo =
    entidade === "categoria" ? data.allCategories.find((categoria) => categoria.id === id) : data.stations.find((praca) => praca.id === id);
  const campo = useGravacaoDoCampo(catalog.errorOf(doCatalogo, id, "active"), `catalogo:${doCatalogo}:${id}:active`);
  const { gravar, tentar } = campo;
  const gravando = campo.gravacao?.estado === "gravando";
  const ligar = () => {
    if (!alvo || gravando) return;
    void gravar(
      () =>
        catalog.patch({ entity: doCatalogo, id: alvo.id, name: alvo.name }, { isActive: false }, { isActive: true }, "active", {
          key: HISTORICO_DO_LIGAR[entidade],
          params: { name: alvo.name },
        }),
      () => !catalog.isPending(alvo.id),
    );
  };
  const recusa = campo.gravacao?.estado === "erro" ? (campo.gravacao.mensagem ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : null;
  return { ligar, gravando, recusa, tentar };
}

/* ---------- o envio da foto, fora do componente ---------- */

/* O registro dos envios mora em envios-de-foto.ts (leve: o selo do resumo le
   de la sem carregar o cliente de envio); aqui fica o envio de verdade. */
export type { CodigoDoErroDaFoto, EnvioEmCurso, FaseDoEnvio } from "./envios-de-foto";
export { assinarEnvios, cancelarEnvio, chaveDoEnvioDaOpcao, chaveDoEnvioDoProduto, enviosEmCurso } from "./envios-de-foto";

/** Depois disto subindo, a foto diz "O envio esta demorando. Continue esperando ou cancele." (regra da casa). */
export const ENVIO_LENTO_MS = 10_000;

/* O limite de pixels do aparelho (o mesmo de `prepareProductPhoto`, que so diz "image"): separa "nao deu para
   ler" de "mais de 50 megapixels" na hora de dizer o erro. */
const LIMITE_DE_PIXELS = 50_000_000;
const ESPERA_DA_MEDIDA_MS = 5000;

const ETAPA: Readonly<Record<string, FaseDoEnvio>> = { preparing: "preparando", uploading: "enviando", confirming: "conferindo" };

function cancelou(falha: unknown, sinal: AbortSignal): boolean {
  return sinal.aborted || (falha instanceof Error && falha.name === "AbortError");
}

/** Quantos pixels a foto tem (le so o tamanho), ou null quando o aparelho nao consegue ler. */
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

/** O erro curto de uma falha do envio (a validacao ja passou). */
async function codigoDoErro(falha: unknown, arquivo: File): Promise<CodigoDoErroDaFoto> {
  const chave = productUploadErrorKey(falha);
  if (chave === "type") return "tipo";
  if (chave === "configuration") return "desligado";
  if (chave === "permission") return "permissao";
  if (chave === "rate") return "muitos";
  if (chave === "image") {
    const pixels = await pixelsDe(arquivo);
    return pixels !== null && pixels > LIMITE_DE_PIXELS ? "megapixels" : "ler";
  }
  /* "size" depois da validacao: a foto reduzida passou do limite ou o servidor recusou o tamanho. */
  if (chave === "size") return "ler";
  return "rede";
}

/** O erro curto da validacao do arquivo, antes de enviar. */
function codigoDaValidacao(falha: unknown): CodigoDoErroDaFoto {
  const chave = productUploadErrorKey(falha);
  if (chave === "size") return "grande";
  if (chave === "type") return "tipo";
  return "ler";
}

/** O que o PATCH do envio recebe: o sinal do "Cancelar envio" e quem avisa que o PATCH saiu. */
type GravacaoDoEnvio = { sinal: AbortSignal; gravando: () => void };

/**
 * Envia a foto desta chave e, quando subiu, chama `aoSubir(url)` (o PATCH da
 * foto). As fases vao para o registro; cancelar ou trocar de login aborta. Um
 * envio por chave de cada vez. Cancelar depois de a foto subir ainda vale
 * enquanto o PATCH espera a vez; depois que ele sai (`gravando`), o "Cancelar
 * envio" some. A foto que subiu e nao gravou fica em `semGravar`.
 */
async function enviarFoto(chave: string, arquivo: File, aoSubir: (url: string, envio: GravacaoDoEnvio) => Promise<boolean>): Promise<void> {
  if (lerRegistro(chave).envio) return;
  try {
    validateProductMediaFile(arquivo, "PRODUCT_PHOTO");
  } catch (falha) {
    escrever(chave, { ...SEM_ENVIO, erro: codigoDaValidacao(falha), arquivo: null, vez: proximaVez() });
    return;
  }
  const vez = proximaVez();
  const controle = new AbortController();
  guardarControle(chave, controle);
  escrever(chave, { envio: { fase: "preparando", porcento: 0, lento: false }, erro: null, cancelado: false, arquivo, semGravar: null, vez });
  const soltarLogin = onAuthenticationTransition(() => {
    if (authenticationTransitionPending()) controle.abort();
  });
  const relogio = window.setTimeout(() => {
    mudar(chave, vez, (atual) => (atual.envio ? { ...atual, envio: { ...atual.envio, lento: true } } : atual));
  }, ENVIO_LENTO_MS);
  try {
    const url = await uploadProductMedia(arquivo, "PRODUCT_PHOTO", {
      signal: controle.signal,
      onProgress: (etapa, porcento) => {
        if (controle.signal.aborted) return;
        const fase = ETAPA[etapa] ?? "enviando";
        mudar(chave, vez, (atual) =>
          atual.envio ? { ...atual, envio: { fase, porcento: Math.max(0, Math.min(100, porcento)), lento: atual.envio.lento } } : atual,
        );
      },
    });
    if (controle.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
    mudar(chave, vez, (atual) => (atual.envio ? { ...atual, envio: { fase: "conferindo", porcento: 100, lento: atual.envio.lento } } : atual));
    window.clearTimeout(relogio);
    const gravou = await aoSubir(url, {
      sinal: controle.signal,
      gravando: () => mudar(chave, vez, (atual) => (atual.envio ? { ...atual, envio: { ...atual.envio, gravando: true } } : atual)),
    });
    /* Cancelado enquanto o PATCH esperava a vez: nada foi gravado, a foto de antes continua. */
    if (!gravou && controle.signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
    mudar(chave, vez, (atual) => ({ ...atual, envio: null, erro: null, cancelado: false, semGravar: gravou ? null : url }));
  } catch (falha) {
    if (cancelou(falha, controle.signal)) {
      mudar(chave, vez, (atual) => ({ ...atual, envio: null, erro: null, cancelado: true }));
    } else {
      const codigo = await codigoDoErro(falha, arquivo);
      mudar(chave, vez, (atual) => ({ ...atual, envio: null, erro: codigo, cancelado: false }));
    }
  } finally {
    window.clearTimeout(relogio);
    soltarLogin();
    soltarControle(chave, controle);
  }
}

/** O registro do envio desta chave (fase, erro, cancelado), vivo. */
function useRegistroDoEnvio(chave: string): RegistroDoEnvio {
  const ler = useCallback(() => lerRegistro(chave), [chave]);
  return useSyncExternalStore(assinarEnvios, ler, ler);
}

/** O envio de foto em andamento desta chave, ou null (a linha do produto mostra "Enviando a foto nova - 42%"). */
export function useEnvioEmCurso(chave: string): EnvioEmCurso | null {
  return useRegistroDoEnvio(chave).envio;
}

/**
 * O alvo de um envio ou de uma remocao, preso quando ele comeca: a chave do
 * registro e o que grava naquele produto (ou opcao) daquele momento. As acoes
 * sao lidas na hora (as funcoes delas leem a vez de verdade); o produto, nao.
 */
type AlvoDaFoto = {
  chave: string;
  livre: () => boolean;
  gravarUrl: (url: string) => Promise<boolean>;
  removerFoto: () => Promise<boolean>;
};

type FotoComEnvio = {
  /** A chave do registro do que o campo mostra agora. */
  chave: string;
  erroDoServidor: string | null;
  /** O alvo de agora (o desta renderizacao), lido quando o envio ou a remocao comeca. */
  alvoAgora: () => AlvoDaFoto;
};

function useFotoComEnvio({ chave, erroDoServidor, alvoAgora }: FotoComEnvio) {
  const registro = useRegistroDoEnvio(chave);
  const { gravacao, gravar, tentar: tentarGravacao, limpar } = useGravacao(erroDoServidor);
  const atual = useRef({ chave, gravar, alvoAgora });
  atual.current = { chave, gravar, alvoAgora };
  const montado = useRef(true);
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  /* A mesma montagem passou a outro produto ("Proximo", "Anterior"): o selo
     e o "Tentar de novo" desta instancia eram do produto de antes. */
  const chaveDoSelo = useRef(chave);
  useLayoutEffect(() => {
    if (chaveDoSelo.current === chave) return;
    chaveDoSelo.current = chave;
    limpar();
  }, [chave, limpar]);

  /* Grava no alvo preso: com o selo desta instancia so se ela ainda mostra a
     chave do alvo; senao grava calada (o registro guarda o que faltou). */
  const gravarNoAlvo = useCallback((alvo: AlvoDaFoto, fazer: () => Promise<boolean>, sinal?: AbortSignal) => {
    const agora = atual.current;
    if (montado.current && agora.chave === alvo.chave) return agora.gravar(fazer, alvo.livre, sinal);
    return gravarSemSelo(fazer, alvo.livre, sinal);
  }, []);

  const enviar = useCallback(
    (arquivo: File) => {
      const alvo = atual.current.alvoAgora();
      limpar();
      return enviarFoto(alvo.chave, arquivo, (url, envio) =>
        gravarNoAlvo(
          alvo,
          () => {
            envio.gravando();
            return alvo.gravarUrl(url);
          },
          envio.sinal,
        ),
      );
    },
    [gravarNoAlvo, limpar],
  );

  const cancelar = useCallback(() => cancelarEnvio(chave), [chave]);

  const remover = useCallback(() => {
    const alvo = atual.current.alvoAgora();
    const agora = lerRegistro(alvo.chave);
    if (agora.erro || agora.cancelado || agora.semGravar) escrever(alvo.chave, { ...agora, erro: null, cancelado: false, semGravar: null });
    void gravarNoAlvo(alvo, () => alvo.removerFoto());
  }, [gravarNoAlvo]);

  /* "Tentar de novo": o envio que falhou sobe de novo o mesmo arquivo; a
     foto que subiu e nao gravou refaz so o PATCH, com o mesmo endereco; a
     gravacao que o servidor recusou e repetida. */
  const tentar = useCallback(() => {
    const agora = lerRegistro(chave);
    if (agora.erro && agora.arquivo) {
      void enviar(agora.arquivo);
      return;
    }
    const url = agora.semGravar;
    if (url) {
      const alvo = atual.current.alvoAgora();
      void gravarNoAlvo(alvo, () => alvo.gravarUrl(url)).then((gravou) => {
        const depois = lerRegistro(alvo.chave);
        if (gravou && depois.semGravar === url) escrever(alvo.chave, { ...depois, semGravar: null });
      });
      return;
    }
    tentarGravacao();
  }, [chave, enviar, gravarNoAlvo, tentarGravacao]);

  /* A foto que subiu e nao gravou, vista por uma montagem nova (sair e voltar
     ao produto, "Proximo" e "Anterior"): o campo diz "Nao foi salvo" com a
     frase do servidor, como diria a montagem que enviou. */
  const semGravar = registro.semGravar !== null && registro.envio === null;
  const gravacaoMostrada: CasaGravacao | null =
    gravacao ?? (semGravar ? { estado: "erro", mensagem: erroDoServidor } : null);

  return {
    gravacao: gravacaoMostrada,
    envio: registro.envio,
    erroDoEnvio: registro.erro,
    cancelado: registro.cancelado,
    enviar,
    cancelar,
    remover,
    tentar,
  };
}

/** A frase do historico para a remocao da foto do produto. */
type RotuloDaRemocao = { key: string; params: Record<string, string | number> };

/**
 * A FOTO DO PRODUTO com o envio de sempre (`lib/product-media-upload`:
 * prepara no aparelho, pede o bilhete, envia, confirma) e o PATCH so da
 * `imageUrl`. As fases e o erro curto vao para o campo; a frase do servidor
 * (PATCH recusado) vai para o selo. O envio sobrevive a trocar de produto e
 * grava no produto em que comecou (preso ao id, risco R6).
 */
export function useFotoDoProduto(produto: Product, actions: CardapioActions, rotuloRemover: RotuloDaRemocao) {
  const atual = useRef({ produto, actions, rotuloRemover });
  atual.current = { produto, actions, rotuloRemover };
  const alvoAgora = useCallback((): AlvoDaFoto => {
    const { produto: doMomento, rotuloRemover: rotulo } = atual.current;
    return {
      chave: chaveDoEnvioDoProduto(doMomento.id),
      livre: () => !atual.current.actions.isPending(doMomento.id),
      gravarUrl: (url) => atual.current.actions.setImage(doMomento, url),
      removerFoto: () => atual.current.actions.setField(doMomento, "image", { imageUrl: null }, rotulo),
    };
  }, []);
  return useFotoComEnvio({ chave: chaveDoEnvioDoProduto(produto.id), erroDoServidor: actions.errorOf(produto.id, "image"), alvoAgora });
}

/** A frase do historico para a foto da opcao (o "Mudancas desta visita" e o Desfazer). */
const ROTULO_DA_FOTO_DA_OPCAO = "cardapio.casa.comum.historico.fotoDaOpcao";

/**
 * A FOTO DA OPCAO (ou do sabor): o mesmo envio, e o PATCH so da `imageUrl` da
 * opcao pelo catalogo da casa (`catalog.patch`, que entra no historico e
 * desfaz). Dentro da casa. O grupo e a opcao do envio ficam presos quando ele
 * comeca.
 */
export function useFotoDaOpcao(grupo: ModifierGroup, opcao: Modifier) {
  const { catalog } = useCasa();
  const atual = useRef({ grupo, opcao, catalog });
  atual.current = { grupo, opcao, catalog };
  const alvoAgora = useCallback((): AlvoDaFoto => {
    const { grupo: oGrupo, opcao: aOpcao } = atual.current;
    const trocar = (imageUrl: string | null) =>
      atual.current.catalog.patch(
        { entity: "modifier", id: aOpcao.id, groupId: oGrupo.id, name: aOpcao.name },
        { imageUrl: aOpcao.imageUrl ?? null },
        { imageUrl },
        "image",
        { key: ROTULO_DA_FOTO_DA_OPCAO, params: { name: aOpcao.name } },
      );
    return {
      chave: chaveDoEnvioDaOpcao(oGrupo.id, aOpcao.id),
      livre: () => !atual.current.catalog.isPending(aOpcao.id),
      gravarUrl: (url) => trocar(url),
      removerFoto: () => trocar(null),
    };
  }, []);
  return useFotoComEnvio({
    chave: chaveDoEnvioDaOpcao(grupo.id, opcao.id),
    erroDoServidor: catalog.errorOf("modifier", opcao.id, "image"),
    alvoAgora,
  });
}

/* ---------- os textos de sempre (ramo cardapio.casa.comum) ---------- */

/** Os textos do selo de todo campo: "Nao salvo", "Salvando...", "Salvo as 19:41", "Nao foi salvo", "Tentar de novo". */
export function useTextosDoCampo(): CasaTextosCampo {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      sujo: t("cardapio.casa.comum.gravacao.sujo"),
      gravando: t("cardapio.casa.comum.gravacao.gravando"),
      salvo: t("cardapio.casa.comum.gravacao.salvo"),
      salvoAs: (hora: string) => t("cardapio.casa.comum.gravacao.salvoAs", { hora }),
      naoSalvo: t("cardapio.casa.comum.gravacao.naoSalvo"),
      tentar: t("cardapio.casa.comum.tentarDeNovo"),
    }),
    [t],
  );
}

const FRASE_DO_ERRO: Readonly<Record<CodigoDoErroDaFoto, string>> = {
  grande: "cardapio.casa.comum.foto.erro.grande",
  tipo: "cardapio.casa.comum.foto.erro.tipo",
  ler: "cardapio.casa.comum.foto.erro.ler",
  megapixels: "cardapio.casa.comum.foto.erro.megapixels",
  rede: "cardapio.casa.comum.foto.erro.rede",
  permissao: "cardapio.casa.comum.foto.erro.permissao",
  muitos: "cardapio.casa.comum.foto.erro.muitos",
  desligado: "cardapio.casa.comum.foto.erro.desligado",
};

/** A fase do envio em palavras: "Preparando...", "Enviando 42%", "Conferindo...". */
export function useTextoDaFase(): (envio: EnvioEmCurso) => string {
  const { t } = useTranslation();
  return useCallback(
    (envio: EnvioEmCurso) =>
      envio.fase === "preparando"
        ? t("cardapio.casa.comum.foto.preparando")
        : envio.fase === "conferindo"
          ? t("cardapio.casa.comum.foto.conferindo")
          : t("cardapio.casa.comum.foto.enviando", { porcento: Math.round(envio.porcento) }),
    [t],
  );
}

/** Os textos da foto de `nome` (o nome do produto ou da opcao). */
export function useTextosDaFoto(nome: string, temFoto: boolean): CasaTextosFoto {
  const { t } = useTranslation();
  const fase = useTextoDaFase();
  return useMemo(
    () => ({
      rotulo: t("cardapio.casa.comum.foto.rotulo"),
      por: t("cardapio.casa.comum.foto.por"),
      trocar: t("cardapio.casa.comum.foto.trocar"),
      remover: t("cardapio.casa.comum.foto.remover"),
      cancelar: t("cardapio.casa.comum.foto.cancelar"),
      fase,
      demorando: t("cardapio.casa.comum.foto.demorando"),
      cancelado: t("cardapio.casa.comum.foto.cancelado"),
      perguntaRemover: t("cardapio.casa.comum.foto.perguntaRemover"),
      consequenciaRemover: t("cardapio.casa.comum.foto.consequenciaRemover"),
      manter: t("cardapio.casa.comum.foto.manter"),
      simRemover: t("cardapio.casa.comum.foto.simRemover"),
      moldura: temFoto ? t("cardapio.casa.comum.foto.trocarDe", { nome }) : t("cardapio.casa.comum.foto.porEm", { nome }),
      erro: (codigo: CodigoDoErroDaFoto) => t(FRASE_DO_ERRO[codigo]),
    }),
    [t, fase, nome, temFoto],
  );
}

/** Os textos da chave de venda de `nome`: "Vendendo", "Pausado", "Nao vende" e "Vender Kuat 2 litros". */
export function useTextosDaChave(nome: string): TextosDaChave {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      vendendo: t("cardapio.casa.comum.venda.vendendo"),
      pausado: t("cardapio.casa.comum.venda.pausado"),
      naoVende: t("cardapio.casa.comum.venda.naoVende"),
      vender: t("cardapio.casa.comum.venda.vender", { nome }),
    }),
    [t, nome],
  );
}

/**
 * Os textos do Desfazer no lugar ("Salvo as 19:41 - Desfazer"); `nome` e quem
 * mudou (para a recusa). O gancho encurta o nome (`nomeCurto` da coluna,
 * regua unica 11): cada area passa o nome como o tem, e a recusa diz "Pizza
 * Tradicional Grande", e nao o nome inteiro com os parenteses e o detalhe.
 * `nomeCurto` e idempotente: quem ja passa o nome curto recebe o mesmo.
 */
export function useTextosDoDesfazer(nome?: string): TextosDoDesfazer {
  const { t } = useTranslation();
  const curto = nome ? nomeCurto(nome) : "";
  return useMemo(
    () => ({
      salvoAs: (hora: string) => t("cardapio.casa.comum.gravacao.salvoAs", { hora }),
      desfazer: t("cardapio.casa.comum.desfazer"),
      desfazerEm: (segundos: number) => t("cardapio.casa.comum.desfazerEm", { segundos }),
      separador: t("cardapio.casa.comum.separador"),
      recusado: curto ? t("cardapio.casa.estado.desfazerRecusado", { nome: curto }) : undefined,
    }),
    [t, curto],
  );
}
