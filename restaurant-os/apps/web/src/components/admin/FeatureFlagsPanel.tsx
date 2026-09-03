import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Lock, ToggleLeft, ToggleRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { EFFECTIVE_FEATURE_FLAG_KEYS } from "../../lib/effective-feature-flags.js";

/**
 * O PAINEL QUE FALTAVA — liga e desliga recurso da conta inteira.
 *
 * POR QUE ELE EXISTE. A rota `PATCH /feature-flags/:key` foi escrita em
 * 10/08/2026 e nenhuma tela a chamava. O resultado pratico: a chave do GPT
 * estava paga e configurada no servidor, e a IA aparecia como "Degradada" —
 * porque o flag por conta `AI_OPENAI_ENABLED` nascia fechado e nao havia botao
 * nenhum para abri-lo. Capacidade sem interruptor e capacidade que nao existe.
 *
 * O QUE MUDOU DEPOIS (mesmo dia). O padrao deixou de ser `false` cravado e
 * passou a seguir a configuracao do servidor — ver `defaultFeatureFlags` em
 * `feature-flags.constants.ts`, que e a autoridade sobre o que nasce ligado
 * numa conta nova (nao presuma "IA e Ajuda ligadas": leia a constante). Este
 * painel continua sendo o lugar de DESLIGAR, e essa decisao explicita vence o
 * padrao — por isso ele nao ficou obsoleto.
 *
 * CADA FLAG TEM TEXTO PROPRIO, e nao um rotulo generico com a chave crua. Quem
 * liga isto e o dono do restaurante, nao quem escreveu o codigo: ele precisa
 * saber o que muda na operacao e o que custa dinheiro — nao decorar constantes.
 *
 * A CONFIRMACAO SO APARECE PARA O QUE CUSTA. Pedir confirmacao para tudo ensina
 * a clicar em "sim" sem ler, e ai a confirmacao deixa de proteger justamente o
 * caso que importa.
 */

type Props = {
  token: string;
  canManage: boolean;
  onNotify: (message: string) => void;
};

/**
 * Quais flags CUSTAM alguma coisa ao serem ligados.
 *
 * So estes pedem confirmacao. O texto de cada um vive no catalogo de traducao
 * (`admin.flags.items.<CHAVE>.warn`); aqui fica apenas a decisao de QUAIS
 * interrompem o clique — que e comportamento, nao conteudo.
 */
const EXIGEM_CONFIRMACAO = new Set([
  'AI_OPENAI_ENABLED',
  'AI_CONVERSATIONS_V2_ENABLED',
]);

export function FeatureFlagsPanel({ token, canManage, onNotify }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [pendente, setPendente] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<string | null>(null);

  const flagsQuery = useQuery({
    queryKey: ["feature-flags", "effective"],
    queryFn: () => api.effectiveFeatureFlags(token),
    staleTime: 0,
  });

  const alternar = useMutation({
    mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) =>
      api.setFeatureFlag(token, key, {
        enabled,
        reason: enabled
          ? "enabled via admin feature panel"
          : "disabled via admin feature panel",
      }),
    onMutate: ({ key }) => setPendente(key),
    onSuccess: async (_resultado, { key, enabled }) => {
      // Invalida a chave inteira em vez de escrever o valor na mao: o servidor
      // e a autoridade sobre o estado efetivo, e um flag pode depender de outro.
      await queryClient.invalidateQueries({ queryKey: ["feature-flags"] });
      onNotify(
        t(enabled ? "admin.flags.turnedOn" : "admin.flags.turnedOff", {
          feature: t(`admin.flags.items.${key}.title`, key),
        }),
      );
    },
    onError: (erro: Error) =>
      onNotify(operatorErrorMessage(erro, t, t("admin.flags.saveFailed"))),
    onSettled: () => {
      setPendente(null);
      setConfirmando(null);
    },
  });

  if (!canManage) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("admin.flags.needsTenantManage")}</span>
      </div>
    );
  }

  if (flagsQuery.isLoading) {
    return (
      <div className="adm-loading">
        <Loader2 size={18} className="adm-spin" aria-hidden="true" />
      </div>
    );
  }

  /*
   * ERRO DE LEITURA NAO PODE VIRAR "TUDO DESLIGADO".
   *
   * O painel so tratava `isLoading`. Com a leitura falhando (rede caida, 5xx,
   * timeout), `flagsQuery.data?.flags ?? {}` desenhava a lista INTEIRA como
   * desligada: o dono abria a tela para conferir se a IA estava ligada e lia
   * um estado que ninguem leu do servidor. Pior que informar errado, ele
   * convidava a agir sobre a mentira — o clique manda `enabled: !ligado`, e
   * sobre um mapa vazio esse `!ligado` e sempre `true`, entao o recurso que
   * estava LIGADO seria "ligado" de novo (ou, na direcao oposta, o dono
   * clicaria achando que desliga algo que a tela nunca leu).
   *
   * NAO BASTA `isError`. A rota vai sem schema (`api.ts`) e o `fetchJson`
   * devolve o payload cru quando nao ha schema, entao um 200 com JSON valido
   * mas de forma errada (`{}`, `{"flags": null}` — gateway, API antiga,
   * resposta parcial) chega como `status === "success"` e reproduzia
   * exatamente a mesma mentira. O guard e "leitura bem-sucedida E bem-formada",
   * nao "e erro".
   *
   * Sem leitura confirmada nao ha interruptor: so o erro, o motivo e o botao
   * de tentar de novo.
   */
  const flagsMap = (flagsQuery.data as { flags?: unknown } | undefined)?.flags;
  const leituraConfirmada =
    flagsQuery.isSuccess && typeof flagsMap === "object" && flagsMap !== null;

  if (flagsQuery.isError || !leituraConfirmada) {
    const detail = operatorErrorMessage(
      flagsQuery.error,
      t,
      t("admin.flags.loadFailedHint"),
    );
    return (
      <div className="cc-empty-card adm-flags-error" role="alert">
        <AlertTriangle size={26} />
        <strong>{t("admin.flags.loadFailed")}</strong>
        <span>{detail}</span>
        <button
          type="button"
          className="adm-btn is-primary"
          onClick={() => void flagsQuery.refetch()}
          disabled={flagsQuery.isFetching}
        >
          {flagsQuery.isFetching ? (
            <Loader2 size={14} className="adm-spin" aria-hidden="true" />
          ) : null}
          {t("common.retry")}
        </button>
      </div>
    );
  }

  // Tipado como mapa aberto de proposito: a lista de chaves vem do pacote
  // compartilhado e pode crescer no servidor antes de a tipagem do cliente
  // acompanhar. Chave desconhecida cai em `undefined`, que o `=== true` abaixo
  // trata como desligada — o lado seguro de errar DENTRO de uma resposta que o
  // servidor de fato entregou (o ramo acima ja barrou o caso sem resposta e o
  // caso com resposta malformada).
  const flags = flagsMap as Record<string, boolean | undefined>;

  return (
    <section className="adm-flags">
      <header className="adm-flags-head">
        <h3>{t("admin.flags.title")}</h3>
        <p>{t("admin.flags.subtitle")}</p>
      </header>

      <ul className="adm-flag-list">
        {EFFECTIVE_FEATURE_FLAG_KEYS.map((key: string) => {
          const ligado = flags[key] === true;
          const temAviso = EXIGEM_CONFIRMACAO.has(key);
          const ocupado = pendente === key;
          const pedindoConfirmacao = confirmando === key;

          return (
            <li key={key} className="adm-flag" data-on={ligado}>
              <div className="adm-flag-text">
                <strong>{t(`admin.flags.items.${key}.title`, key)}</strong>
                <p>{t(`admin.flags.items.${key}.what`)}</p>
                {temAviso && (
                  <p className="adm-flag-warn">
                    <AlertTriangle size={13} aria-hidden="true" />
                    {t(`admin.flags.items.${key}.warn`)}
                  </p>
                )}
                <code>{key}</code>
              </div>

              <div className="adm-flag-action">
                {pedindoConfirmacao ? (
                  <>
                    <span className="adm-flag-ask">
                      {t("admin.flags.confirm")}
                    </span>
                    <button
                      type="button"
                      className="adm-btn is-primary"
                      onClick={() =>
                        alternar.mutate({ key, enabled: !ligado })
                      }
                      disabled={ocupado}
                    >
                      {ocupado ? (
                        <Loader2 size={14} className="adm-spin" aria-hidden="true" />
                      ) : null}
                      {t("admin.flags.confirmYes")}
                    </button>
                    <button
                      type="button"
                      className="adm-btn"
                      onClick={() => setConfirmando(null)}
                      disabled={ocupado}
                    >
                      {t("common.cancel")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="adm-flag-toggle"
                    aria-pressed={ligado}
                    disabled={ocupado}
                    onClick={() => {
                      // So o que custa dinheiro pede confirmacao. Ver o
                      // cabecalho: confirmacao em tudo vira clique automatico.
                      if (!ligado && temAviso) {
                        setConfirmando(key);
                        return;
                      }
                      alternar.mutate({ key, enabled: !ligado });
                    }}
                  >
                    {ocupado ? (
                      <Loader2 size={18} className="adm-spin" aria-hidden="true" />
                    ) : ligado ? (
                      <ToggleRight size={22} aria-hidden="true" />
                    ) : (
                      <ToggleLeft size={22} aria-hidden="true" />
                    )}
                    <span>
                      {ligado ? t("admin.flags.on") : t("admin.flags.off")}
                    </span>
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
