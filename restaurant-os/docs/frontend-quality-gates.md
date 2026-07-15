# Gates de qualidade do frontend

Os gates da Onda 3 combinam inspeção determinística do artefato e navegação real
em browser headless depois do build de produção.

**Estado do corte local atual:** typecheck, lint imutável, build de produção,
budgets do artefato, baseline de segurança, 30 testes web e 38 contratos
determinísticos de acessibilidade passaram. O gate dinâmico executou seis
cenários reais em Chrome, combinando `/login`, `/app/reports/impact` e
`/app/integrations` nos viewports mobile e desktop. Esse verde pertence ao
candidato local da Onda 3; CI remoto e produção só recebem crédito quando o SHA
promovido e os canários correspondentes forem registrados neste documento.

## Budgets gzip

| Superfície                |  Limite |
| ------------------------- | ------: |
| JavaScript de entrada     | 165 KiB |
| CSS global                | 100 KiB |
| Maior rota lazy           |  70 KiB |
| Chunk Three.js            | 195 KiB |
| Entrada + CSS + dashboard | 300 KiB |

`pnpm check:web:bundle` calcula gzip a partir dos artefatos reais. Aumentar um budget exige justificativa de arquitetura; a correção padrão é remover dependência, dividir rota ou carregar sob demanda.

## Segurança reproduzível

`pnpm check:web:security` confirma no artefato final: CSP de scripts restrita a `self`, `object-src 'none'`, `base-uri` e `form-action`, ausência de script inline e ausência de source maps públicos. Isso é um gate técnico, não uma alegação de pentest externo.

## Acessibilidade

`pnpm check:web:a11y` protege os contratos estruturais críticos do relatório: idioma, semântica de tabs, estados selecionados, live regions de loading/erro, drilldown nativo por teclado, foco visível e layout mobile. Ele reduz regressões conhecidas, mas não substitui auditoria WCAG manual nem teste assistivo com leitor de tela.

O conjunto completo roda com `pnpm check:web:quality`. Os testes puros do
frontend (`pnpm --filter @restaurant-os/web test`) também validam URLs canônicas
e neutralização de fórmulas no CSV.

A rota canônica do cockpit é exclusivamente `/app/reports/impact`. Referências
anteriores a `/app/impact` não fazem parte do contrato de navegação.

## Browser real, responsividade e Web Vitals

`pnpm check:web:browser` inicia o preview Vite e controla Chrome ou Edge por CDP,
sem depender de extensão do navegador. Ele percorre `/login`, `/app/reports/impact` e
`/app/integrations` em `390 × 844` e `1440 × 900`, exercita navegação por teclado
e falha em regressões de nome acessível, label, IDs duplicados, foco invisível,
contraste, overflow horizontal e elementos focáveis escondidos.

As duas rotas protegidas usam uma sessão e respostas GET determinísticas injetadas
antes do JavaScript da aplicação. O gate falha se houver redirect inesperado; assim,
ele audita as superfícies autenticadas reais sem depender de dados, credenciais ou
disponibilidade do ambiente. Chamadas fora da allowlist do fixture recebem `503` e
nenhuma mutação é simulada.

Os limites dinâmicos são CLS `≤ 0,1`, LCP `≤ 2,5 s`, carregamento `≤ 5 s`,
transferência `≤ 700 KiB`, JavaScript `≤ 400 KiB` e CSS `≤ 160 KiB`. O gate
automatizado complementa — e não substitui — auditoria manual com leitor de
tela e fluxos autenticados reais.

No corte atual, os seis cenários Chrome passaram. A prova usa sessão e fixtures
determinísticas locais; portanto não valida cookies, CDN, CSP entregue pelo
Railway, latência de rede ou dados reais de produção.

## Segurança contínua

O workflow `security.yml` executa CodeQL, revisão de dependências, detecção de
segredos e geração de SBOM com actions fixadas por SHA. O ZAP baseline é passivo,
agendado/manual e observa a URL pública sem realizar mutações; achados são
preservados como artefato. Pentest externo continua sendo um gate separado.
