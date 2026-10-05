# Publicação da altura da barra somente nas páginas consumidoras

2026-10-05. Candidato separado, posterior ao Leaflet86eb. O trace normal
instrumentado a60 (`overview-scroll-causal-v1-1mnB2h`) atribuiu dois recálculos
de742elementos à escrita de --ros-shell-topbar-h no AppShell durante scroll
do Início. O dado só é consumido por Entregas e Sinapse.

A mesma medida ceil(getBoundingClientRect().height) passa às raízes .rd-page
e .cmd-workspace. Um hook de layout mede na montagem/reconexão, acompanha a
barra pelo ResizeObserver e deduplica valores idênticos. Cleanup desconecta
e invalida callbacks antigos; Activity conserva o último valor local e
atualiza antes do próximo leitor de layout do próprio componente ao revelar.
O AppShell deixa de publicar a variável herdada para páginas não consumidoras.

As fórmulas CSS, fallback, banner, transição180ms da barra, tema520ms,
pagamento, autorização e dados não mudam. Consumidores de Entregas estão
fisicamente abaixo de .rd-page. Modais já hospedados em body continuam com
seus mesmos fallbacks, sem depender da antiga variável do AppShell.

Revisão estática independente: theme_scope, sem bloqueador no patch
c729a03d87af194f15ad688a579f03fcfc05e8bdf097ff11c8b2e837d5bddac5.
Prova externa de ciclo React/Activity/StrictMode: 7/7PASS, zero skips,
`shell-topbar-scope-staged-tests-run1.log`. Geometria nessa suíte é seam
controlada; não certifica layout nativo, pixels nem latência.

Após aplicar o mesmo patch, a suíte portátil + contratos Sinapse + contratos
de desempenho do mapa passaram37/37, zero skips, em
`shell-topbar-scope-integrated-tests-run1.log`.

Antes de afirmar ganho: suíte integrada, TS/build, A/B normal de scroll,
24casos nativos oficiais de Entregas/Sinapse e complemento de resize,
Activity/remount, banner e ownership do observer. O gate53 final e revisão
de release continuam obrigatórios. Nada deste candidato foi publicado.
