import "./privacy-locale";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { Button, Input, Modal, Skeleton, useToast } from "../../ui/components";
import { formatDateTime } from "../../ui/formatters";
import {
  downloadPersonalDataFile,
  personalDataRefusalMessage,
} from "./personal-data";
import "./personal-data.css";

/**
 * "MEUS DADOS" — a porta do titular sobre si mesmo (LGPD art. 18, II, III e V).
 *
 * POR QUE ELA MORA NO MENU DA CONTA, e nao em Configuracoes. A rota do servidor
 * exige `system.access`, o piso que TODO cargo tem — exigir mais seria
 * condicionar um direito a um privilegio. Configuracoes fica atras de
 * `settings.view`/`user.view`/`role.view`: um garcom nao entra la. Se a tela do
 * direito morasse dentro daquela secao, a permissao mais generosa do servidor
 * ficaria trancada pela permissao mais restrita da tela — e o direito existiria
 * so no papel para a maior parte de quem trabalha.
 *
 * O QUE SE CORRIGE AQUI E SO O NOME, e a ausencia do e-mail e a regra e nao um
 * esquecimento: o e-mail e o identificador de login, e auto-servico sobre ele
 * seria uma primitiva de tomada de conta. O DTO do servidor tambem nao o tem —
 * as duas pontas recusam pela mesma razao, escrita nas duas.
 *
 * CARREGADA SOB DEMANDA. O menu da conta vive no chunk que TODA rota baixa;
 * este componente entra atras de um `import()` para que quem nunca abre a
 * pagina nao pague por ela em cada boot.
 */
export default function MyPersonalDataModal({
  token,
  onClose,
}: {
  token: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);

  const report = useQuery({
    queryKey: ["me", "personal-data"],
    queryFn: () => api.myPersonalData(token),
    staleTime: 30_000,
  });

  const currentName = report.data?.titular.nome ?? "";
  const draft = nameTouched ? name : currentName;
  const trimmed = draft.trim();
  const nameValid = trimmed.length >= 2 && trimmed.length <= 100;
  const nameChanged = trimmed !== currentName.trim();

  const correct = useMutation({
    mutationFn: () => api.correctMyPersonalData(token, { name: trimmed }),
    /*
     * A CONFIRMACAO E O CORPO DA RESPOSTA, nunca o fato de ter chamado.
     *
     * O servidor devolve o nome que ficou gravado e o instante da correcao. Se
     * o que voltou nao for o que foi pedido, isto NAO e sucesso: avisar
     * "pronto" sobre uma resposta que diz outra coisa e o defeito que esta
     * campanha ja encontrou tres vezes.
     */
    onSuccess: (resposta) => {
      if (resposta.nome !== trimmed || !resposta.corrigidoEm) {
        toast.warning(t("privacy.me.nameUnconfirmed"));
        void report.refetch();
        return;
      }
      /*
       * O RECADO DIZ ATE ONDE A CORRECAO CHEGOU AGORA.
       *
       * O nome no canto da tela vem da sessao carregada no login, e este
       * caminho nao a reescreve. Dizer so "pronto" faria o titular corrigir o
       * proprio nome e continuar vendo o antigo no cabecalho, achando que
       * falhou. O sistema JA gravou; o que falta e a sessao reler.
       */
      toast.success(t("privacy.me.nameSaved", { name: resposta.nome }));
      setNameTouched(false);
      void report.refetch();
    },
    onError: (error) => toast.danger(personalDataRefusalMessage(error, t)),
  });

  const exportar = useMutation({
    mutationFn: () => api.myPersonalData(token),
    onSuccess: (documento) => {
      downloadPersonalDataFile(
        documento,
        `meus-dados-pessoais-${documento.titular.id}.json`,
      );
      toast.success(t("privacy.me.exported"));
    },
    onError: (error) => toast.danger(personalDataRefusalMessage(error, t)),
  });

  return (
    <Modal
      title={t("privacy.me.title")}
      subtitle={t("privacy.me.subtitle")}
      icon={<ShieldCheck size={18} aria-hidden="true" />}
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("privacy.common.close")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => exportar.mutate()}
            disabled={exportar.isPending || !report.data}
          >
            <Download size={14} aria-hidden="true" />
            {exportar.isPending
              ? t("privacy.common.exporting")
              : t("privacy.common.export")}
          </Button>
        </>
      }
    >
      {report.isLoading ? (
        <div className="pv-grid" aria-busy="true">
          <Skeleton height={54} />
          <Skeleton height={54} />
          <Skeleton height={54} />
          <Skeleton height={54} />
        </div>
      ) : report.isError || !report.data ? (
        <div className="pv-error" role="alert">
          <strong>{t("privacy.me.loadError")}</strong>
          <Button variant="ghost" size="sm" onClick={() => report.refetch()}>
            {t("privacy.common.retry")}
          </Button>
        </div>
      ) : (
        <div className="pv-body">
          <section className="pv-block" aria-labelledby="pv-identity">
            <h3 id="pv-identity">{t("privacy.me.identityTitle")}</h3>
            <dl className="pv-grid">
              <Fact label={t("privacy.me.name")} value={report.data.titular.nome} />
              <Fact label={t("privacy.me.email")} value={report.data.titular.email} />
              <Fact
                label={t("privacy.me.roles")}
                value={
                  report.data.cargos.map((cargo) => cargo.nome).join(", ") ||
                  t("privacy.common.none")
                }
              />
              <Fact
                label={t("privacy.me.since")}
                value={formatDateTime(report.data.titular.cadastradoEm)}
              />
              <Fact
                label={t("privacy.me.lastLogin")}
                value={
                  report.data.titular.ultimoLoginEm
                    ? formatDateTime(report.data.titular.ultimoLoginEm)
                    : t("privacy.common.never")
                }
              />
              <Fact
                label={t("privacy.me.permissions")}
                value={String(report.data.permissoes.length)}
              />
            </dl>
          </section>

          <section className="pv-block" aria-labelledby="pv-access">
            <h3 id="pv-access">{t("privacy.me.accessTitle")}</h3>
            <dl className="pv-grid">
              <Fact
                label={t("privacy.me.activeSessions")}
                value={String(report.data.acesso.sessoesAtivas)}
              />
              <Fact
                label={t("privacy.me.mfa")}
                value={
                  report.data.acesso.segundoFatorAtivo
                    ? t("privacy.common.yes")
                    : t("privacy.common.no")
                }
              />
              <Fact
                label={t("privacy.me.devices")}
                value={String(report.data.acesso.aparelhos.length)}
              />
            </dl>
          </section>

          <section className="pv-block" aria-labelledby="pv-work">
            <h3 id="pv-work">{t("privacy.me.workTitle")}</h3>
            <dl className="pv-grid">
              <Fact
                label={t("privacy.me.ordersCreated")}
                value={String(report.data.trabalhoRegistrado.pedidosCriados)}
              />
              <Fact
                label={t("privacy.me.registersOpened")}
                value={String(report.data.trabalhoRegistrado.caixasAbertos)}
              />
              <Fact
                label={t("privacy.me.auditRows")}
                value={String(report.data.trilhaDeAuditoria.linhasComEstaAutoria)}
              />
            </dl>
            {/* O aviso vem do SERVIDOR e nao e reescrito aqui: ele explica por
                que o conteudo dos registros nao sai (carrega dado pessoal de
                clientes e de colegas), e essa fronteira e decisao do servidor. */}
            <p className="pv-note">{report.data.trabalhoRegistrado.aviso}</p>
          </section>

          <section className="pv-block" aria-labelledby="pv-correct">
            <h3 id="pv-correct">{t("privacy.me.correctTitle")}</h3>
            <p className="pv-note">{t("privacy.me.correctBody")}</p>
            <form
              className="pv-inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!nameValid || !nameChanged || correct.isPending) return;
                correct.mutate();
              }}
            >
              <Input
                label={t("privacy.me.nameLabel")}
                hint={t("privacy.me.nameHint")}
                value={draft}
                autoComplete="off"
                onChange={(event) => {
                  setNameTouched(true);
                  setName(event.target.value);
                }}
              />
              <Button
                type="submit"
                variant="primary"
                disabled={!nameValid || !nameChanged || correct.isPending}
              >
                {correct.isPending
                  ? t("privacy.common.saving")
                  : t("privacy.me.saveName")}
              </Button>
            </form>
          </section>
        </div>
      )}
    </Modal>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="pv-fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
