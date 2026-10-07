# Login V5 — implementação local

Data: 2026-10-07. Checkout: `C:\Users\Luiz\Documents\GitHub\MaWall`; branch `codex/otimizacao-20261004`; base `fb55ec1e53c5f8185394831306c1b6b1287972b7`.

## Referência e resultado

Referência visual: `C:\Users\Luiz\Desktop\Nova pasta (2)\Login v5.dc.html` e `assets/login-scene.webp`. O HTML foi analisado como referência de design. Scripts de suporte, contas de demonstração, senhas e respostas simuladas não fazem parte da aplicação.

O login operacional ganhou a composição V5: cena original, painel claro, terracota, Sora e Plus Jakarta Sans. A identidade visual acompanha MFA, recuperação, definição de senha, troca obrigatória de senha provisória e boas-vindas. A política do cadastro público do cardápio permanece independente.

A revisão visual amplia a cena para 66% do desktop e mantém o painel com pelo
menos 420 px e o formulário com até 360 px. O `sizes` da imagem acompanha essa
geometria. O campo usa um único destaque externo; o foco do tema geral não
desenha outra moldura dentro do input. Autofill e foco de alto contraste são
preservados.

## Fluxos

| Cenário | Comportamento implementado |
| --- | --- |
| Credenciais | Validação de e-mail; regra operacional de 8–128 caracteres; autofill lido do formulário; mostrar/ocultar senha; Caps Lock; envio único enquanto pendente. |
| Conta recente | Nome/e-mail confirmados pelo servidor; trocar conta limpa o registro e os campos. Nenhuma senha, token ou código de MFA entra nesse registro. Persistência tolera armazenamento indisponível. |
| Erro de autenticação | Mensagens controladas pelo produto; senha apagada; nova tentativa. Bloqueio e contagem regressiva somente quando a API informa prazo estruturado. |
| MFA por autenticador | Seis posições visuais sobre um campo acessível; colagem normalizada; envio ao completar seis dígitos; prazo recebido da API; desafio vencido retorna ao login. |
| MFA por recuperação | Campo próprio; confirmação explícita; preserva o uso único aplicado pelo backend. |
| Esqueci minha senha | Formulário próprio, sem exigir senha; erro de rede permite repetir; `accepted: false` informa indisponibilidade. |
| Pedido aceito | Mensagem neutra, sem revelar existência da conta; reenvio após 60 segundos; voltar não contorna o intervalo. Data de validade só aparece se recebida da API. |
| Definição de senha | Convite e recuperação usam o mesmo layout; confirmação de senha; orientação privilegiada existente; rejeição por força permite corrigir e reenviar. |
| Link ausente, vencido ou consumido | Caminho para solicitar outro link. Compatibilidade com o HTTP 400 legado do backend e códigos estruturados; outros erros de validação mantêm o formulário editável. |
| Token na URL | Fragmento e query legada capturados uma vez; segredo removido antes do primeiro paint, mantido apenas na memória do componente. |
| Senha provisória | Barreira obrigatória existente continua antes das rotas operacionais. Pedido de link, reenvio e saída; nenhum sucesso falso quando e-mail está indisponível. |
| Sucesso | Sessão confirmada por cookie imediatamente. Boas-vindas opcionais por 1,3 segundo, puláveis; dispensadas em movimento reduzido, modo leve e troca obrigatória. |

## Estrutura e desempenho

- `AuthLayout.tsx` compartilha a cena, sem remontá-la a cada etapa. Paleta própria evita interferência do tema operacional.
- `LoginPage.tsx` organiza quatro etapas: credenciais, MFA, recuperação e confirmação de pedido.
- `use-password-recovery.ts` concentra aceite, falhas, intervalo de reenvio e proteção contra respostas obsoletas.
- `use-auth-deadline.ts` usa prazo de relógio real, interrompe atualizações em aba oculta e retoma no foco. Não mantém temporizador depois do prazo.
- `remembered-account.ts` concentra validação e armazenamento de conta recente.
- `LoginWelcome.tsx` é um chunk opcional. Sua apresentação não segura nem rejeita a autenticação.
- Textos V5 e textos de login são partes de locale carregadas junto das três telas de identidade. Mensagens globais de segurança continuam no núcleo.
- Fontes WOFF2 locais, com licenças OFL ao lado dos arquivos. Não há chamada ao Google Fonts em produção.
- Cena WebP: 480w = 21.336 B; 768w = 40.208 B; 1024w = 57.284 B; original 1280w = 98.434 B. O navegador escolhe via `srcset`/`sizes`.
- Animações de entrada/transição têm duração finita; movimento reduzido e modo leve são respeitados. Não há loop cinematográfico permanente, filtro de tela inteira ou biblioteca nova de animação.
- Em telas baixas, o formulário recebe densidade menor; em paisagem, a cena é dispensada. Quando necessário, somente o painel do formulário rola.
- A calha de rolagem global é retirada enquanto a identidade está montada, com limpeza e contagem para layouts simultâneos.
- Em celular e dispositivos de toque, credenciais e nova senha não abrem o
  teclado automaticamente na chegada. MFA continua recebendo foco depois do
  envio do login. Controles têm áreas de toque de pelo menos 44 px; os campos
  usam 16 px e as ações permitem toque imediato sem bloquear o zoom por pinça.
- `use-auth-viewport.ts` acompanha teclado que reduz apenas o viewport visual,
  incluindo tablets com ponteiro de toque. Recolhe a cena, ajusta a altura e
  mantém o campo ativo visível. Atualizações são agrupadas por frame, aplicadas
  somente quando a medida muda, e os listeners são removidos ao sair. Zoom por
  pinça não aciona esse ajuste. Insets de áreas seguras são respeitados.
- A cena decorativa possui contenção de layout/pintura. Nas boas-vindas, apenas
  a imagem anima; marca e textos permanecem estáveis. O código não acrescenta
  polling em repouso, filtros de tela inteira ou dependências de animação.

## Validação e limites

Ambiente local: Node 22.23.3 e pnpm do projeto. Build canônico do web inclui os pacotes internos e TypeScript.

- Build de produção e TypeScript: passaram.
- 104 testes focados: sessão, login V5, MFA, recuperação, política privilegiada, links, identidade, responsividade, flags e locale registry.
- 20 cenários no Chromium com o bundle de produção: desktop, notebook, celular, celular 320×568, tablet, paisagem, movimento reduzido, MFA, código de recuperação, MFA expirado, recuperação, confirmação, e-mail indisponível, bloqueio, nova senha, senha atualizada, link expirado, senha provisória, pedido de troca e boas-vindas.
- Revisão posterior: 38 cenários com o bundle atualizado passaram, incluindo
  desktop 1920 px, celular SE e Android, toque nativo, teclado com resize do
  layout, amostra sintética de teclado visual, zoom por pinça, MFA concluído
  no celular, nova senha no celular, autofill forçado pelo Chromium, foco de
  teclado e alto contraste. Zero exceções não capturadas. Os 16 testes do
  comportamento do login e o ESLint dos arquivos TS/TSX alterados passaram.
- Retina com DPR 2 e CPU limitada a 4×, movimento reduzido e modo leve passaram.
  São emulações no Chromium deste Windows; não substituem a certificação em
  Safari/iPhone ou em hardware Mac. A interface evita animação ociosa e não
  adiciona temporizador de medição do viewport.
- Navegador verifica cores, fontes locais, geometria, ausência de rolagem horizontal/global, botão visível no celular baixo, remoção do token, término das animações e ausência de exceções não capturadas.
- Contrato de segurança web: passou; 68 contratos determinísticos de acessibilidade: passaram.
- Orçamentos de bundle: passaram sem elevar limites. Entrada 164,63 KiB gzip / 165; CSS global 64,70 / 70; maior rota lazy 57,05 / 70; caminho inicial do dashboard 258,99 / 300. Transferência estimada da rota de Entregas 399,93 KiB / 400.
- ESLint focado nos arquivos TS/TSX alterados: sem diagnósticos. Gate geral de lint continua bloqueado por dívida preexistente: 40 avisos de dependências contra teto 39 e três erros de Fast Refresh em `section-portals.tsx`/`section-resource-owner.tsx`.
- Gate geral de i18n continua bloqueado por três pendências preexistentes em `SectionSwap.tsx`, `PowerModePanel.tsx` e `OrdersCenter.tsx`. Esses arquivos não foram alterados.

O ensaio dos vinte cenários usa respostas HTTP sintéticas. Ele confirma a interface integrada aos contratos existentes. A prova de autenticação com o banco local é registrada separadamente na documentação do ambiente local. Entrega real de e-mail, homologação de provedores, CI remoto e funcionamento em produção precisam de evidências próprias por ambiente e SHA implantado.

## Reprodução

No diretório `restaurant-os`, com o Node/pnpm definidos pelo projeto:

```powershell
pnpm --filter @restaurant-os/web build
node scripts/check-web-bundle-budget.mjs
node scripts/check-web-security-baseline.mjs
node scripts/check-web-accessibility-contract.mjs
node apps/web/scripts/check-login-v5.mjs <diretorio-de-evidencias>
```

O teste comportamental novo é `apps/web/src/lib/login-v5.behavior.test.mjs`. O ensaio mantém um perfil Chromium isolado no diretório de evidências e encerra os processos que iniciou. Screenshots e logs desta execução estão em `C:\Users\Luiz\.codex\visualizations\2026\10\07\01a11671-96be-7103-ad30-715aef580221\login-v5`.

As evidências da revisão de mobile/layout ficam em
`C:\Users\Luiz\.codex\visualizations\2026\10\07\01a11671-96be-7103-ad30-715aef580221\login-v5-followup\browser`.
O fixture HTTP inclui preflight e CORS com credenciais para funcionar também
quando o build local usa a API em outra origem. Ele intercepta apenas chamadas
da API e conserva a separação entre respostas simuladas e autenticação real.
