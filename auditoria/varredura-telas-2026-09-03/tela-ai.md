# /app/ai — Sinapse (assistente)

Auditada por mim, no laço principal, em 03/09/2026.

## Arquivos lidos
- `apps/web/src/components/brain/BrainCenter.tsx` (:290-292, :450-459), `ShiftAutonomy.tsx` (:210-222)
- `services/api/src/config/release-capabilities.ts` (:246-260)

## Veredito
O teto de produção é `AI_MODE=read-only` (parede `AI_01_AI_02_NOT_CERTIFIED`,
registrada hoje como `BLK-AI-MODES-001`). A tela tem um texto de "somente
leitura" (`ShiftAutonomy.tsx:214-219`) — mas ele é disparado por **permissão**
(`!canManage`), não pelo modo. Não achei na tela um lugar que diga ao gerente
com permissão que a IA está em modo só-leitura por decisão de release.

## Achados

### O teto do modo de IA não é dito a quem tem permissão
- tipo: estado-faltando
- gravidade: menor
- onde: `ShiftAutonomy.tsx:214-219` (condição `!canManage`); nenhuma leitura de
  `AI_MODE` em `apps/web/src/components/brain/*.tsx`
- o que acontece: o gerente com `canManage` vê os controles de autonomia como
  se pudessem agir; o que segura é o servidor. Se a recusa voltar, ela chega
  como texto cru (`BrainCenter.tsx:453-456` — `error.message`), o sétimo lugar
  do padrão registrado em `tela-menu.md`.
- sugestão: expor o modo efetivo (`effectiveFeatureFlags` já viaja para o
  painel) e mostrar "IA em modo só-leitura neste ambiente" quando for o caso.

### Tratado como padrão (ver `tela-menu.md`)
- `BrainCenter.tsx:453-456`: `applyActionMutation.error.message` cru.

## Não consegui
- Não confirmei o que a API responde ao aplicar uma recomendação sob
  `read-only` — a busca por uma recusa explícita em `brain/` e `core-ai/` não
  achou; pode ser que aplicar recomendação já armazenada seja permitido
  independentemente do modo. Fica como suspeita, não como achado.
