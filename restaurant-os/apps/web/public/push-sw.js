/**
 * O pedaco do service worker que mostra o alerta com o sistema FECHADO.
 *
 * POR QUE UM ARQUIVO SEPARADO. O service worker do app e gerado pelo Workbox
 * (`generateSW`), e arquivo gerado nao aceita codigo escrito a mao. O Workbox
 * puxa este aqui por `importScripts`, entao ele roda dentro do MESMO worker e
 * compartilha o registro — que e o que o Push exige: uma inscricao pertence a um
 * registro de service worker, nao a uma aba.
 *
 * O QUE ELE FAZ, e so isso: recebe o aviso e mostra. Nenhuma decisao mora aqui.
 * Se o alerta merece interromper alguem, a que horas e quem recebe, tudo isso ja
 * foi decidido no servidor antes de o pacote sair — porque decisao no cliente e
 * decisao que cada aparelho toma diferente.
 */

self.addEventListener('push', (event) => {
  // Sem dados nao ha o que mostrar. Sair calado e melhor do que uma notificacao
  // vazia: o navegador exige que TODO push mostre algo, mas um aviso em branco
  // ensina a pessoa a ignorar os proximos.
  if (!event.data) return;

  let aviso;
  try {
    aviso = event.data.json();
  } catch {
    return;
  }
  if (!aviso || typeof aviso.title !== 'string') return;

  event.waitUntil(
    self.registration.showNotification(aviso.title, {
      body: typeof aviso.body === 'string' ? aviso.body : '',
      // Icone da propria PWA: a pessoa reconhece de quem e o aviso na bandeja
      // antes de ler o texto. O badge e so a silhueta: o Android usa apenas o
      // canal alfa dele, e um quadrado cheio viraria um quadrado branco.
      icon: '/favicon.svg',
      badge: '/icons/notification-badge.svg',
      // A TAG E O ID DO ALERTA, e isso e o que impede a bandeja de virar uma
      // pilha: dois avisos do MESMO alerta se substituem em vez de empilhar.
      tag: typeof aviso.alertId === 'string' ? aviso.alertId : undefined,
      // `renotify` porque substituir em silencio seria pior que nao avisar: se o
      // alerta escalou, a pessoa precisa perceber de novo.
      renotify: true,
      // Alerta operacional exige toque: sem isto o Android some com ele em
      // segundos e a pessoa nunca soube que existiu.
      requireInteraction: aviso.severity === 'CRITICAL',
      data: {
        alertId: typeof aviso.alertId === 'string' ? aviso.alertId : null,
      },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const alertId = event.notification.data?.alertId;
  const destino = alertId
    ? `/app/alerts?alert=${encodeURIComponent(alertId)}`
    : '/app/alerts';

  event.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      // Reaproveita uma janela ABERTA em vez de abrir outra. Quem toca no aviso
      // as 3h da manha nao quer descobrir depois que deixou seis abas do sistema
      // abertas — e a sessao ja esta viva na que existe.
      for (const janela of janelas) {
        if ('focus' in janela) {
          await janela.focus();
          if ('navigate' in janela) {
            await janela.navigate(destino).catch(() => undefined);
          }
          return;
        }
      }
      await self.clients.openWindow(destino);
    })(),
  );
});
