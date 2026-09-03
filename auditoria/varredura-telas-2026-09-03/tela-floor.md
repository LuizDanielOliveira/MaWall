# /app/floor — Mapa do salão (e `/app/floor/table/:tableId`)

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos

- `apps/web/src/features/floor/FloorSection.tsx` (:55-66, :83-102, :151, :177-211, :231-270)
- `apps/web/src/components/floor-map/SalonView.tsx` (:175, :762-826, :857-866, :1153-1197, :1400-1411, :1808-1830, :1910, :2105-2151, :3195-3232)
- `apps/web/src/components/floor-map/FloorMapCanvas.tsx` (:198, :969, :1414-1444, :1681, :1845)
- `apps/web/src/pages/OperationalDashboard.tsx` (:1094-1120, :1308, :1332)

## Veredito

Sólida na pergunta que importa num mapa de salão: **não dá para "liberar" uma
mesa ocupada por engano.** `AVAILABLE` só é alcançável por `finish-cleaning`
ou `unblock` (`SalonView.tsx:1820-1822`) — de LIMPEZA ou BLOQUEADA, nunca de
OCUPADA — e o botão principal relê a permissão antes de disparar ("o botão
desenhado apagado é a cortesia, esta releitura é a guarda", `:1808-1818`). O
editor do mapa tem desfazer e modais próprios (`FloorMapCanvas.tsx:198, :1681,
:1845` — "window.confirm é proibido pela spec"). Estados derivados por
`deriveRemoteDataState` com `online` (`:1153-1158, :1400-1411`).

Não achei defeito de comportamento. O arquivo `SalonView.tsx` tem **4.703
linhas**, o que não é defeito para quem usa, mas é onde o próximo defeito vai
se esconder.

## Achados

### Um arquivo de 4.703 linhas segura o salão inteiro
- tipo: melhoria · gravidade: melhoria
- onde: `apps/web/src/components/floor-map/SalonView.tsx`
- o que acontece: inspector da mesa, lista de espera, reservas, ações da IA,
  feedback, menus e o mapa em si moram no mesmo componente. Nada quebra hoje;
  mas cada mutação nova entra no mesmo escopo, e a chance de uma delas pular a
  releitura de permissão que as atuais fazem cresce com o tamanho.
- sugestão: extrair inspector, lista de espera/reservas e ações de IA em
  componentes próprios, preservando `runPrimaryAction` como guarda única.

### Tratado como padrão de cinco telas (ver `tela-menu.md`)
- não se aplica diretamente: o salão usa `deriveRemoteDataState` e os erros de
  mutação passam pelo dashboard (`OperationalDashboard.tsx:1094-1120`).

## O que conferi, e por que passou

- **Sem liberar mesa ocupada** (`:1820-1822`, `:1910`, `:2105`): a transição
  para `AVAILABLE` não existe a partir de OCCUPIED; "pedir a conta" leva a
  `WAITING_PAYMENT` (`:3208-3212`) e "bloquear" só de AVAILABLE (`:3225-3230`).
- **Servidor é a autoridade** (`OperationalDashboard.tsx:1094-1109`):
  `changeTableStatus` chama `api.updateTableStatus`; transição ilegal é recusa
  do servidor, não decisão da tela.
- **Editor com desfazer** (`FloorMapCanvas.tsx:198, :969`): rascunho guardado
  antes do arraste; espelho sempre fresco para atalhos.
- **Vazio com caminho** (`FloorSection.tsx:177-211`): mapa vazio oferece semear
  o salão, com erro de semeadura mostrado (`:211`), não engolido.

## Não consegui

- Não medi em navegador (regra da varredura).
- Não exercitei a fusão de mesas (`floor.inspector.merge`, `:3198`) contra o
  servidor — só vi que existe e que respeita `operationBusy`.
