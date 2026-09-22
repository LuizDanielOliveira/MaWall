# Portal do entregador: fluxo da aba Agora

Base de código: `d003aede3342b9c7dfcaf435aa4d9bd96933ad18`.
Branch de implementação: `codex/courier-agora-20260922`.
Escopo: apresentação e navegação local do portal; nenhuma mudança de API,
pagamento, autorização, consentimento de GPS ou regra de chegada.

## Problema e resultado

O painel de retorno dividia a tela em uma coluna de altura `100dvh`, com a lista
em uma janela rolável e o relógio ocupando grande parte da área útil. Em telas
estreitas, isso escondia o contexto das entregas e separava endereço, navegação e
confirmação de retorno.

- O retorno agora ocupa um cartão no fluxo normal, antes das entregas
  finalizadas. Endereço da loja, Google Maps/Waze, previsão e “Voltei” ficam juntos.
  O horário usa a escala de texto do portal, sem o relógio gigante fixo.
- A parada ativa vem primeiro. As próximas paradas preservam nome e endereço
  visíveis, com os demais detalhes expansíveis. As finalizadas formam um grupo
  compacto; endereço, contato e viagem continuam acessíveis até a baixa permitida
  pelo servidor. A restrição de dados após a baixa permanece.
- Telefone, mapas e cópia de endereço têm uma grade consistente. Nome longo não
  disputa largura com o botão de telefone. As ações operacionais precedem as
  instruções opcionais.
- Depois do aceite do servidor em “Entreguei”, o foco e a rolagem seguem para a
  próxima parada ou para o retorno. Uma falha mantém a entrega atual. Se a entrega
  passa a relatada enquanto sua viagem está aberta, voltar à rota abre os detalhes
  necessários antes de restaurar o foco no link da viagem.
- Cores, fontes, contraste de estado e identidade continuam usando os tokens da
  loja. O bundle do entregador continua separado da loja pública.

## Validação

- TypeScript (`tsc -b`) e ambos os builds Vite — loja e portal — concluídos.
  Foram usados Node 22.23.2 e os executáveis fixados no workspace. A chamada por
  pnpm recusou o diretório de tarefas em uma junction; os mesmos comandos de build
  foram executados diretamente. Os links compartilhados foram restaurados ao
  destino original e nenhuma dependência ou lockfile foi alterado.
- Testes do menu e do portal: **841 aprovados**, incluindo **206 do portal**.
  Cobrem sucesso/erro da entrega, retorno só após resposta do servidor, código,
  foco, abertura de detalhes e preservação em atualização.
- Gate Chromium existente: `courier-portal` e `courier-portal-dark`, viewport
  mobile 390 × 844, mais o cenário adicional `mobile-390-dark` do PUB-03. O percurso
  inclui Cheguei, Entreguei, código incorreto/correto, retorno, Hoje e Posição.
  O seletor da terceira parada foi corrigido para sua identidade `del-1045`, pois
  sua posição visual muda ao avançar a rota. Nenhuma baseline foi alterada.
- Revisão visual CUA com respostas de API fictícias: retorno em 336 × 730 escuro;
  nomes e endereço longos em 320 × 740 claro; atraso de 12 minutos em 430 × 800
  escuro. Cartão, navegação e histórico permaneceram alcançáveis, sem sobreposição
  ou rolagem horizontal. No cenário de 430 px, o documento mediu 415 px úteis.
- Fluxo manual no navegador: Cheguei → Entreguei → próxima parada; código
  `123456` da fixture → Conferir → Entreguei → retorno; Voltei → aguardando
  confirmação. O estado sempre veio da resposta da API local.

## Limites e evidência de diagnóstico

Os testes usam Chromium e tamanhos de celular; **não equivalem a aparelhos
físicos**, teclado nativo, GPS real ou operação de entrega em produção. Nenhuma
entrega real, cobrança ou transferência foi executada.

A primeira invocação do gate executou também a matriz completa PUB-03, apesar do
filtro de jornadas. Ela registrou um seletor antigo do portal e, separadamente,
quatro falhas de alcance de `textarea` no checkout claro (320, 360, 390 e desktop).
O seletor do portal foi corrigido. As quatro falhas do checkout não foram
silenciadas ou usadas para mudar baseline: estão fora deste diff e precisam de
diagnóstico próprio. O resultado filtrado não é aprovação da matriz completa.

Logs locais ignorados, no mesmo checkout:

- `.tmp/menu-test-agora-final.log`
- `.tmp/courier-focused-final.log`
- `.tmp/courier-build-final.log`
- `.tmp/courier-browser-quality.json` (primeira rodada, com falhas)
- `.tmp/courier-browser-quality-final.json` (rodada filtrada)

Prévia exclusivamente fictícia: `http://localhost:5196/fixtures/return`.
Outros estados disponíveis: `route`, `late`, `reported`, `confirmed`, `empty`,
`code` e `long`, no mesmo prefixo `/fixtures/`. `?theme=light` seleciona o tema
claro. Esses atalhos só reiniciam a fixture em memória do servidor local.
