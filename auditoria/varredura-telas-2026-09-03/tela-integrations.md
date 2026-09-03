# Tela: Integrações (`apps/web/src/components/integrations/IntegrationCenter.tsx`, 9 abas)

Abas (`dashboard-route.js:47-57`): overview, orders, store, catalog, reviews, finance, activity, health, settings.
`finance` → `ChannelFinancePanel.tsx` (entrou no catálogo de ajuda em #176).

## Parede
- INT-01 (`INT_01_NOT_CERTIFIED` → `BLK-IFOOD-001`). A tela SÓ existe porque o dono destravou (comentário :886);
  quando existe, mostra o bloco `integration-uncertified` (:894-909) com título, decisão, três motivos
  (não homologado, sem credencial, custo) e o link do doc — tudo por i18n. **Confirmado**: a ausência da
  tela de iFood em produção é a parede, não defeito. Registro: BLK-IFOOD-001 (dono + iFood).

## Achados (meus, código)
1. **Erro cru do servidor em três lugares** — `showError` (:780-787) imprime `value.message` de qualquer
   `ApiError`; perfil do merchant (:3689) e mapa de issues (:5577) idem. Mesmo padrão dos outros 6 sites
   (billing/cash/inventory/menu/orders/BrainCenter). Vai no PR "catálogo de erro por código".
2. Nada de cru fora disso: permissões batem com o guard (`settings.view` abre, `settings.manage` escreve),
   `capabilities` do manifesto decidem quais abas aparecem (:303-304).

## Não é meu
- Credencial iFood, homologação, custo do canal → BLK-IFOOD-001.
