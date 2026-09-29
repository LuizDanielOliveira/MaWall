# Validações que exigem outro ambiente

Estes onze critérios conservam estado `blocked` em `criterios.json`.
Não representam onze funcionalidades ausentes: suas partes locais têm
evidência, mas os resultados abaixo não podem ser demonstrados por fixtures
e emulação de Chromium. Este roteiro não autoriza publicação, comandos
financeiros reais ou habilitação de integrações.

## Teclado e toque em aparelho

Critérios: `redesign-performance:V4-UX13`, `ux-fluidez:V4-UX06`,
`ux-fluidez:V4-UX07` e a parcela de toque de `ux-fluidez:V4-UX18`.

Em aparelho iOS/Android compatível, abrir código, pagamento e divisão com
teclado virtual, compor texto por IME, colar código formatado e usar o autofill
do sistema durante atualização da tarefa. Conferir valor, caret e campo
ativo; rolar até erro/ação com barras do navegador e áreas seguras reais.
Um movimento de rolagem ou gesto cancelado não pode concluir a entrega.

Registrar aparelho, sistema, navegador, artefato e os resultados observados.
Os testes locais já preservam nó, composição simulada, caret, propriedades
vivas e submit explícito; não substituem o teclado e o toque do sistema.

## Leitor de tela

Critérios: `redesign-performance:V4-UX15` e a parcela de anúncio/foco de
`ux-fluidez:V4-UX18`.

Percorrer tarefa, instrução, envio, falha/reconciliação, recibo e ajustes com
leitor de tela real. Conferir nomes, ordem e retorno de foco, um anúncio curto
por resultado e ausência de narração repetida de polling ou relógio.
Registrar leitor, sistema, navegador e artefato. Os testes de rótulos, regiões
vivas e foco em DOM são a prova local já disponível.

## Ida e volta de Maps/Waze

Critérios: `redesign-performance:V4-NAV07`, `redesign-performance:V4-NAV08`
e `ux-fluidez:V4-SYNC06`.

Testar aplicativo instalado e ausente, destino com coordenadas e destino
somente com endereço. Conferir escolha/fallback/cópia e retorno ao portal
após a tarefa mudar. O portal deve usar a revisão atual, conservar um canal
e não reenviar comandos nem GPS antigo. URLs externas não podem conter a
credencial do portal. Conferir a URL sem registrar credenciais nos artefatos.

A volta pelo histórico com BFCache já foi observada em Chromium, inclusive
15/15 rodadas finais. O foco local emulado dessas rodadas não constitui
roundtrip do aplicativo pelo sistema operacional.

## Motor de mapa e integrações

Critérios: `redesign-performance:V4-EVI03`, `ux-fluidez:V4-PER12` e
`ux-fluidez:V4-INT07`.

A GPU RTX 3070 Ti está disponível e foi confirmada por CDP; esse não é o
bloqueio. Falta comprovação com configuração pública Mapbox utilizável,
aparelho correspondente e sandbox autorizado do parceiro. Comparar modos
Completo/Leve no mesmo ambiente, com dados, comandos e busca equivalentes;
registrar hardware, artefato, amostras e limites do instrumento.

Conferir as integrações e a Sinapse pelos fluxos já existentes, mantendo o
plano aprovado e a habilitação atual. Fixtures de parceiro, PSP e callbacks
verificam contratos locais; não comprovam efeito no provedor real.

## Ratchet histórico da vitrine

Há ainda um resultado distinto desses onze critérios: o percurso público
`delivery-simple` chegou ao desfecho funcional nos dois viewports, mas
reprovou o limite histórico de passos por um toque. A confirmação de rua e
número já existe na main e não deve ser removida para aprovar a contagem.
A origem está em `evidencias/testes/menu-delivery-ratchet-origin.json` e o
contexto em `evidencias/menu-compilado.md`. O cenário com Mapbox real deve
ser medido antes de qualquer decisão explícita sobre sua baseline; nesta
execução, nem o limite nem o resultado bruto foram alterados.
