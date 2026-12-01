import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FiscalProductDetail, ProductFiscalField } from "../../../../../lib/fiscal-api";
import type { Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import {
  changedCodeFields,
  codesBody,
  codesDraft,
  CSOSN_OPTIONS,
  CST_ICMS_OPTIONS,
  ORIGIN_OPTIONS,
  serverFieldErrors,
  type CodesDraft,
  type FieldIssue,
} from "../../../../../components/settings/fiscal/fiscal-view";
import { CasaCampo } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { useTextosDoCampo } from "../../use-gravacao";
import { FalhaNoLugar } from "./pecas-do-custo";
import {
  AJUDA_DO_CAMPO,
  CAMPOS_DO_PRODUTO,
  camposDoRegime,
  chaveDaRecusaDeHerdar,
  chaveDoMotivo,
  chaveDosCodigos,
  ehDeLista,
  ehImposto,
  GRUPOS_DE_IMPOSTO,
  guardarCodigos,
  guardarRecusa,
  herdavel,
  lerCodigos,
  lerCodigosGuardados,
  lerRecusaGuardada,
  ROTULO_DA_BASE,
  ROTULO_DA_ORIGEM,
  ROTULO_DO_CAMPO,
  codigoParaLer,
  tamanhoDoCampo,
  tecladoDoCampo,
  temImpostoProprio,
  type CampoDeLista,
  type CodigoLido,
} from "./regras-do-custo";
import { podeRepetir, useCodigosFiscais, useDaMesmaFilial, useFalhaPorFora, useFraseDoErro, useGravadorDosCodigos, useNomeDaFilial } from "./use-custo";

/** A recusa dita no lugar, e se repetir o mesmo envio pode dar certo. */
type Recusa = { frase: string; repete: boolean };

/*
 * OS CODIGOS FISCAIS DO PRODUTO (conceito 5.2; INVENTARIO 9, 10 e E6). Tela
 * nova sobre as rotas de sempre (`/fiscal/products/:id/codes`) e as contas da
 * aba "Nota fiscal" das Configuracoes (`fiscal-view.ts`): a decisao de pele
 * do risco R5, anotada no bloco.
 *   - O produto herda da categoria, campo a campo: "Herdado de Pizzas
 *     Tradicionais" com os codigos que a nota leva; a excecao do produto em
 *     "So neste produto"; o que o regime pede e ninguem deu, em "Falta".
 *   - "Mudar so neste" abre os campos do regime (CSOSN no Simples, CST do
 *     ICMS no normal, IBS/CBS no regime normal), com o herdado escrito no
 *     campo vazio ("Herda: 2106.90.90"), e as aliquotas do contador. Os
 *     codigos NAO gravam sozinhos: "Salvar codigos" e "Cancelar"; enquanto
 *     ha rascunho, o resumo diz "Alteracao nao salva" e sair pergunta. O
 *     editor aberto e o que foi digitado moram na casa, nao aqui: mudar a
 *     largura remonta o bloco e eles voltam (regras-do-custo.ts).
 *   - "Voltar a herdar tudo" pergunta no lugar. A recusa dele fica no lugar e
 *     no selo da casa ("custo:fiscal:ID", `useFalhaPorFora`): a pergunta de
 *     saida diz o produto e o "Tentar de novo" dela refaz o mesmo envio; sai
 *     quando o envio passa ou quando os codigos lidos saem da tela ("Mudar so
 *     neste", sair do produto). A recusa a vista mora na casa nesta visita
 *     (`chaveDaRecusaDeHerdar`): o bloco que remonta pela largura a traz de
 *     volta, e o selo com ela; "Mudar so neste" a tira.
 *   - Sem acesso as configuracoes, os codigos saem; com acesso so de leitura,
 *     ficam em leitura; o produto de outra filial, tambem (o servidor recusa).
 * Comentario sem acento (catraca de i18n).
 */

export function CodigosFiscais({ produto, aVista }: { produto: Product; aVista: boolean }) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const id = useId();
  const mesmaFilial = useDaMesmaFilial(produto);
  return (
    <section className="cda-cus-parte" aria-labelledby={`${id}-titulo`} data-simetria="propria" data-inv="9.codigos E6 R5 R5.ver S1">
      <div className="cda-cus-parte__cabeca">
        <h4 id={`${id}-titulo`} className="cda-cus-olho">
          {t("cardapio.casa.custo.fiscal.titulo")}
        </h4>
      </div>
      {!pode.verConfig ? (
        <p className="cda-cus-nota" data-inv="R5.ver">
          {t("cardapio.casa.estado.semConfigFiscal")}
        </p>
      ) : !mesmaFilial ? (
        <OutraFilial produto={produto} />
      ) : (
        <CodigosComAcesso produto={produto} aVista={aVista} />
      )}
    </section>
  );
}

/** O produto de outra filial: a nota dele e da filial dele (aqui, so a frase). */
function OutraFilial({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { pode } = useCasa();
  const nome = useNomeDaFilial(produto.branchId, pode.marcas);
  return (
    <p className="cda-cus-nota" data-inv="S1">
      {nome ? t("cardapio.casa.estado.outraFilial", { filial: nome }) : t("cardapio.casa.custo.fiscal.outraFilialSemNome")}
    </p>
  );
}

function CodigosComAcesso({ produto, aVista }: { produto: Product; aVista: boolean }) {
  const { t } = useTranslation();
  const { campos, coluna } = useCasa();
  const consulta = useCodigosFiscais(produto.id, aVista);
  const chave = chaveDosCodigos(produto.id);
  /* O editor que estava aberto nesta visita volta aberto quando o bloco remonta (a largura que troca a arvore). */
  const [editando, setEditando] = useState(() => lerCodigosGuardados(campos.lerRascunho(chave), coluna.visita) !== null);
  const [resultado, setResultado] = useState<string | null>(null);
  if (!consulta.data) {
    if (consulta.isError) return <FalhaNoLugar texto={t("cardapio.casa.custo.fiscal.falhou")} aoTentar={() => void consulta.refetch()} />;
    return (
      <div className="cda-cus-espera" aria-busy="true">
        <LugarGuardado forma="linhas" quantos={2} />
      </div>
    );
  }
  return editando ? (
    <EditorDosCodigos
      produto={produto}
      detalhe={consulta.data}
      aoTerminar={(frase) => {
        /* Salvou ou desistiu ("Cancelar"): o rascunho sai da casa. */
        campos.guardarRascunho(chave, undefined);
        setEditando(false);
        setResultado(frase);
      }}
    />
  ) : (
    <CodigosLidos
      produto={produto}
      detalhe={consulta.data}
      resultado={resultado}
      aoMudar={() => {
        setResultado(null);
        setEditando(true);
      }}
      aoResultado={setResultado}
    />
  );
}

/**
 * Os codigos que a nota leva, por origem: chips com o nome do campo e o valor.
 * O herdado e o proprio sao listas de tamanhos diferentes (cinco codigos da
 * categoria, um GTIN so deste produto): cada uma tem a altura dela
 * (data-simetria "propria"); os chips de dentro seguem conferidos.
 */
function ListaDeCodigos({ titulo, codigos }: { titulo: string; codigos: readonly CodigoLido[] }) {
  const { t } = useTranslation();
  return (
    <div className="cda-cus-codigos" data-simetria="propria">
      <p className="cda-cus-codigos__titulo">{titulo}</p>
      <dl className="cda-cus-codigos__lista">
        {codigos.map((codigo) => (
          <div key={codigo.campo} className="cda-cus-codigo">
            <dt className="cda-cus-codigo__campo">{t(ROTULO_DO_CAMPO[codigo.campo])}</dt>
            <dd className="cda-cus-codigo__valor">{codigo.campo === "origin" ? t(ROTULO_DA_ORIGEM[Number(codigo.valor)] ?? ROTULO_DA_ORIGEM[0]) : codigo.valor}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function CodigosLidos({
  produto,
  detalhe,
  resultado,
  aoMudar,
  aoResultado,
}: {
  produto: Product;
  detalhe: FiscalProductDetail;
  resultado: string | null;
  aoMudar: () => void;
  aoResultado: (frase: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const { pode, campos, coluna } = useCasa();
  const { visita } = coluna;
  const { herdar } = useGravadorDosCodigos(produto.id);
  const fraseDoErro = useFraseDoErro();
  const falha = useFalhaPorFora(chaveDosCodigos(produto.id));
  const chaveDaRecusa = chaveDaRecusaDeHerdar(produto.id);
  const [perguntando, setPerguntando] = useState(false);
  const [herdando, setHerdando] = useState(false);
  /* A recusa desta visita volta com o bloco que remonta (a largura que troca a arvore). */
  const [recusa, setRecusa] = useState<Recusa | null>(() => lerRecusaGuardada(campos.lerRascunho(chaveDaRecusa), visita));
  const caixa = useRef<HTMLDivElement | null>(null);
  /* Um envio por vez: o "Tentar de novo" do lugar e o da pergunta de saida nao mandam dois. */
  const emCurso = useRef(false);
  const leitura = lerCodigos(detalhe);
  const categoria = detalhe.category?.name ?? detalhe.categoryName ?? null;
  const juntar = (lista: readonly ProductFiscalField[]) => joinList(i18n.language, lista.map((campo) => t(ROTULO_DO_CAMPO[campo])));
  const revisar = [...new Set((detalhe.taxIssues ?? []).map((problema) => problema.field))];
  const voltarAHerdar = async () => {
    if (emCurso.current) return;
    emCurso.current = true;
    setHerdando(true);
    setRecusa(null);
    const resposta = await herdar().finally(() => {
      emCurso.current = false;
    });
    setHerdando(false);
    setPerguntando(false);
    if (!resposta.ok) {
      setRecusa({ frase: fraseDoErro(resposta.erro), repete: podeRepetir(resposta.erro) });
      /* A recusa no lugar acende o selo; o "Tentar de novo" da pergunta de saida refaz este envio. */
      falha.registrar(produto.name, () => voltarAgora.current());
      return;
    }
    falha.soltar();
    const nomeDaCategoria = resposta.valor.category?.name ?? resposta.valor.categoryName ?? null;
    aoResultado(nomeDaCategoria ? t("cardapio.casa.custo.fiscal.herdando", { categoria: nomeDaCategoria }) : t("cardapio.casa.custo.fiscal.herdandoSemCategoria"));
  };
  const voltarAgora = useRef(voltarAHerdar);
  voltarAgora.current = voltarAHerdar;

  /* A recusa a vista mora na casa nesta visita (o bloco que remonta a traz de volta); sem ela, sai. */
  const recusaAVista = recusa ? guardarRecusa(visita, recusa) : undefined;
  useEffect(() => {
    campos.guardarRascunho(chaveDaRecusa, recusaAVista);
  }, [campos, chaveDaRecusa, recusaAVista]);
  /* A recusa a vista e a falha no selo andam juntas: a que voltou com o bloco (a largura) acende o selo de novo. */
  const recusaAgora = useRef(recusa);
  recusaAgora.current = recusa;
  useEffect(() => {
    if (recusaAgora.current) falha.registrar(produto.name, () => voltarAgora.current());
  }, [falha, produto.name]);
  /* "Mudar so neste": a pessoa vai mudar os codigos ela mesma; a recusa de voltar a herdar sai da casa com os codigos lidos. */
  const mudar = () => {
    campos.guardarRascunho(chaveDaRecusa, undefined);
    aoMudar();
  };

  return (
    <div ref={caixa} className="cda-cus-fiscal" data-inv="E6.heranca">
      {detalhe.toConfirm ? <span className="cdk-pill cda-cus-pilula">{t("cardapio.casa.custo.fiscal.aConfirmar")}</span> : null}
      {leitura.herdados.length && categoria ? <ListaDeCodigos titulo={t("cardapio.casa.custo.fiscal.herdado", { categoria })} codigos={leitura.herdados} /> : null}
      {leitura.proprios.length ? <ListaDeCodigos titulo={t("cardapio.casa.custo.fiscal.proprio")} codigos={leitura.proprios} /> : null}
      {!categoria && !detalhe.own ? <p className="cda-cus-nota">{t("cardapio.casa.custo.fiscal.semCategoria")}</p> : null}
      {leitura.faltam.length ? <p className="cda-cus-nota">{t("cardapio.casa.custo.fiscal.falta", { campos: juntar(leitura.faltam) })}</p> : null}
      {temImpostoProprio(detalhe) ? <p className="cda-cus-nota">{t("cardapio.casa.custo.fiscal.aliquotasProprias")}</p> : null}
      {revisar.length ? <p className="cda-cus-nota">{t("cardapio.casa.custo.fiscal.revisar", { campos: juntar(revisar) })}</p> : null}
      {pode.editarConfig ? (
        perguntando ? (
          <PerguntaNoLugar
            pergunta={t("cardapio.casa.custo.fiscal.perguntaHerdar")}
            consequencia={categoria ? t("cardapio.casa.custo.fiscal.consequenciaHerdar", { categoria }) : t("cardapio.casa.custo.fiscal.consequenciaSemCategoria")}
            manter={t("cardapio.casa.custo.fiscal.manterCodigos")}
            confirmar={t("cardapio.casa.custo.fiscal.simHerdar")}
            perigo
            confirmando={herdando}
            devolverA={() => caixa.current?.querySelector<HTMLElement>(".cda-cus-mudar") ?? null}
            aoManter={() => setPerguntando(false)}
            aoConfirmar={() => void voltarAHerdar()}
          />
        ) : (
          <div className="cda-cus-acoes">
            <Button variant="secondary" className="cda-cus-mudar" onClick={mudar}>
              {t("cardapio.casa.custo.fiscal.mudarSoNeste")}
            </Button>
            {detalhe.own ? (
              <Button variant="ghost" data-inv="E6.voltar-a-herdar" onClick={() => setPerguntando(true)}>
                {t("cardapio.casa.custo.fiscal.voltarAHerdar")}
              </Button>
            ) : null}
          </div>
        )
      ) : (
        <p className="cda-cus-nota" data-inv="R5.mudar">
          {t("cardapio.casa.estado.fiscalSoLeitura")}
        </p>
      )}
      {recusa ? (
        <FalhaNoLugar texto={t("cardapio.casa.custo.fiscal.naoSalvos", { motivo: recusa.frase })} aoTentar={recusa.repete ? () => void voltarAHerdar() : null} />
      ) : null}
      {resultado ? (
        <p className="cda-cus-resultado" role="status">
          {resultado}
        </p>
      ) : null}
    </div>
  );
}

function EditorDosCodigos({ produto, detalhe, aoTerminar }: { produto: Product; detalhe: FiscalProductDetail; aoTerminar: (frase: string | null) => void }) {
  const { t } = useTranslation();
  const { rascunhos, campos, coluna } = useCasa();
  const { gravar } = useGravadorDosCodigos(produto.id);
  const fraseDoErro = useFraseDoErro();
  const chave = chaveDosCodigos(produto.id);
  const { visita } = coluna;
  /* O que foi digitado nesta visita volta da casa quando o bloco remonta (a largura que troca a arvore). */
  const [guardado] = useState(() => lerCodigosGuardados(campos.lerRascunho(chave), visita));
  const [rascunho, setRascunho] = useState<CodesDraft>(() => guardado?.rascunho ?? codesDraft(detalhe.own));
  const [erros, setErros] = useState<ReadonlyMap<string, FieldIssue>>(() => new Map((detalhe.taxIssues ?? []).map((problema) => [problema.field, { reason: problema.reason }])));
  const [salvando, setSalvando] = useState(false);
  const [recusa, setRecusa] = useState<Recusa | null>(null);
  const [impostos, setImpostos] = useState(() => guardado?.impostos || (detalhe.taxIssues ?? []).some((problema) => ehImposto(problema.field)));
  const mudados = changedCodeFields(detalhe.own, rascunho, CAMPOS_DO_PRODUTO);
  const sujo = mudados.length > 0;

  /* O editor aberto mora na casa (plano 2.3): o que foi digitado e o grupo das aliquotas aberto. */
  useEffect(() => {
    campos.guardarRascunho(chave, guardarCodigos(visita, { rascunho, impostos }));
  }, [campos, chave, visita, rascunho, impostos]);

  /* O rascunho entra no resumo ("Alteracao nao salva") e na guarda de saida. */
  const { registrar } = rascunhos;
  useEffect(() => {
    if (!sujo) return;
    return registrar(chave, { key: "cardapio.casa.custo.fiscal.rascunho", params: { nome: produto.name } });
  }, [sujo, registrar, chave, produto.name]);

  /* A recusa de uma aliquota abre o grupo dos impostos. */
  const erroEmImposto = [...erros.keys()].some((campo) => ehImposto(campo as ProductFiscalField));
  useEffect(() => {
    if (erroEmImposto) setImpostos(true);
  }, [erroEmImposto]);

  const herdado = (campo: ProductFiscalField): string | null => {
    if (!herdavel(campo)) return null;
    const valor = detalhe.category?.codes?.[campo];
    if (valor === null || valor === undefined || valor === "") return null;
    if (campo === "origin") return t(ROTULO_DA_ORIGEM[Number(valor)] ?? ROTULO_DA_ORIGEM[0]);
    if (campo === "pisCofinsBaseMode") return t(ROTULO_DA_BASE[String(valor)] ?? ROTULO_DA_BASE.GROSS);
    return codigoParaLer(campo, valor);
  };
  const mudar = (campo: ProductFiscalField, valor: string) => {
    setRascunho((antes) => ({ ...antes, [campo]: valor }));
    setRecusa(null);
    if (erros.has(campo)) {
      const sem = new Map(erros);
      sem.delete(campo);
      setErros(sem);
    }
  };
  const salvar = async () => {
    if (salvando) return;
    setSalvando(true);
    setRecusa(null);
    const resposta = await gravar(codesBody(rascunho, CAMPOS_DO_PRODUTO));
    setSalvando(false);
    if (!resposta.ok) {
      const porCampo = serverFieldErrors(resposta.erro);
      setErros(porCampo);
      /* A recusa campo a campo se resolve no campo marcado: repetir igual voltaria igual. */
      setRecusa(porCampo.size ? { frase: t("cardapio.casa.custo.fiscal.confira"), repete: false } : { frase: fraseDoErro(resposta.erro), repete: podeRepetir(resposta.erro) });
      return;
    }
    aoTerminar(resposta.valor.action === "UNCHANGED" ? t("cardapio.casa.custo.fiscal.nadaMudou") : t("cardapio.casa.custo.fiscal.salvos"));
  };

  const doRegime = camposDoRegime(detalhe.taxRegime);
  return (
    <div className="cda-cus-fiscal cda-cus-fiscal--editando">
      <p className="cda-cus-so-vale">{t("cardapio.casa.custo.fiscal.soVale")}</p>
      <div className="cda-cus-campos" data-simetria="livre" data-inv="E6.regime E6.tamanhos">
        {doRegime.map((campo) => (
          <CampoFiscal
            key={campo}
            produtoId={produto.id}
            campo={campo}
            valor={rascunho[campo] ?? ""}
            herdado={herdado(campo)}
            erro={erros.get(campo) ?? null}
            aoMudar={(valor) => mudar(campo, valor)}
          />
        ))}
      </div>
      <Button
        variant="ghost"
        className="cda-cus-impostos-botao"
        aria-expanded={impostos}
        iconRight={<ChevronDown className="cda-cus-impostos-seta" size={16} aria-hidden="true" />}
        onClick={() => setImpostos((antes) => !antes)}
      >
        {t("cardapio.casa.custo.fiscal.impostos")}
      </Button>
      {impostos ? (
        <div className="cda-cus-impostos">
          <p className="cda-cus-nota">{t("cardapio.casa.custo.fiscal.impostosAjuda")}</p>
          {GRUPOS_DE_IMPOSTO.map((grupo) => (
            <div key={grupo.id} className="cda-cus-impostos__grupo" role="group" aria-label={t(GRUPO_DE_IMPOSTO[grupo.id])}>
              <p className="cda-cus-olho">{t(GRUPO_DE_IMPOSTO[grupo.id])}</p>
              <div className="cda-cus-campos" data-simetria="livre">
                {grupo.campos.map((campo) => (
                  <CampoFiscal
                    key={campo}
                    produtoId={produto.id}
                    campo={campo}
                    valor={rascunho[campo] ?? ""}
                    herdado={herdado(campo)}
                    erro={erros.get(campo) ?? null}
                    aoMudar={(valor) => mudar(campo, valor)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <div className="cda-cus-acoes">
        <Button variant="secondary" state={salvando ? "loading" : "idle"} onClick={() => void salvar()}>
          {t("cardapio.casa.custo.fiscal.salvar")}
        </Button>
        <Button variant="ghost" onClick={() => aoTerminar(null)}>
          {t("cardapio.casa.custo.fiscal.cancelar")}
        </Button>
      </div>
      {recusa ? <FalhaNoLugar texto={recusa.frase} aoTentar={recusa.repete ? () => void salvar() : null} /> : null}
    </div>
  );
}

const GRUPO_DE_IMPOSTO: Readonly<Record<"icms" | "pisCofins" | "ibsCbs", string>> = {
  icms: "cardapio.casa.custo.fiscal.grupo.icms",
  pisCofins: "cardapio.casa.custo.fiscal.grupo.pisCofins",
  ibsCbs: "cardapio.casa.custo.fiscal.grupo.ibsCbs",
};

/** Um codigo: texto com o tamanho dele, ou a lista fechada (CSOSN, CST, origem, base). O vazio herda. */
function CampoFiscal({
  produtoId,
  campo,
  valor,
  herdado,
  erro,
  aoMudar,
}: {
  produtoId: string;
  campo: ProductFiscalField;
  valor: string;
  herdado: string | null;
  erro: FieldIssue | null;
  aoMudar: (valor: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const textos = useTextosDoCampo();
  const ajuda = AJUDA_DO_CAMPO[campo];
  const marcador = herdado ? t("cardapio.casa.custo.fiscal.herda", { valor: herdado }) : undefined;
  /* Embaixo do campo: o erro; sem erro, a ajuda do codigo ou, sem ela, o herdado. */
  const textoDaAjuda = erro ? undefined : ajuda ? t(ajuda) : marcador;
  /* So aponta para o que esta na tela: o CasaCampo so escreve a ajuda e o erro quando ha (a aliquota sem herdado nao tem nenhum). */
  const descrito = erro ? `${id}-erro` : textoDaAjuda ? `${id}-ajuda` : undefined;
  /* A chave do campo na casa: o foco volta a ele quando o bloco remonta (BlocoCustoENota). */
  const campoDaCasa = `custo.fiscal-${campo}:${produtoId}`;
  return (
    <div className="cda-cus-campo">
      <CasaCampo id={id} rotulo={t(ROTULO_DO_CAMPO[campo])} textos={textos} ajuda={textoDaAjuda} erro={erro ? t(chaveDoMotivo(erro.reason)) : null}>
        {ehDeLista(campo) ? (
          <EscolhaFiscal id={id} campo={campo} campoDaCasa={campoDaCasa} valor={valor} marcador={marcador} descrito={descrito} invalido={erro !== null} aoMudar={aoMudar} />
        ) : (
          <span className="cdf-ctl">
            <input
              id={id}
              type="text"
              value={valor}
              data-campo={campoDaCasa}
              placeholder={marcador}
              inputMode={tecladoDoCampo(campo)}
              maxLength={tamanhoDoCampo(campo)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={erro ? true : undefined}
              aria-describedby={descrito}
              onChange={(evento) => aoMudar(evento.target.value)}
            />
          </span>
        )}
      </CasaCampo>
    </div>
  );
}

/* As escolhas de cada lista fechada (o valor guardado e o rotulo). */
function useOpcoes(campo: CampoDeLista): ReadonlyArray<{ valor: string; rotulo: string }> {
  const { t } = useTranslation();
  return useMemo(() => {
    if (campo === "origin") return ORIGIN_OPTIONS.map((origem) => ({ valor: String(origem), rotulo: t(ROTULO_DA_ORIGEM[origem]) }));
    if (campo === "pisCofinsBaseMode") return Object.keys(ROTULO_DA_BASE).map((base) => ({ valor: base, rotulo: t(ROTULO_DA_BASE[base]) }));
    return (campo === "csosn" ? CSOSN_OPTIONS : CST_ICMS_OPTIONS).map((codigo) => ({ valor: codigo, rotulo: codigo }));
  }, [campo, t]);
}

function EscolhaFiscal({
  id,
  campo,
  campoDaCasa,
  valor,
  marcador,
  descrito,
  invalido,
  aoMudar,
}: {
  id: string;
  campo: CampoDeLista;
  campoDaCasa: string;
  valor: string;
  marcador: string | undefined;
  /** A ajuda ou o erro embaixo do campo, como no campo de texto. */
  descrito: string | undefined;
  /** O servidor recusou este codigo (o erro esta embaixo). */
  invalido: boolean;
  aoMudar: (valor: string) => void;
}) {
  const { t } = useTranslation();
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const [aberto, setAberto] = useState(false);
  const opcoes = useOpcoes(campo);
  const atual = opcoes.find((opcao) => opcao.valor === valor) ?? null;
  /* O codigo guardado fora da tabela da NFC-e continua a vista, para ser trocado. */
  const fora = valor && !atual ? t("cardapio.casa.custo.fiscal.naoVale", { codigo: valor }) : null;
  const vazio = marcador ?? t("cardapio.casa.custo.fiscal.escolha");
  const escolher = (proximo: string) => {
    setAberto(false);
    if (proximo !== valor) aoMudar(proximo);
  };
  return (
    <span className="cdf-ctl cda-cus-escolha">
      <button
        ref={setAncora}
        id={id}
        type="button"
        className={atual || fora ? "cda-cus-escolha__botao" : "cda-cus-escolha__botao cda-cus-escolha__botao--vazio"}
        data-campo={campoDaCasa}
        aria-labelledby={`${id}-rotulo ${id}`}
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-invalid={invalido ? true : undefined}
        aria-describedby={descrito}
        onClick={() => setAberto((antes) => !antes)}
      >
        <span className="cda-cus-escolha__texto">{atual?.rotulo ?? fora ?? vazio}</span>
        <ChevronDown className="cda-cus-escolha__seta" size={16} aria-hidden="true" />
      </button>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} rotulo={t(ROTULO_DO_CAMPO[campo])}>
        <ItemDoPainel escolhido={!valor} aoEscolher={() => escolher("")}>
          {vazio}
        </ItemDoPainel>
        {opcoes.map((opcao) => (
          <ItemDoPainel key={opcao.valor} escolhido={opcao.valor === valor} aoEscolher={() => escolher(opcao.valor)}>
            {opcao.rotulo}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </span>
  );
}
