# Onda R4: baseline estrutural do painel regravada (03/10/2026)

**Decisão do dono.** Em 03/10/2026 o dono respondeu **"Aceito as 4"** ao pacote `r4-admin-regressoes/index.html`. O pacote mostrava 4 mudanças feitas de propósito, que somavam as 25 diferenças que o portão do navegador do painel acusava desde a R0:

| Mudança aceita | Linhas do portão | Chaves (tamanho de tela:rota) |
|---|---|---|
| Configurações: o item "Sinapse Chegada" entrou no menu | 10 | `compact`, `desktop`, `short`, `tablet-landscape`, `wide` × `/app/settings` e `/app/settings/subscription` |
| Configurações no celular e no tablet em pé: a lista virou o botão "Trocar seção" | 4 | `mobile`, `tablet-portrait` × as mesmas duas rotas |
| Entregas: a lista da esquerda redesenhada (Entregas V3) | 6 | `compact`, `desktop`, `short`, `tablet-landscape`, `tablet-portrait`, `wide` × `/app/delivery` |
| Notebook baixo (1280×640): a faixa de ícones vai até o fim e rola por dentro | 5 | `short` × `/app/alerts`, `/app/bar`, `/app/floor`, `/app/kitchen`, `/app/overview` |

Isso vale para cada tema: 25 linhas no claro e 25 no escuro.

**Resultado.** As duas baselines foram regravadas no contêiner Linux. As 25 linhas aceitas são **exatamente** as do pacote, texto a texto, nos dois temas. Nenhuma outra entrada passou da tolerância. Depois disso, o portão inteiro passou nos dois temas:
- **0 regressão estrutural** e **0 falha de qualidade**, 185/185 casos em cada tema;
- **`--route=/app/settings` PASSA** no claro e no escuro.

---

## 1. Como foi gravado (e por que sem `docker build`)

- **Caminho seguido.** É o mesmo do `scripts/record-browser-baseline.mjs` (`pnpm check:web:browser:rebaseline`), passada a passada:
  1. `--update-baseline` no claro;
  2. `--theme=dark --update-baseline`;
  3. a verificação do claro;
  4. a verificação do escuro.

  O `docker run` é o mesmo, com `--volume <repo>:/repo --workdir /repo mawall-gate:latest node scripts/check-web-browser-quality.mjs …`. A assinatura do `apps/web/dist/index.html` foi conferida antes e depois de cada passada. O runner é `r4-baseline-painel/ferramentas/run-container.mjs`.
- **O que ficou de fora:** só o `docker build` do script.
  - A imagem `mawall-gate:latest` já existe: `0e2d1d8d678f`, de 08/08/2026, com Node 22.23.1 e Chrome 151.0.7922.108.
  - O `scripts/Dockerfile.browser-gate` de hoje fixa `node:22.23.3-bookworm-slim` (desde `ffb109de`, 29/09). Reconstruir baixaria a imagem base nova e o Chrome, e esta tarefa proíbe download novo.
  - O portão só usa módulos nativos do Node e não confere a versão.
  - **O que não sei:** com qual imagem a baseline de 24/09 foi gravada. Esta é a única imagem `mawall-gate` da máquina.
- **O build do painel não foi refeito.** O `apps/web/dist` é de 03/10, 14:04, e nenhum fonte de `apps/web` nem de `packages` é mais novo que ele. Assinatura `1791047043606.6304:7116`, **estável** nas 8 passadas (`ESTAVEL` no fim de cada recibo).
- **Docker Desktop:** 29.5.2, respondendo de primeira. Não houve espera depois da queda de energia.

| Passada | Horário (BRT) | Resultado |
|---|---|---|
| Gravar claro | 16:38–16:48 | exit 0, `mode: updated`, 185 entradas |
| Gravar escuro | 16:48–16:58 | exit 0, `mode: updated`, 185 entradas |
| Verificar claro | 17:14–17:24 | exit 0, `mode: verified`, 185/185 `passed`, 0 regressão, 0 falha |
| Verificar escuro | 17:24–17:34 | exit 0, `mode: verified`, 185/185 `passed`, 0 regressão, 0 falha |
| `--route=/app/settings` claro | 17:34–17:38 | exit 0, 7 tamanhos de tela (auditoria com escopo: só qualidade, como o portão define) |
| `--route=/app/settings` escuro | 17:38–17:43 | exit 0, 7 tamanhos de tela |

Recibos em `r4-baseline-painel/`: `gravar-{claro,escuro}.txt`, `verificar-{claro,escuro}.txt` e `settings-{claro,escuro}.txt`.

## 2. Quais arquivos mudaram e por quê

Só dois arquivos mudaram: `restaurant-os/scripts/baselines/web-browser-quality.json` (claro) e `restaurant-os/scripts/baselines/web-browser-quality.dark.json` (escuro). O `menu-browser-quality.json`, a catraca da loja, **não** foi tocado por esta regravação.

O `--update-baseline` sobrescreve o arquivo sem dizer o que mudou. Para provar o que foi aceito, comparei a baseline antiga (HEAD `93533cfd`) com a recém-gravada usando **a mesma função do portão** (`structuralContractDifferences`). O resultado é a lista que o portão acusaria no contêiner contra a baseline antiga:

| | Claro | Escuro |
|---|---|---|
| Entradas antes → depois | 185 → 185 (nenhuma nova, nenhuma sumida) | 185 → 185 |
| Assinatura idêntica (byte a byte) | 124 | 124 |
| Reescritas **dentro** da tolerância | 36 | 36 (as mesmas chaves) |
| **Regressões aceitas** (fora da tolerância) | **25** | **25** |
| As 25 têm as mesmas chaves do pacote? | sim | sim |
| As 25 têm o mesmo texto do pacote? | **25/25 idênticas** | **25/25 idênticas** |

- **As 25 aceitas** são as quatro mudanças da tabela do topo. As linhas medidas no contêiner são iguais, sem contar espaço, às 25 da prova final da R4 no Windows (`r4-final-web-browser-{light,dark}.txt`), que o dono viu no pacote.
- **As 36 reescritas dentro da tolerância** têm só geometria (`rect4` x, y, largura e altura), sem troca de elemento, cor ou contagem. O maior desvio é 24 px, num eixo vertical cuja tolerância é 24 px. Nenhuma delas reprovava antes, e a regravação só passou a guardar o número medido hoje:
  - `short` em 10 telas: a altura da âncora 3 sobe 12 px, a mesma faixa de ícones do notebook baixo;
  - `/app/tables`, `/app/cash`, `/app/billing` e `/app/orders`: 4 a 24 px;
  - `/app/overview`: 4 a 8 px;
  - `mobile:/app/floor`: até 16 px;
  - `compact:/platform/tenants/quality-tenant/plan`: 4 px.

  A baseline antiga vinha de 24/09 e tinha o ajuste à mão da R3 (o botão da Sinapse que saiu do canto, em 131 telas). Agora todas as entradas são medição real do contêiner.
- **O diff é grande** (`git diff --stat`: 3.450 linhas por arquivo) porque a gravação reescreve o JSON inteiro: 61 entradas mudaram, e a ordem e a formatação também. O conteúdo que muda é o desta seção.

Comparações em `r4-baseline-painel/`:
- `aceitas-{claro,escuro}.txt`: as 25 linhas e o resumo;
- `aceitas-vs-pacote-{claro,escuro}.json`: o texto contra o pacote;
- `reescritas-na-tolerancia-{claro,escuro}.json`: campo a campo;
- os scripts em `ferramentas/`.

## 3. O que isto muda para quem roda o portão

- **No contêiner Linux, a autoridade**, `check-web-browser-quality.mjs` passa nos dois temas sem nenhuma linha estrutural.
- **No Windows**, o script avisa que a baseline gravada no Linux pode reprovar "de propósito". Não rodei o portão inteiro no Windows depois da regravação. A prova que vale é a do contêiner (§1).
- **Na mesclagem**, os dois JSON entram junto com o resto da R4. Eles codificam o layout da árvore R4 não commitada, porque o `dist` foi construído dela. É o layout que o dono aprovou no pacote.
