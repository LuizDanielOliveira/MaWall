import { useEffect, useState } from "react";
import { Check, CircleAlert, Eye, History, LoaderCircle, PenLine, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RestaurantOsMark } from "../../../../design-system/v2/BrandMark";
import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import { Button } from "../../../../ui/components/Button";
import { requestWorkspaceNavigation } from "../../../../ui/workspace-navigation";
import { setCardapioExperience } from "../../cardapio-preference";
import { joinList } from "../../model/texto";
import { useCasa, type CasaEstadoDaGravacao } from "../casa-contexto";
import { useConfigDaLoja } from "../casa-dados";
import { PerguntaNoLugar } from "../pecas/PerguntaNoLugar";
import { MudancasDestaVisita } from "./MudancasDestaVisita";
import "./trilho.css";

/*
 * O RESUMO DO TRILHO (conceito 3.3), de cima para baixo, no cartao do kit
 * (`cdk-summary`: raio 18, respiro 10, vao 8):
 *   1. a loja da lente: o disco de 40 com o logo, ou as iniciais na cor da
 *      loja, e o nome em 15/700 ("Caserita"); em "Todas as marcas", o disco
 *      da casca (o simbolo da casa) e "Todas as marcas";
 *   2. o selo de gravacao (`cdk-savesum`, 26), com os cinco estados e a
 *      verdade da gravacao inteira (`useCasa().gravacao`, que ja conta o lote,
 *      o catalogo, as paginas e o Desfazer): "Tudo salvo - 19:41",
 *      "Salvando...", "Alteracao nao salva", "Nao foi salvo - confira", "So
 *      leitura". Presa a ele, a pergunta de saida (conceito 4.11);
 *   3. "Mudancas desta visita (4)", so quando ha o que desfazer;
 *   4. "Cardapio de antes" (o nome acessivel diz "Voltar ao Cardapio de
 *      antes"): grava a preferencia que ja existe e troca de tela, pela guarda
 *      de saida da casa (`requestWorkspaceNavigation`).
 * O disco mostra a loja com a cor dela, nao a do painel: e um espelho da loja
 * (`data-espelho`, que as reguas da bancada pulam).
 * Comentario sem acento (catraca de i18n).
 */

const CONECTIVOS = new Set(["da", "de", "do", "das", "dos", "e"]);

/** As iniciais da loja: as duas primeiras palavras que nao sao conectivos ("Dom Vitorio": DV). */
function iniciaisDe(nome: string): string {
  return nome
    .split(/\s+/)
    .filter((palavra) => palavra && !CONECTIVOS.has(palavra.toLowerCase()))
    .slice(0, 2)
    .map((palavra) => (Array.from(palavra)[0] ?? "").toLocaleUpperCase())
    .join("");
}

/** A loja que a lente mostra: o disco e o nome (S2: a marca recorta o cardapio). */
function LojaDaLente() {
  const { lojaDaLente } = useCasa();
  const lente = useBrandLens();
  const config = useConfigDaLoja();
  const [quebrada, setQuebrada] = useState<string | null>(null);
  const id = lojaDaLente.id ?? MAIN_STORE_ID;
  const marca = lente.brands.find((item) => item.id === id) ?? (lente.activeBrand?.id === id ? lente.activeBrand : null);
  const principal = id === MAIN_STORE_ID;
  const logo = lojaDaLente.todas ? null : (marca?.logoUrl ?? (principal ? (config?.logoUrl ?? null) : null));
  useEffect(() => setQuebrada(null), [logo]);
  const cor = lojaDaLente.cor;
  const estilo = cor ? { ["--cdk-loja-cor" as string]: cor.cor, ["--cdk-loja-tinta" as string]: cor.tinta } : undefined;
  return (
    <div className="cdk-summary__id" data-inv="S2">
      <span className={cor ? "cdk-summary__disco cdk-summary__disco--cor" : "cdk-summary__disco"} style={estilo} data-espelho="" aria-hidden="true">
        {lojaDaLente.todas ? (
          <RestaurantOsMark width={22} height={22} />
        ) : logo && quebrada !== logo ? (
          <img src={logo} alt="" loading="lazy" decoding="async" onError={() => setQuebrada(logo)} />
        ) : (
          iniciaisDe(lojaDaLente.nome)
        )}
      </span>
      <strong className="cdk-summary__loja">{lojaDaLente.nome}</strong>
    </div>
  );
}

const ICONE_DO_SELO: Readonly<Record<CasaEstadoDaGravacao, LucideIcon>> = {
  ok: Check,
  busy: LoaderCircle,
  warn: PenLine,
  bad: CircleAlert,
  muted: Eye,
};

/** O texto do selo em cada estado (as chaves do ramo da casca). */
function useTextoDoSelo(): string {
  const { t } = useTranslation();
  const { gravacao } = useCasa();
  const { estado, hora, terminando } = gravacao;
  if (estado === "muted") return t("cardapio.casa.selo.soLeitura");
  if (estado === "busy") return terminando ? t("cardapio.casa.selo.terminando") : t("cardapio.casa.selo.salvando");
  if (estado === "bad") return t("cardapio.casa.selo.falhou");
  if (estado === "warn") return t("cardapio.casa.selo.rascunho");
  return hora ? t("cardapio.casa.selo.okAs", { hora }) : t("cardapio.casa.selo.ok");
}

/** O selo de gravacao do resumo (N.salva-sozinho: o cardapio salva sozinho e diz como foi). */
export function SeloDoResumo() {
  const { gravacao } = useCasa();
  const texto = useTextoDoSelo();
  const Icone = ICONE_DO_SELO[gravacao.estado];
  return (
    <span className={`cdk-savesum cdk-savesum--${gravacao.estado}`} role="status" data-inv="N.salva-sozinho">
      <Icone className={gravacao.estado === "busy" ? "cdk-savesum__ic ds-btn-spinner" : "cdk-savesum__ic"} size={16} aria-hidden="true" />
      <span className="cdk-savesum__t">{texto}</span>
    </span>
  );
}

/*
 * Ate quantas letras a frase da pergunta leva o segundo nome por extenso (o
 * jeito de `pizzasAVista`, em Sabores, mas contando a frase inteira: a
 * contagem e o "e mais N" tambem ocupam a linha). E uma conta, nao uma
 * medida: a 360 a caixa da pergunta deixa uns 298 px de texto (14,5 px em
 * negrito na regua de antes; 14 na regua unica, umas 40 letras por linha), e 72 letras cabem em 2 linhas com folga
 * para a quebra entre palavras. A bancada confere a 360.
 */
const LETRAS_EM_DUAS_LINHAS = 72;

/**
 * A pergunta de saida (conceito 4.11), aberta quando a pessoa pede para sair
 * (trilho do app, outra marca, voltar do navegador) com falha ou rascunho, e
 * presa ao selo. Com falha: "1 mudanca nao foi salva: Kuat 2 litros." com
 * "Tentar de novo" e "Sair sem salvar". Com rascunho: "Descartar as alteracoes
 * que nao foram salvas?" com "Continuar editando" e "Descartar". O foco vai
 * para a escolha que fica; o Esc fica, sem tentar de novo.
 * A frase diz no maximo 2 nomes por extenso e o resto em "e mais N" ("30
 * mudancas nao foram salvas: Kuat 2 litros, Coca-Cola e mais 28."): a lista
 * inteira de um lote de 30 recusados passaria de 2 linhas a 360. O segundo
 * nome so entra quando a frase cabe em `LETRAS_EM_DUAS_LINHAS`; com nomes
 * longos, so o primeiro e "e mais N". O primeiro vai sempre inteiro, nunca
 * cortado: a pergunta diz o que nao foi salvo (os nomes chegam sem vazio e
 * sem repetir, `nomesDasFalhas`). A contagem do comeco continua a de todas as
 * falhas.
 */
export function PerguntaDeSaida() {
  const { t, i18n } = useTranslation();
  const { gravacao } = useCasa();
  const saida = gravacao.saida;
  if (!saida) return null;
  const falha = saida.motivo === "falha";
  const { nomes } = saida;
  const total = saida.falhas.length;
  const frase = (lista: string) => t("cardapio.casa.estado.saidaComFalha", { count: total, lista });
  /* A frase com falha: os 2 primeiros nomes quando cabem; senao so o primeiro, e o resto em "e mais N". */
  const fraseDaFalha = (): string => {
    const comDois =
      nomes.length > 2
        ? frase(t("cardapio.casa.estado.listaEMais", { a: nomes[0], b: nomes[1], count: nomes.length - 2 }))
        : frase(joinList(i18n.language, nomes));
    if (nomes.length < 2 || comDois.length <= LETRAS_EM_DUAS_LINHAS) return comDois;
    return frase(t("cardapio.casa.estado.nomeEMais", { a: nomes[0], count: nomes.length - 1 }));
  };
  const pergunta = !falha
    ? t("cardapio.casa.estado.descartarPergunta")
    : nomes.length
      ? fraseDaFalha()
      : t("cardapio.casa.selo.falhou");
  return (
    <PerguntaNoLugar
      pergunta={pergunta}
      manter={falha ? t("cardapio.casa.estado.tentarDeNovo") : t("cardapio.casa.estado.continuarEditando")}
      confirmar={falha ? t("cardapio.casa.estado.sairSemSalvar") : t("cardapio.casa.estado.descartar")}
      perigo
      aoManter={falha ? saida.tentarDeNovo : saida.ficar}
      aoConfirmar={saida.sair}
      aoDesistir={saida.ficar}
    />
  );
}

/** "Cardapio de antes" (0.rota e N.volta): a preferencia de sempre, pela guarda de saida. */
export function CardapioDeAntes() {
  const { t } = useTranslation();
  return (
    <Button
      variant="ghost"
      block
      className="cdk-summary__acao cdk-summary__antes"
      iconLeft={<History size={16} aria-hidden="true" />}
      aria-label={t("cardapio.casa.voltarAoCardapioDeAntes")}
      data-inv="0.rota N.volta"
      onClick={() => requestWorkspaceNavigation(() => setCardapioExperience("antigo"))}
    >
      <span className="cdk-summary__rotulo">{t("cardapio.casa.cardapioDeAntes")}</span>
    </Button>
  );
}

/** O miolo do resumo do trilho. `perguntaAqui`: a pergunta de saida mora presa ao selo (com o resumo a vista). */
export function ResumoDoTrilho({ perguntaAqui }: { perguntaAqui: boolean }) {
  return (
    <>
      <LojaDaLente />
      <SeloDoResumo />
      {perguntaAqui ? <PerguntaDeSaida /> : null}
      <MudancasDestaVisita />
      <CardapioDeAntes />
    </>
  );
}

/**
 * O topo da camada 1 do celular (conceito 9): a loja, o selo (so o icone a
 * vista; o texto continua para o leitor de tela) e "Cardapio de antes".
 */
export function TopoDoCelular() {
  return (
    <div className="cdk-mtop cdk-mtop--resumo">
      <LojaDaLente />
      <SeloDoResumo />
      <CardapioDeAntes />
    </div>
  );
}
