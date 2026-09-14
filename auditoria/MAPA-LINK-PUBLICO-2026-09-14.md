# Mapa do endereço no link público

## Causa confirmada

O storefront já tinha o mesmo token público Mapbox usado pelo painel e pela API. Não faltava configurar `VITE_MAPBOX_PUBLIC_TOKEN`. A imagem estática do endereço usava `referrerPolicy="no-referrer"`, impedindo que o provedor recebesse o domínio necessário para validar a restrição de URLs do token.

Em 14/09/2026, três consultas à Static Images API, com o token público existente e uma coordenada neutra, deram os seguintes resultados:

| Identificação enviada | Resultado |
| --- | --- |
| Sem Referer, como a imagem anterior | 403; resposta não era imagem |
| Origem do storefront | 200; imagem válida |
| Origem do painel | 200; imagem válida |

As consultas não transmitiram endereço de cliente, não mudaram tokens ou permissões e não gravaram credenciais ou imagens. A igualdade entre as configurações foi comparada por fingerprint, sem exibir valores.

A documentação oficial do [Mapbox sobre segurança](https://docs.mapbox.com/mapbox-gl-js/guides/security-and-testing/) explica a incompatibilidade entre tokens restritos por URL e políticas que omitem Referer. A [Static Images API](https://docs.mapbox.com/api/maps/static-images/) também documenta 403 para esse caso.

## Correção e preservação de privacidade

A imagem do mapa usa `strict-origin`: o Mapbox recebe somente a origem HTTPS do storefront, sem o caminho da página, parâmetros da URL ou identificadores de pedidos. A mudança fica no elemento da imagem, sem relaxar a CSP ou as políticas das páginas de acompanhamento.

O token continua vindo de `VITE_MAPBOX_PUBLIC_TOKEN`. O token secreto `MAPBOX_TOKEN` permanece no backend e não participa do código distribuído ao navegador.

A recuperação permite uma nova tentativa manual após erro de rede e reinicia seu estado quando a localização muda. Pino e ajuste ficam disponíveis somente quando a imagem correspondente à localização atual está carregada. A tentativa manual não envia pedido nem solicita outra cotação. Eventos de imagens antigas são ignorados, e o foco permanece em um grupo estável quando um controle desaparece após falha.

## Correspondência entre mapa e ponto escolhido

A revisão encontrou um segundo defeito: a conversão do arrasto usava um mundo Mercator baseado em tiles de 256 px, enquanto a [convenção documentada pela Mapbox para Static Images](https://github.com/mapbox/geo-viewport#tile-sizes) usa 512 px. Isso fazia o ponto enviado se deslocar duas vezes mais que o ponto visual.

A conversão usa `512 * 2 ** zoom`. A relação entre a largura renderizada e os 640 px lógicos da imagem já compensa a ampliação de 130% durante o ajuste. O sufixo `@2x` aumenta a resolução da imagem, sem duplicar sua extensão geográfica, conforme o [guia da API](https://docs.mapbox.com/api/guides/#high-dpi-images).

Os testes comparam o ponto efetivamente enviado após um deslocamento de 32 px com coordenadas de referência fixas, nas larguras renderizadas de 640 e 435,5 px. Ambos reproduziram o deslocamento dobrado com a fórmula anterior e passaram com a correção.

O arquivo `restaurant-os/apps/menu/src/address-map.behavior.test.ts` contém oito testes do componente real: política de Referer, estados de carregamento/erro, recuperação manual, troca de centro, descarte de eventos antigos, foco, ausência de token/capacidade/coordenada e os dois casos numéricos. Esses testes usam imagens simuladas e não representam uma renderização real do Mapbox no navegador.

## Limite deste registro

Este documento registra a causa e a implementação da correção. A suíte completa do menu passou localmente com Node 22.23.1: 591 testes, incluindo os oito casos de comportamento do mapa, sem falhas ou skips. Typecheck e build de produção do menu também passaram. Commit final, PR e confirmação do mapa publicado devem ser consultados nas evidências da entrega. A presença deste arquivo não representa conclusão de CI ou de deploy.
