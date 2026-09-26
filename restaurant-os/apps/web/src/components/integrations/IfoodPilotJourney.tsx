import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { api, type IntegrationConnection } from "../../lib/api";
import { ifoodPilotJourney } from "../../lib/ifood-pilot-journey";
import { isPlatformConsoleAllowed } from "../../lib/section-access";
import { formatDateTime } from "../../ui/formatters";

const PREFIX = "integrations.center.onboarding";

/**
 * PASSO A PASSO DO PILOTO, NO CARTAO DA CONEXAO (25/09/2026).
 *
 * Seis passos, cada um com quem faz e o estado lido do sistema
 * (`ifoodPilotJourney`, que ja devolve a chave do texto de cada passo). A
 * barra de cima conta os passos feitos. Nada aqui afirma "recebendo pedidos"
 * sem uma leitura recente do iFood.
 *
 * Autoridade e vinculos so sao lidos com `canReadPilot` (o mesmo gate da tela
 * de preparo), pelas MESMAS chaves de cache dela: quem abre o preparo nao
 * paga uma segunda leitura. Sem esse acesso, os dois passos dizem onde isso
 * se faz, sem inventar estado.
 *
 * Quem abre o console da plataforma (super-admin, pelo MESMO portao do menu
 * do usuario, `isPlatformConsoleAllowed`) ve no passo "Liberacao do MaWall" o
 * atalho para a aba de grants desta conta, que so existe com o piloto ligado.
 * O caminho e o de `platformTenantTabPath` (platform-tenant-route.js), escrito
 * aqui porque importar aquele modulo traria o parser e a lista de abas para a
 * rota de Integracoes, que esta no teto de bytes; o teste de componente confere
 * os dois.
 */
export function IfoodPilotJourney({
  token,
  connection,
  check,
  canReadPilot,
  ordersPilot,
}: {
  token: string;
  connection: IntegrationConnection;
  check?: { ok: boolean; revision: number; code?: string | null } | null;
  canReadPilot: boolean;
  ordersPilot: boolean;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const consoleHref =
    ordersPilot && user && isPlatformConsoleAllowed(user)
      ? `/platform/tenants/${encodeURIComponent(user.tenantId)}/ifood-orders`
      : null;
  const live =
    connection.status === "ACTIVE" || connection.status === "DEGRADED";
  const authority = useQuery({
    queryKey: ["integrations", connection.publicId, "authority"],
    queryFn: () => api.fetchIntegrationAuthority(token, connection.publicId),
    staleTime: 60_000,
    enabled: canReadPilot,
  });
  const links = useQuery({
    queryKey: ["integrations", connection.publicId, "product-links", ""],
    queryFn: () => api.integrationProductLinks(token, connection.publicId, ""),
    staleTime: 15_000,
    refetchInterval: live ? 30_000 : false,
    enabled: canReadPilot,
  });
  const journey = ifoodPilotJourney({
    connection,
    check,
    authority: canReadPilot ? authority.data : undefined,
    links: canReadPilot ? links.data : undefined,
    ordersPilot,
  });
  const count = t(`${PREFIX}.journey.count`, {
    done: journey.done,
    total: journey.total,
  });

  return (
    <section className="ifood-journey" aria-label={t(`${PREFIX}.progressAria`)}>
      <header className="ifood-journey-head">
        <span className="ifood-eyebrow">{t(`${PREFIX}.journey.title`)}</span>
        <strong>{count}</strong>
      </header>
      <div
        className="ifood-journey-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={journey.total}
        aria-valuenow={journey.done}
        aria-valuetext={count}
      >
        {journey.steps.map((step) => (
          <span key={step.key} className={`is-${step.state}`} />
        ))}
      </div>
      <ol className="ifood-journey-steps">
        {journey.steps.map((step, index) => (
          <li key={step.key} className={`is-${step.state}`}>
            <span className="ifood-journey-mark">
              {step.state === "done" ? (
                <Check size={15} aria-hidden="true" />
              ) : step.state === "blocked" ? (
                <AlertTriangle size={15} aria-hidden="true" />
              ) : step.state === "waiting" ? (
                <Clock3 size={15} aria-hidden="true" />
              ) : (
                index + 1
              )}
            </span>
            <div>
              <strong>{t(`${PREFIX}.${step.title}`)}</strong>
              <small>
                {t(`${PREFIX}.${step.hint}`, {
                  ...step.values,
                  // Os passos com horario so existem quando ha horario.
                  time: step.values.at ? formatDateTime(step.values.at) : "",
                })}
              </small>
              {/* Para o super-admin, a linha "com o MaWall" da liberacao
                  vira a propria acao: o atalho para o grant no console. */}
              {step.state !== "done" &&
                (step.key === "release" && consoleHref ? (
                  <a className="ifood-journey-owner" href={consoleHref}>
                    {t(`${PREFIX}.journey.release.console`)}
                  </a>
                ) : (
                  <em className="ifood-journey-owner">
                    {t(`${PREFIX}.journey.owner.${step.owner}`)}
                  </em>
                ))}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
