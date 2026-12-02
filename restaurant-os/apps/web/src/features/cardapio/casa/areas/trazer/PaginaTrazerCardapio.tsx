import { useEffect, useRef, type ReactNode } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { IMPORT_LIMITS } from "../../../../../lib/marketing-import.js";
import { marketingImportScope } from "../../../../../lib/marketing-import-scope";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { CabecaDaCasa } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { RodapeDaCasa } from "../../pecas/RodapeDaCasa";
import { PassoCadastrar, RecibosDaSessao } from "./PassoCadastrar";
import { PassoConferir } from "./PassoConferir";
import { PassoTrazer } from "./PassoTrazer";
import { useImportacao, type PassoDoImportador, type SessaoDeImportacao } from "./use-importacao";
import "./trazer.css";

/*
 * TRAZER CARDAPIO, a pagina do palco (conceito 4.2; INVENTARIO 12, P1 e
 * V7): foto, planilha ou texto colado; ate 100 itens, que chegam desligados.
 * Abre do "Trazer cardapio" de Produtos (o cabecalho e o vazio) com "< Produtos"
 * e anda em tres passos: "1 Trazer", "2 Conferir os itens", "3 Cadastrar
 * desligados". O passo da vez esta na faixa de cima (o anterior com o visto;
 * da para voltar a ele tocando); o botao da vez mora no rodape, e e o unico
 * dourado da vista. Os recibos da sessao ficam no pe de todos os passos.
 * Depois de cadastrar, "Conferir em Produtos" leva a "Fora do cardapio" com os
 * criados primeiro (`?filtro=fora&ordem=novos`). A logica e a do importador
 * de hoje (`use-importacao.ts`); a pele, a da casa. Sem permissao de mudar o
 * cardapio, so a frase de leitura.
 * A pergunta de saida por rascunho mora no rodape (conceito 4.11, "pergunta
 * no lugar"; GUIA 5.2): ele se registra na casa (`receberSaida`) e desenha
 * `saidaNoLugar` no lugar dos botoes, com o foco em "Continuar editando",
 * seja o gesto o "< Produtos" daqui, o trilho, o voltar do navegador ou outra
 * marca. No celular, como o produto aberto, o rodape nao se registra: ela
 * sobe ao topo do palco. O cadastro que segue depois de a pagina sair aparece
 * nas frases do topo quando ela abre de novo ("Cadastrando 3 de 12...").
 * Comentario sem acento (catraca de i18n).
 */

const TITULO = "cda-tra-titulo";

export default function PaginaTrazerCardapio() {
  const { user } = useAuth();
  /* Os recibos nunca passam de uma pessoa, conta ou filial a outra: a sessao nasce de novo com o escopo. */
  const escopo = user ? marketingImportScope(user) : "sem-pessoa";
  return <SessaoDoImportador key={escopo} escopo={escopo} />;
}

const PASSOS: readonly PassoDoImportador[] = ["trazer", "conferir", "cadastrar"];
const ROTULO_DO_PASSO: Readonly<Record<PassoDoImportador, string>> = {
  trazer: "cardapio.casa.trazer.passo.trazer",
  conferir: "cardapio.casa.trazer.passo.conferir",
  cadastrar: "cardapio.casa.trazer.passo.cadastrar",
};

function SessaoDoImportador({ escopo }: { escopo: string }) {
  const { t } = useTranslation();
  const { ir, chegada, pode, gravacao, largura } = useCasa();
  const sessao = useImportacao(escopo);
  const origem = areaDe(chegada.veioDe ?? "produtos");
  const voltar = () => ir({ pagina: null }, { modo: "push" });
  const corpo = useRef<HTMLDivElement | null>(null);
  const { passo } = sessao;

  /* O rodape (so com ele na tela, e fora do celular) recebe a pergunta de saida da casa por rascunho. */
  const registraSaida = pode.editar && !sessao.sessaoMudou && largura !== "celular";
  const { receberSaida } = gravacao;
  useEffect(() => (registraSaida ? receberSaida() : undefined), [registraSaida, receberSaida]);
  const saidaAqui = registraSaida ? gravacao.saidaNoLugar : null;

  /* Trocar de passo leva a rolagem ao comeco e o foco ao titulo do passo (abrir a pagina nao mexe no foco). */
  const passoAntes = useRef(passo);
  useEffect(() => {
    if (passoAntes.current === passo) return;
    passoAntes.current = passo;
    const caixa = corpo.current;
    if (!caixa) return;
    caixa.scrollTop = 0;
    caixa.querySelector<HTMLElement>(".cda-tra-passo-titulo")?.focus({ preventScroll: true });
  }, [passo]);

  /* A cabeca unica da casa (regua unica 4.7): o voltar com o rotulo a vista e o titulo na faixa de 52; a frase e a
     pergunta (some so com a janela baixa, como a dos destinos); os passos ficam no corpo. */
  const cabeca = (
    <CabecaDaCasa
      id={TITULO}
      titulo={t("cardapio.casa.trazer.titulo")}
      classe="cda-tra-cabeca"
      voltar={{ rotulo: t("cardapio.casa.voltarPara", { lugar: t(origem.rotulo) }), aoVoltar: voltar, classe: "cda-tra-voltar" }}
      pergunta={t("cardapio.casa.trazer.frase")}
    />
  );

  if (!pode.editar || sessao.sessaoMudou) {
    return (
      <section className="cdk-stage cda-tra" aria-labelledby={TITULO} data-casa-area="trazer" data-inv="12.importar P1 V7.importar">
        {cabeca}
        <div className="cda-tra-folha cda-tra-folha--so-frase">
          <p className="cda-tra-nota" role="status">
            {sessao.sessaoMudou ? t("cardapio.casa.trazer.sessaoMudou") : t("cardapio.casa.estado.soLeitura")}
          </p>
        </div>
      </section>
    );
  }

  const alcancavel = (alvo: PassoDoImportador) =>
    alvo === "trazer" || (alvo === "conferir" && sessao.itens.length > 0) || (alvo === "cadastrar" && (sessao.prontidao.pronto || sessao.feitos !== null));
  const indiceDaVez = PASSOS.indexOf(passo);
  /* A pergunta da casa toma o rodape (vem de um gesto de ir); o foco nasce em "Continuar editando" e o Esc fica. */
  const perguntaDeSaida = saidaAqui ? (
    <PerguntaNoLugar
      pergunta={t("cardapio.casa.estado.descartarPergunta")}
      manter={t("cardapio.casa.estado.continuarEditando")}
      confirmar={t("cardapio.casa.estado.descartar")}
      perigo
      aoManter={saidaAqui.ficar}
      aoConfirmar={saidaAqui.sair}
      aoDesistir={saidaAqui.ficar}
    />
  ) : undefined;

  return (
    <section className="cdk-stage cda-tra" aria-labelledby={TITULO} data-casa-area="trazer" data-inv="12.importar P1 V7.importar">
      {cabeca}
      <div className="cda-tra-folha">
        <ol className="cda-tra-passos" aria-label={t("cardapio.casa.trazer.passos")}>
          {PASSOS.map((alvo, indice) => {
            const feito = indice < indiceDaVez;
            const conteudo = (
              <>
                <span className="cda-tra-passos__numero" aria-hidden="true">
                  {feito ? <Check size={16} /> : indice + 1}
                </span>
                <span className="cda-tra-passos__rotulo">{t(ROTULO_DO_PASSO[alvo])}</span>
              </>
            );
            /* Na folha estreita (360 a 390) so o passo da vez mostra o nome; os outros ficam no numero, e o nome
               vai so para o leitor de tela (trazer.css): tres nomes numa fileira partiriam "desligados" ao meio. */
            const classe = alvo === passo ? "cda-tra-passos__item is-atual" : feito ? "cda-tra-passos__item is-outro is-feito" : "cda-tra-passos__item is-outro";
            return (
              <li key={alvo} className={classe}>
                {alvo !== passo && alcancavel(alvo) && !sessao.ocupado ? (
                  <button type="button" className="cda-tra-passos__ir cda-tra-passos__ir--botao" onClick={() => sessao.setPasso(alvo)}>
                    {conteudo}
                  </button>
                ) : (
                  <span className="cda-tra-passos__ir" aria-current={alvo === passo ? "step" : undefined}>
                    {conteudo}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <div ref={corpo} className="cda-tra-corpo">
          <h3 className="cda-tra-passo-titulo ros-sr-only" tabIndex={-1}>
            {t(ROTULO_DO_PASSO[passo])}
          </h3>
          <Avisos sessao={sessao} />
          {passo === "trazer" ? <PassoTrazer sessao={sessao} /> : passo === "conferir" ? <PassoConferir sessao={sessao} /> : <PassoCadastrar sessao={sessao} />}
          <RecibosDaSessao sessao={sessao} />
        </div>
        <RodapeDaCasa pergunta={perguntaDeSaida} esquerda={<VoltarUmPasso sessao={sessao} />} direita={<AcaoDaVez sessao={sessao} />} />
      </div>
    </section>
  );
}

/**
 * As frases da sessao inteira: o cadastro de uma visita de antes que ainda corre (o passo 3 diz o
 * andamento do daqui), o aviso do que acabou de acontecer, o erro e a moeda que nao e real.
 */
function Avisos({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const linhas: ReactNode[] = [];
  if (sessao.cadastrando && sessao.passo !== "cadastrar") {
    linhas.push(
      <p key="andamento" className="cda-tra-nota" role="status">
        {t("cardapio.casa.trazer.cadastrar.cadastrando", { feitos: sessao.cadastrando.feitos, total: sessao.cadastrando.total })}
      </p>,
    );
  }
  if (sessao.moeda !== null && !sessao.moedaEmReais) {
    linhas.push(
      <p key="moeda" className="cdf-field__error cda-tra-erro" role="alert">
        {t("cardapio.casa.trazer.cadastrar.outraMoeda")}
      </p>,
    );
  }
  if (sessao.erro) {
    linhas.push(
      <p key="erro" className="cdf-field__error cda-tra-erro" role="alert">
        {sessao.erro}
      </p>,
    );
  }
  if (sessao.aviso) {
    linhas.push(
      <p key="aviso" className="cda-tra-nota" role="status">
        {sessao.aviso}
      </p>,
    );
  }
  return linhas.length ? <div className="cda-tra-avisos">{linhas}</div> : null;
}

function VoltarUmPasso({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  if (sessao.passo === "trazer") return null;
  const anterior: PassoDoImportador = sessao.passo === "cadastrar" ? "conferir" : "trazer";
  return (
    <Button
      variant="ghost"
      aria-disabled={sessao.ocupado ? true : undefined}
      onClick={() => {
        if (!sessao.ocupado) sessao.setPasso(anterior);
      }}
    >
      {t("cardapio.casa.trazer.voltarPasso", { passo: t(ROTULO_DO_PASSO[anterior]) })}
    </Button>
  );
}

/** O botao da vez (o unico dourado da vista): conferir, seguir, cadastrar ou ir a Produtos. */
function AcaoDaVez({ sessao }: { sessao: SessaoDeImportacao }) {
  const { t } = useTranslation();
  const { ir } = useCasa();
  const { passo, prontidao, cadastrando, feitos } = sessao;
  if (passo === "trazer") {
    return (
      <Button
        variant="primary"
        aria-disabled={sessao.ocupado ? true : undefined}
        onClick={() => {
          if (!sessao.ocupado) sessao.conferir();
        }}
      >
        {t("cardapio.casa.trazer.trazer.seguir")}
      </Button>
    );
  }
  if (passo === "conferir") {
    const falta = prontidao.demais
      ? t("cardapio.casa.trazer.conferir.demais", { limite: IMPORT_LIMITS.batch })
      : prontidao.comErro
        ? t("cardapio.casa.trazer.conferir.comErro", { count: prontidao.comErro })
        : prontidao.semConferir
          ? t("cardapio.casa.trazer.conferir.falta", { count: prontidao.semConferir })
          : null;
    return (
      <span className="cda-tra-acao">
        {falta ? (
          <span className="cda-tra-nota cda-tra-acao__falta" role="status">
            {falta}
          </span>
        ) : null}
        <Button
          variant="primary"
          aria-disabled={prontidao.pronto ? undefined : true}
          onClick={() => {
            if (prontidao.pronto) sessao.setPasso("cadastrar");
          }}
        >
          {t("cardapio.casa.trazer.conferir.seguir")}
        </Button>
      </span>
    );
  }
  if (feitos && !cadastrando && !prontidao.marcados.length) {
    return (
      <Button variant="primary" onClick={() => ir({ area: "produtos", filtro: "fora", ordem: "novos" }, { modo: "push" })}>
        {t("cardapio.casa.trazer.cadastrar.verEmProdutos")}
      </Button>
    );
  }
  const quantos = prontidao.marcados.length;
  return (
    <Button
      variant="primary"
      state={cadastrando ? "loading" : "idle"}
      aria-disabled={prontidao.pronto ? undefined : true}
      onClick={() => {
        if (prontidao.pronto) void sessao.cadastrar();
      }}
    >
      {/* Zero nao tem numero na frase (o plural de 0 em pt-BR e o "one"). */}
      {quantos ? t("cardapio.casa.trazer.cadastrar.botao", { count: quantos }) : t("cardapio.casa.trazer.passo.cadastrar")}
    </Button>
  );
}
