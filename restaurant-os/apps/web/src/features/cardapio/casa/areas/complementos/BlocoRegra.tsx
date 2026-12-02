import { useId, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, ModifierGroupInput } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { CasaCampo, CasaCampoTexto, CasaPasso, CasaSegmentado } from "../../casa-campos";
import { regraDoGrupo, type TextosDaRegra } from "../../espelho/espelho-etapas";
import { BlocoDaCasa } from "../../pecas/EditorDaCasa";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import {
  corpoDoPapel,
  limitesDosPassos,
  mudancaDaObrigacao,
  mudancaDoPasso,
  papelDe,
  recusaDaCobranca,
  regraDe,
  regraFixa,
  type Cobranca,
  type PapelDoGrupo,
} from "./regras-do-grupo";
import { useAcoesDeComplementos } from "./use-complementos";
import "./complementos.css";

/*
 * REGRA, "Como o cliente escolhe?" (conceito 4.5):
 *   - Papel: o painel preso ao botao com "Tamanho", "Sabores" e "Outro
 *     (adicional, borda, bebida...)", os tres de `ROLE_RULES`. Trocar o papel
 *     grava o papel com a regra fixa dele (o servidor recusa sem ela) e entra
 *     no historico sem Desfazer;
 *   - Nome (a loja reconhece a borda e a bebida pelo nome) e Descricao (so a
 *     casa ve);
 *   - [Obrigatorio | Opcional]: obrigatorio poe o minimo em 1 e diz
 *     "Obrigatorio: no minimo 1.";
 *   - "O cliente escolhe de [min] a [max]": minimo de 0 a 20, maximo de 1 a
 *     20, o minimo nunca passa do maximo (os passos param no limite);
 *   - "Preco das escolhas" [Soma todas | So a mais cara]: "so a mais cara"
 *     com maximo 1 e recusado no campo, com a frase;
 *   - "Posicao na lista de grupos" (a ordem de antes);
 *   - a previa com a regra da loja: "O cliente le: 'Escolha 1 - obrigatorio'".
 * No papel Sabores ou Tamanho, minimo, maximo, obrigatorio e preco viram
 * leitura, com a frase da regra fixa.
 * Comentario sem acento (catraca de i18n).
 */

const ROTULO_DO_PAPEL: Readonly<Record<PapelDoGrupo, string>> = {
  SIZE: "cardapio.casa.complementos.regra.papelTamanho",
  HALVES: "cardapio.casa.complementos.regra.papelSabores",
  STANDARD: "cardapio.casa.complementos.regra.papelOutro",
};
const PAPEIS: readonly PapelDoGrupo[] = ["SIZE", "HALVES", "STANDARD"];

function useTextosDaRegra(): TextosDaRegra {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      opcional: t("cardapio.espelho.regra.opcional"),
      ateUm: t("cardapio.espelho.regra.ateUm"),
      ate: (n: number) => t("cardapio.espelho.regra.ate", { n }),
      um: t("cardapio.espelho.regra.um"),
      exatos: (n: number) => t("cardapio.espelho.regra.exatos", { n }),
      aoMenos: (n: number) => t("cardapio.espelho.regra.aoMenos", { n }),
      deA: (min: number, max: number) => t("cardapio.espelho.regra.deA", { min, max }),
    }),
    [t],
  );
}

export function BlocoRegra({ grupo, aoFicarAVista }: { grupo: ModifierGroup; aoFicarAVista?: () => void }) {
  const { t } = useTranslation();
  const acoes = useAcoesDeComplementos();
  const textos = useTextosDoCampo();
  const textosDaRegra = useTextosDaRegra();
  const id = useId();
  const papel = papelDe(grupo);
  const regra = regraDe(grupo);
  const fixa = regraFixa(papel);
  const limites = limitesDosPassos(regra);
  const gravacaoDoPapel = useGravacaoDoCampo(acoes.errorOf("group", grupo.id, "role"), `catalogo:group:${grupo.id}:role`);
  const gravacaoDoNome = useGravacaoDoCampo(acoes.errorOf("group", grupo.id, "name"), `catalogo:group:${grupo.id}:name`);
  const gravacaoDaDescricao = useGravacaoDoCampo(acoes.errorOf("group", grupo.id, "description"), `catalogo:group:${grupo.id}:description`);
  const gravacaoDaRegra = useGravacaoDoCampo(acoes.errorOf("group", grupo.id, "rule"), `catalogo:group:${grupo.id}:rule`);
  const gravacaoDaPosicao = useGravacaoDoCampo(acoes.errorOf("group", grupo.id, "order"), `catalogo:group:${grupo.id}:order`);
  const [recusaDoNome, setRecusaDoNome] = useState<string | null>(null);
  const [recusaDaCobrancaAVista, setRecusa] = useState(false);
  const caixaDoPapel = useRef<HTMLSpanElement | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);

  const mudarRegra = (depois: Partial<ModifierGroupInput>) => {
    void gravacaoDaRegra.gravar(
      () => acoes.mudarGrupo(grupo, depois, "rule", { key: "cardapio.casa.complementos.historico.grupoRegra", params: { name: grupo.name } }),
      () => !acoes.isPending(grupo.id),
    );
  };
  const fecharPapel = () => {
    setAncora(null);
    caixaDoPapel.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };
  const leitura = t("cardapio.casa.complementos.regra.leitura", {
    regra: regraDoGrupo({ obrigatorio: regra.obrigatorio, min: regra.minimo, max: regra.maximo }, textosDaRegra),
    tipo: regra.obrigatorio ? t("cardapio.casa.complementos.regra.leituraObrigatorio") : t("cardapio.casa.complementos.regra.leituraOpcional"),
  });

  return (
    <BlocoDaCasa
      id={`${id}-regra`}
      olho={t("cardapio.casa.complementos.regra.olho")}
      pergunta={t("cardapio.casa.complementos.regra.pergunta")}
      bloco="grupo-regra"
      aoFicarAVista={aoFicarAVista}
    >
      <div className="cda-com-regra" data-inv="H5 H6 4.grupo">
        <div className="cda-com-regra__dupla">
          <CasaCampo id={`${id}-papel`} rotulo={t("cardapio.casa.complementos.regra.papel")} gravacao={gravacaoDoPapel.gravacao} textos={textos}>
            <span ref={caixaDoPapel} className="cda-com-regra__papel" data-inv="4.papel T8">
              <Button
                id={`${id}-papel`}
                variant="secondary"
                aria-haspopup="menu"
                aria-expanded={ancora !== null}
                iconRight={<ChevronDown size={16} aria-hidden="true" />}
                onClick={() => (ancora ? fecharPapel() : setAncora(caixaDoPapel.current))}
              >
                {t(ROTULO_DO_PAPEL[papel])}
              </Button>
            </span>
            <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={fecharPapel} rotulo={t("cardapio.casa.complementos.regra.papelPainel")}>
              {PAPEIS.map((item) => (
                <ItemDoPainel
                  key={item}
                  escolhido={item === papel}
                  aoEscolher={() => {
                    fecharPapel();
                    if (item === papel) return;
                    void gravacaoDoPapel.gravar(
                      () => acoes.mudarGrupo(grupo, corpoDoPapel(item), "role", { key: "cardapio.casa.complementos.historico.grupoPapel", params: { name: grupo.name } }, false),
                      () => !acoes.isPending(grupo.id),
                    );
                  }}
                >
                  {t(ROTULO_DO_PAPEL[item])}
                </ItemDoPainel>
              ))}
            </PainelPreso>
          </CasaCampo>
          <span data-inv="4.nome H5.nome.obrigatorio">
            <CasaCampoTexto
              rotulo={t("cardapio.casa.complementos.regra.nome")}
              valor={grupo.name}
              max={80}
              ajuda={recusaDoNome ?? t("cardapio.casa.complementos.regra.nomeAjuda")}
              chave={`complementos.grupoNome:${grupo.id}`}
              gravacao={gravacaoDoNome.gravacao}
              textos={textos}
              onGravar={(nome) => {
                if (nome.trim().length < 1) {
                  setRecusaDoNome(t("cardapio.casa.complementos.regra.nomeVazio"));
                  return;
                }
                setRecusaDoNome(null);
                void gravacaoDoNome.gravar(
                  () => acoes.mudarGrupo(grupo, { name: nome }, "name", { key: "cardapio.casa.complementos.historico.grupoNome", params: { name: nome } }),
                  () => !acoes.isPending(grupo.id),
                );
              }}
            />
          </span>
        </div>
        <span data-inv="H5.descricao.interna">
          <CasaCampoTexto
            rotulo={t("cardapio.casa.complementos.regra.descricao")}
            valor={grupo.description ?? ""}
            max={300}
            linhas={2}
            ajuda={t("cardapio.casa.complementos.regra.descricaoAjuda")}
            chave={`complementos.grupoDescricao:${grupo.id}`}
            gravacao={gravacaoDaDescricao.gravacao}
            textos={textos}
            onGravar={(texto) => {
              void gravacaoDaDescricao.gravar(
                () =>
                  acoes.mudarGrupo(grupo, { description: texto.trim() ? texto : null }, "description", {
                    key: "cardapio.casa.complementos.historico.grupoDescricao",
                    params: { name: grupo.name },
                  }),
                () => !acoes.isPending(grupo.id),
              );
            }}
          />
        </span>
        {fixa ? (
          papel === "SIZE" ? (
            <p className="cda-com-regra__fixa" data-inv="H6.trava-tamanho">
              {t("cardapio.casa.complementos.regra.tamanhoSempre")}
            </p>
          ) : (
            <p className="cda-com-regra__fixa" data-inv="H6.trava-metades">
              {t("cardapio.casa.complementos.regra.saboresSempre")}
            </p>
          )
        ) : (
          <CasaCampo id={`${id}-regra-campos`} rotulo={t("cardapio.casa.complementos.regra.obrigacao")} rotuloOculto gravacao={gravacaoDaRegra.gravacao} textos={textos}>
            <div className="cda-com-regra__campos" data-simetria="livre">
              <span className="cda-com-regra__linha" data-inv="4.obrigatorio H6.obrigatorio-minimo">
                <CasaSegmentado<"sim" | "nao">
                  rotulo={t("cardapio.casa.complementos.regra.obrigacao")}
                  valor={regra.obrigatorio ? "sim" : "nao"}
                  opcoes={[
                    { valor: "sim", rotulo: t("cardapio.casa.complementos.regra.obrigatorio") },
                    { valor: "nao", rotulo: t("cardapio.casa.complementos.regra.opcional") },
                  ]}
                  onEscolher={(valor) => {
                    const obrigatorio = valor === "sim";
                    if (obrigatorio !== regra.obrigatorio) mudarRegra(mudancaDaObrigacao(regra, obrigatorio));
                  }}
                />
                {regra.obrigatorio ? <span className="cda-com-regra__nota">{t("cardapio.casa.complementos.regra.obrigatorioMinimo")}</span> : null}
              </span>
              <span className="cda-com-regra__linha" data-inv="H6.maximo-minimo H5.faixas">
                <span className="cda-com-regra__texto">{t("cardapio.casa.complementos.regra.escolheDe")}</span>
                <CasaPasso
                  rotulo={t("cardapio.casa.complementos.regra.minimo")}
                  valor={regra.minimo}
                  min={limites.minimo.de}
                  max={limites.minimo.ate}
                  passo={1}
                  digitavel
                  compacto
                  chave={`complementos.minimo:${grupo.id}`}
                  mostrar={(valor) => String(valor)}
                  menos={t("cardapio.casa.comum.passo.diminuir")}
                  mais={t("cardapio.casa.comum.passo.aumentar")}
                  onMudar={(valor) => mudarRegra(mudancaDoPasso(regra, "minimo", valor))}
                />
                <span className="cda-com-regra__texto">{t("cardapio.casa.complementos.regra.escolheA")}</span>
                <CasaPasso
                  rotulo={t("cardapio.casa.complementos.regra.maximo")}
                  valor={regra.maximo}
                  min={limites.maximo.de}
                  max={limites.maximo.ate}
                  passo={1}
                  digitavel
                  compacto
                  chave={`complementos.maximo:${grupo.id}`}
                  mostrar={(valor) => String(valor)}
                  menos={t("cardapio.casa.comum.passo.diminuir")}
                  mais={t("cardapio.casa.comum.passo.aumentar")}
                  onMudar={(valor) => mudarRegra(mudancaDoPasso(regra, "maximo", valor))}
                />
              </span>
              <span className="cda-com-regra__linha" data-inv="4.somar H6.mais-cara-maximo">
                <span className="cda-com-regra__texto">{t("cardapio.casa.complementos.regra.preco")}</span>
                <CasaSegmentado<Cobranca>
                  rotulo={t("cardapio.casa.complementos.regra.preco")}
                  valor={regra.cobranca}
                  opcoes={[
                    { valor: "ADDITIVE", rotulo: t("cardapio.casa.complementos.regra.somaTodas") },
                    { valor: "MAX_OF_SELECTED", rotulo: t("cardapio.casa.complementos.regra.soAMaisCara") },
                  ]}
                  onEscolher={(cobranca) => {
                    if (cobranca === regra.cobranca) return;
                    if (recusaDaCobranca(regra, cobranca)) {
                      setRecusa(true);
                      return;
                    }
                    setRecusa(false);
                    mudarRegra({ pricingMode: cobranca });
                  }}
                />
              </span>
              {recusaDaCobrancaAVista ? (
                <p className="cda-com-regra__recusa" role="alert">
                  {t("cardapio.casa.complementos.regra.maisCaraPedeDois")}
                </p>
              ) : null}
            </div>
          </CasaCampo>
        )}
        <span className="cda-com-regra__linha" data-inv="H14">
          <span className="cda-com-regra__texto">{t("cardapio.casa.complementos.regra.posicao")}</span>
          <CasaPasso
            rotulo={t("cardapio.casa.complementos.regra.posicao")}
            valor={grupo.sortOrder}
            min={0}
            max={999}
            passo={1}
            digitavel
            compacto
            chave={`complementos.posicao:${grupo.id}`}
            mostrar={(valor) => String(valor)}
            menos={t("cardapio.casa.comum.passo.diminuir")}
            mais={t("cardapio.casa.comum.passo.aumentar")}
            onMudar={(valor) =>
              void gravacaoDaPosicao.gravar(
                () => acoes.mudarGrupo(grupo, { sortOrder: valor }, "order", { key: "cardapio.casa.complementos.historico.grupoPosicao", params: { name: grupo.name } }),
                () => !acoes.isPending(grupo.id),
              )
            }
          />
        </span>
        <p className="cda-com-regra__leitura">{leitura}</p>
      </div>
    </BlocoDaCasa>
  );
}
