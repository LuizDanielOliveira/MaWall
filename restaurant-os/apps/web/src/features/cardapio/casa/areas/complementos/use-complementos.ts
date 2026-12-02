import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type Modifier, type ModifierGroup, type ModifierGroupInput, type Product } from "../../../../../lib/api";
import { useAuth } from "../../../../../auth/use-auth";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import { productInBrand, storeOfSaved } from "../../../../../lib/brand-lens-scope";
import { createGroup } from "../../../api/cardapio-client";
import { formatMoney } from "../../../model/dinheiro";
import { groupsBody, linkedIds } from "../../../model/grupos";
import { groupsInScope, usedBy } from "../../../model/grupos-catalogo";
import type { CatalogItem } from "../../../model/historico";
import { useCasa } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";

/*
 * OS GRUPOS DA LOJA E AS ACOES DE COMPLEMENTOS (conceito 4.5 e 5.2). O
 * palco, o bloco do produto e o celular leem daqui os mesmos grupos e gravam
 * pelas mesmas acoes da casa:
 *   - grupo e opcao: `catalog.patch` (o historico e o Desfazer da casa); o
 *     papel do grupo entra sem Desfazer (o servidor pede a regra junto);
 *   - varias opcoes (o lote, pausar a opcao nos grupos em que ela esta):
 *     `catalog.patchMany`, um Desfazer so;
 *   - opcao nova: `pagina.addOption`; grupo novo: POST /modifier-groups;
 *   - ligar e desligar o grupo nos produtos e a ordem dos grupos no produto:
 *     PUT /products/:id/modifier-groups com a lista inteira, lida do servidor
 *     na hora (a lista de produtos nao traz a ordem dos vinculos), entra no
 *     historico sem Desfazer. Enquanto grava, o produto fica travado pelas
 *     acoes da casa (`actions.lock`, a trava do lote): o selo do resumo diz
 *     "Salvando", a guarda de saida espera e os campos do produto esperam a
 *     vez;
 *   - reenviar a disponibilidade aos canais: o POST de cada opcao do grupo.
 * Nada grava no meio de uma troca de login (`authenticationTransitionPending`),
 * como as acoes da casa.
 * Os grupos da loja: na lente de uma marca, so os ligados a produto dela; em
 * "Todas as marcas", todos (`groupsInScope`).
 * Comentario sem acento (catraca de i18n).
 */

export type GruposDaLoja = {
  grupos: readonly ModifierGroup[];
  /**
   * Os produtos que usam cada grupo, na ordem da loja. Todos os da filial, e
   * nao so os da lente: mudar o grupo muda em todos eles ("Mudar aqui muda
   * nos 14 produtos").
   */
  produtosDe: (grupoId: string) => readonly Product[];
};

export function useGruposDaLoja(): GruposDaLoja {
  const { data } = useCasa();
  const naLoja = data.lens.activeBrandId !== null;
  const grupos = useMemo(() => groupsInScope(data.groupsById, data.products, naLoja), [data.groupsById, data.products, naLoja]);
  const porGrupo = useMemo(() => {
    const mapa = new Map<string, Product[]>();
    for (const grupo of grupos) mapa.set(grupo.id, usedBy(grupo.id, data.allProducts));
    return mapa;
  }, [grupos, data.allProducts]);
  const produtosDe = useCallback((grupoId: string) => porGrupo.get(grupoId) ?? [], [porGrupo]);
  return { grupos, produtosDe };
}

type Rotulo = { key: string; params: Record<string, string | number> };

function antesDe<T extends object>(alvo: T, depois: Partial<T>): Record<string, unknown> {
  const antes: Record<string, unknown> = {};
  for (const campo of Object.keys(depois) as (keyof T)[]) antes[campo as string] = alvo[campo] ?? null;
  return antes;
}

export function itemDaOpcao(grupo: Pick<ModifierGroup, "id">, opcao: Modifier, depois: Partial<Modifier>): CatalogItem {
  return { entity: "modifier", id: opcao.id, groupId: grupo.id, name: opcao.name, before: antesDe(opcao, depois), after: { ...depois } };
}

/** O erro do servidor em frase de gente (a mesma do catalogo da casa). */
function useMensagem() {
  const { catalog } = useCasa();
  return catalog.messageOf;
}

/** O que o reenvio aos canais devolve: quantos comandos foram para a fila e quantos o servidor pulou. */
export type SaidaDoReenvio = { ok: true; enviados: number; pulados: number } | { ok: false; erro: string; enviados: number };

export function useAcoesDeComplementos() {
  const { catalog, pagina, actions, gravacao } = useCasa();
  /* O grupo novo e o reenvio gravam por fora das acoes da casa: passam pela
     casa para o selo dizer "Salvando..." e a saida esperar. */
  const { acompanhar } = gravacao;
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const mensagem = useMensagem();

  const mudarGrupo = useCallback(
    (grupo: ModifierGroup, depois: Partial<ModifierGroupInput>, campo: string, rotulo: Rotulo, desfaz = true) =>
      catalog.patch({ entity: "group", id: grupo.id, name: grupo.name }, antesDe(grupo as ModifierGroupInput & ModifierGroup, depois as Partial<ModifierGroupInput & ModifierGroup>), { ...depois }, campo, rotulo, desfaz),
    [catalog],
  );

  const mudarOpcao = useCallback(
    (grupo: ModifierGroup, opcao: Modifier, depois: Partial<Modifier>, campo: string, rotulo: Rotulo) =>
      catalog.patch({ entity: "modifier", id: opcao.id, groupId: grupo.id, name: opcao.name }, antesDe(opcao, depois), { ...depois }, campo, rotulo),
    [catalog],
  );

  const mudarOpcoes = useCallback((itens: CatalogItem[], rotulo: Rotulo) => (itens.length ? catalog.patchMany(itens, rotulo) : Promise.resolve(null)), [catalog]);

  const precoDaOpcao = useCallback(
    (grupo: ModifierGroup, opcao: Modifier, centavos: number) =>
      mudarOpcao(grupo, opcao, { priceCents: centavos }, "price", {
        key: "cardapio.casa.complementos.historico.opcaoPreco",
        params: { name: opcao.name, grupo: grupo.name, preco: centavos === 0 ? t("cardapio.casa.complementos.opcoes.incluso") : formatMoney(centavos) },
      }),
    [mudarOpcao, t],
  );

  const criarOpcao = useCallback((grupo: ModifierGroup, nome: string, centavos: number) => pagina.addOption(grupo, nome, centavos, false), [pagina]);

  const reler = useCallback(
    (produtoId?: string) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
        queryClient.invalidateQueries({ queryKey: produtoId ? ["product-modifier-groups", produtoId] : ["product-modifier-groups"] }),
      ]),
    [queryClient],
  );

  /** Grava agora? Com token e fora de uma troca de login (a mesma conferencia das acoes da casa). */
  const podeGravar = useCallback(() => Boolean(token) && !authenticationTransitionPending(), [token]);

  /** O grupo novo (POST /modifier-groups); entra no historico sem Desfazer. */
  const criarGrupo = useCallback(
    async (corpo: ModifierGroupInput): Promise<{ ok: true; grupo: ModifierGroup } | { ok: false; erro: string }> => {
      if (!podeGravar()) return { ok: false, erro: "" };
      return acompanhar(async (): Promise<{ ok: true; grupo: ModifierGroup } | { ok: false; erro: string }> => {
        try {
          const grupo = await createGroup(token as string, corpo);
          catalog.note({ key: "cardapio.casa.complementos.historico.criouGrupo", params: { name: grupo.name } }, { entity: "group", id: grupo.id, name: grupo.name });
          await reler();
          return { ok: true, grupo };
        } catch (falha) {
          return { ok: false, erro: mensagem(falha) };
        }
      });
    },
    [podeGravar, acompanhar, token, catalog, reler, mensagem],
  );

  /**
   * Trava os produtos dados pelas acoes da casa enquanto os grupos deles
   * gravam (o selo diz "Salvando" e a guarda de saida espera). So os que nao
   * estavam ocupados: a trava de um lote em andamento continua dele. Devolve
   * quem solta.
   */
  const travar = useCallback(
    (ids: readonly string[]) => {
      const meus = [...new Set(ids)].filter((id) => !actions.isPending(id));
      if (meus.length) actions.lock(meus, true);
      return () => {
        if (meus.length) actions.lock(meus, false);
      };
    },
    [actions],
  );

  /**
   * Troca a lista de grupos de um produto (ligar, desligar, ordem): le a
   * ordem de agora no servidor, aplica `mudar` e grava a lista inteira. A
   * nota do historico e do grupo que ligou, desligou ou mudou de lugar (nao do
   * produto). `semTravar`: quem chama ja travou o produto (o "Ligar em N
   * produtos" trava os N do comeco ao fim).
   */
  const trocarGrupos = useCallback(
    async (
      produto: Pick<Product, "id" | "name">,
      grupo: Pick<ModifierGroup, "id" | "name">,
      mudar: (ids: string[]) => string[],
      rotulo: Rotulo,
      opcoes?: { semTravar?: boolean },
    ): Promise<{ ok: true } | { ok: false; erro: string }> => {
      if (!podeGravar()) return { ok: false, erro: "" };
      const soltar = opcoes?.semTravar ? () => undefined : travar([produto.id]);
      try {
        const agora = linkedIds(await api.productModifierGroups(token as string, produto.id));
        const proximos = mudar(agora);
        if (proximos.length === agora.length && proximos.every((id, indice) => id === agora[indice])) return { ok: true };
        await api.updateProductModifierGroups(token as string, produto.id, groupsBody(proximos));
        catalog.note(rotulo, { entity: "group", id: grupo.id, name: grupo.name });
        await reler(produto.id);
        return { ok: true };
      } catch (falha) {
        return { ok: false, erro: mensagem(falha) };
      } finally {
        soltar();
      }
    },
    [podeGravar, travar, token, catalog, reler, mensagem],
  );

  /**
   * Reenvia a disponibilidade de cada opcao do grupo aos canais: quantos
   * comandos foram para a fila e quantos o servidor pulou. Na falha do meio,
   * diz quantos ja tinham ido.
   */
  const reenviar = useCallback(
    async (grupo: ModifierGroup): Promise<SaidaDoReenvio> => {
      if (!podeGravar()) return { ok: false, erro: "", enviados: 0 };
      return acompanhar(async (): Promise<SaidaDoReenvio> => {
        let enviados = 0;
        let pulados = 0;
        try {
          for (const opcao of grupo.modifiers) {
            const saida = await api.syncModifierAvailability(token as string, grupo.id, opcao.id);
            enviados += saida.enqueued;
            pulados += saida.skipped;
          }
          return { ok: true, enviados, pulados };
        } catch (falha) {
          return { ok: false, erro: mensagem(falha), enviados };
        }
      });
    },
    [podeGravar, acompanhar, token, mensagem],
  );

  return {
    mudarGrupo,
    mudarOpcao,
    mudarOpcoes,
    precoDaOpcao,
    criarOpcao,
    criarGrupo,
    travar,
    trocarGrupos,
    reenviar,
    isPending: catalog.isPending,
    errorOf: catalog.errorOf,
  };
}

/* ---------- a tarefa local aberta e o lider da area ---------- */

/** Avisa o palco que uma tarefa local abriu (true) ou fechou (false). */
export type AvisoDeTarefa = (id: string, aberta: boolean) => void;

/**
 * As tarefas locais abertas da area (o lote de opcoes, o painel "Ligar em
 * outro produto"). Com alguma aberta, o botao dela e o dourado e o lider da
 * area recua para tonal ate ela fechar (conceito 4.0: o dourado muda de dono).
 */
export function useTarefasAbertas(): { aberta: boolean; avisar: AvisoDeTarefa } {
  const [abertas, setAbertas] = useState<ReadonlySet<string>>(() => new Set());
  const avisar = useCallback<AvisoDeTarefa>((id, aberta) => {
    setAbertas((antes) => {
      if (antes.has(id) === aberta) return antes;
      const proximas = new Set(antes);
      if (aberta) proximas.add(id);
      else proximas.delete(id);
      return proximas;
    });
  }, []);
  return { aberta: abertas.size > 0, avisar };
}

/** Diz ao palco se a tarefa local deste componente esta aberta; ao desmontar, fecha. */
export function useAvisoDeTarefa(avisar: AvisoDeTarefa | undefined, aberta: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!avisar) return;
    avisar(id, aberta);
    return () => avisar(id, false);
  }, [avisar, id, aberta]);
}

const RELEITURA_MS = 30_000;

/**
 * A releitura da tela de antes (H1): os grupos se leem de novo a cada 30 s,
 * so com a aba a vista (o que outra pessoa mudou aparece sem recarregar).
 */
export function useReleituraDosGrupos(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const vez = window.setInterval(() => {
      if (document.visibilityState === "visible") void queryClient.invalidateQueries({ queryKey: ["modifier-groups"] });
    }, RELEITURA_MS);
    return () => window.clearInterval(vez);
  }, [queryClient]);
}

/** As conexoes do iFood que vendem algum produto do grupo (pela loja de cada uma). */
export function conexoesDoGrupo(conexoes: readonly ConexaoDaCasa[], produtos: readonly Pick<Product, "category">[]): ConexaoDaCasa[] {
  return conexoes.filter((conexao) => conexao.provedor === "ifood" && produtos.some((produto) => productInBrand(produto, storeOfSaved(conexao.loja))));
}

