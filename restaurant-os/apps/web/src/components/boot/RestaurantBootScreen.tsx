import "./restaurant-boot-screen.css";

type RestaurantBootScreenProps = {
  routePath?: string;
  phase?: "session" | "route" | "redirect";
};

const routeMessages: Array<{
  match: (path: string) => boolean;
  eyebrow: string;
  title: string;
  detail: string;
}> = [
  {
    match: (path) => path.startsWith("/app/floor"),
    eyebrow: "Sala viva",
    title: "Abrindo o salão",
    detail: "Sincronizando planta, mesas e prioridades.",
  },
  {
    match: (path) => path.startsWith("/app/kitchen"),
    eyebrow: "Produção",
    title: "Preparando a cozinha",
    detail: "Organizando fila, tempos e estações.",
  },
  {
    match: (path) => path.startsWith("/app/bar"),
    eyebrow: "Produção",
    title: "Preparando o bar",
    detail: "Conectando pedidos e ritmo de serviço.",
  },
  {
    match: (path) => path.startsWith("/app/delivery"),
    eyebrow: "Rotas ao vivo",
    title: "Traçando a operação",
    detail: "Atualizando entregas, equipe e território.",
  },
  {
    match: (path) => path.startsWith("/waiter"),
    eyebrow: "Atendimento",
    title: "Abrindo o salão",
    detail: "Levando mesas e pedidos para a sua jornada.",
  },
  {
    match: (path) => path.startsWith("/platform"),
    eyebrow: "Plataforma",
    title: "Preparando o controle",
    detail: "Carregando contas, segurança e governança.",
  },
];

function messageFor(
  routePath: string,
  phase: RestaurantBootScreenProps["phase"],
) {
  if (phase === "session") {
    return {
      eyebrow: "Acesso protegido",
      title: "Reconectando a operação",
      detail: "Validando identidade, filial e permissões.",
    };
  }

  if (phase === "redirect") {
    return {
      eyebrow: "Jornada certa",
      title: "Levando você ao salão",
      detail: "Ajustando a experiência ao seu perfil.",
    };
  }

  return (
    routeMessages.find(({ match }) => match(routePath)) ?? {
      eyebrow: "Inteligência operacional",
      title: "Colocando o turno em movimento",
      detail: "Conectando salão, produção e gestão.",
    }
  );
}

export function RestaurantBootScreen({
  routePath = "/",
  phase = "route",
}: RestaurantBootScreenProps) {
  const message = messageFor(routePath, phase);

  return (
    <main
      className="ros-boot-screen"
      data-boot-phase={phase}
      aria-busy="true"
      aria-label="Restaurant OS está carregando"
    >
      <div className="ros-boot-grid" aria-hidden="true" />

      <header className="ros-boot-brand" aria-label="Restaurant OS">
        <svg
          className="ros-boot-mini-mark"
          viewBox="0 0 48 48"
          aria-hidden="true"
        >
          <path d="M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z" />
          <path d="M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z" />
          <path d="M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z" />
          <path d="M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z" />
          <circle cx="24" cy="24" r="5.5" />
        </svg>
        <span>
          <strong>Restaurant OS</strong>
          <small>Operating intelligence</small>
        </span>
      </header>

      <section className="ros-boot-stage" role="status" aria-live="polite">
        <div className="ros-boot-symbol" aria-hidden="true">
          <span className="ros-boot-orbit ros-boot-orbit-one" />
          <span className="ros-boot-orbit ros-boot-orbit-two" />
          <svg viewBox="0 0 120 120">
            <g className="ros-boot-station ros-boot-station-one">
              <path d="M18 50V35c0-9.4 7.6-17 17-17h16v19H40v13H18Z" />
            </g>
            <g className="ros-boot-station ros-boot-station-two">
              <path d="M69 18h16c9.4 0 17 7.6 17 17v16H83V40H69V18Z" />
            </g>
            <g className="ros-boot-station ros-boot-station-three">
              <path d="M102 70v15c0 9.4-7.6 17-17 17H69V83h11V70h22Z" />
            </g>
            <g className="ros-boot-station ros-boot-station-four">
              <path d="M51 102H35c-9.4 0-17-7.6-17-17V69h19v11h14v22Z" />
            </g>
            <circle className="ros-boot-core-ring" cx="60" cy="60" r="19" />
            <circle className="ros-boot-core" cx="60" cy="60" r="9" />
          </svg>
        </div>

        <p className="ros-boot-eyebrow">{message.eyebrow}</p>
        <h1>{message.title}</h1>
        <p className="ros-boot-detail">{message.detail}</p>

        <div className="ros-boot-progress" aria-hidden="true">
          <span />
        </div>
      </section>

      <footer className="ros-boot-footer" aria-hidden="true">
        <span>BR / 01</span>
        <span>Feito para quem faz o serviço acontecer</span>
        <span>TLS</span>
      </footer>
    </main>
  );
}
