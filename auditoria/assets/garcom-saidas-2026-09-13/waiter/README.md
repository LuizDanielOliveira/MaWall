# Garçom: evidência visual e funcional local

Fonte final: `cfd12947e6f9004c4649420c4c470de125ee50df`. Runtime final SHA-256: `8f2ba98ac3d53074c3444520b98897b33677e2b6aebd3dfb84bd22d742933534`. Browser: Chrome/153.0.8010.36, Windows local. Este pacote não certifica produção, API real, concorrência de banco ou processador de pagamentos. As respostas HTTP são fixtures locais determinísticas; nenhum pedido ou pagamento real foi escrito.

## Resultado final

- **50 estados**: Salão, Prioridades, detalhe pronto com necessidades simultâneas e detalhe com pagamento parcial; 320/360/390/430/768/1024 px, claro/escuro, mais dois controles coral em 390 px. Configuração principal AMBER vem de settings/branch e do provider real, sem override CSS.
- **12 catálogos**: seis larguras nos dois temas, imagem local com nome longo, produtos sem imagem e item esgotado. Zero nomes cortados nas medições.
- Nas duas matrizes: zero erros de execução/console/fixture, overflow horizontal global, colisões nos grupos de texto medidos ou controles habilitados inalcançáveis após rolar individualmente. O hit-test final exige que o elemento central seja o próprio controle ou um descendente; um ancestral não é aceito. As coletas strict preservam essa repetição das sondas no mesmo runtime. Não significa uma prova exaustiva de toda combinação visual.
- **2 smokes finais** abriram mesa, adicionaram dois itens e abriram/recolheram o rascunho pelo CTA inferior; linhas, total e controles apareceram.
- **2 testes finais de saldo concorrente** receberam R$0 depois do pagamento em outro aparelho e R$50 depois de novo consumo; a tela e a ação acompanharam o saldo atual. Na base, ambas as fases permaneciam em R$122 apesar dos corpos GET atualizados.
- **32 etapas de jornada e 8 estresses em 9ce6daca**: abertura, pedido, entrega, solicitação de conta, parcial/total, encerramento DIRTY e limpeza; segunda rodada; B utilizável durante A; escritas serializadas com pico 1; Enviar bloqueado até a fila terminar; erro A preservado e B salvo; bloqueio do armazenamento de recentes sem falsa falha. O diff até cfd12947 contém somente dois CSS e duas strings de locale. Isso é equivalência de lógica, não uma reexecução desses testes no final.

## Área recuperada no Salão

Mesma fixture de oito mesas, com aviso de realtime indisponível visível. Mesas inteiras são cartões cuja borda inferior fica acima de innerHeight−70px, uma aproximação explícita da navegação inferior. Medidas iguais nos dois temas.

| Viewport | Primeira mesa antes(y) | Final(y) | Ganho(px) | Mesas inteiras antes→final |
| --- | ---: | ---: | ---: | ---: |
| 320 x 740 | 896.0 | 599.9 | 296.1 | 0 → 0 |
| 360 x 800 | 859.8 | 538.0 | 321.8 | 0 → 1 |
| 390 x 844 | 860.1 | 507.6 | 352.5 | 0 → 2 |
| 430 x 932 | 852.0 | 477.2 | 374.8 | 0 → 4 |
| 768 x 1024 | 733.3 | 479.5 | 253.8 | 2 → 8 |
| 1024 x 768 | 733.3 | 479.5 | 253.8 | 0 → 4 |

Em 320x740 há ganho de 296,1px, mas ainda **zero mesas inteiras** antes de rolar com esse aviso e essa navegação. Nome/status e parte da primeira mesa aparecem. Nenhum aviso foi escondido para melhorar a contagem.

No catálogo 320px, o cartão tem 296px: texto sem imagem 222px; com imagem 53,6px, texto 158px. Adicionar mede 44px; Esgotado expande para 52,8px. A correção reserva espaço para texto sem depender da presença da imagem.

## Capturas representativas

- [Salão antes](screenshots/salon-before-390-dark.png) e [Salão final](screenshots/salon-final-390-dark.png).
- [Salão 320](screenshots/salon-final-320-dark.png) e [tablet 768](screenshots/salon-final-768-light.png).
- [Prioridades](screenshots/priorities-final-390-dark.png), [detalhe](screenshots/detail-final-320-light.png) e [histórico](screenshots/history-final-320-light.png).
- [Catálogo com/sem imagem](screenshots/catalog-final-390-dark.png) e [catálogo 320](screenshots/catalog-final-320-light.png).
- [Rascunho revisável](screenshots/draft-review-final-390-dark.png).
- [Saldo quitado em outro aparelho](screenshots/receipt-paid-elsewhere-final-390-dark.png) e [novo consumo](screenshots/receipt-new-consumption-final-390-dark.png).

Os PNGs são cópias sem edição. screenshots.json liga cada imagem à coleta original e ao hash. Salão 390 escuro, histórico 320 claro e catálogo 390 escuro final foram também inspecionados visualmente.

## Autoridade, reprodução e limites

provenance.json registra commits, hashes reais de diretório medidos pela função oficial, fixtures, browser e scripts. A árvore de apps/web do artefato base 29746ad4 coincide com e66146c6. static-summary.json, catalog-summary.json e dynamic-summary.json preservam resultados resumidos sem respostas de autenticação ou dados reais de cliente. Os brutos continuam nos diretórios .tmp listados na proveniência; seus hashes permitem verificar integridade.

As fontes capturadas ficam deduplicadas por SHA-256 em reproduction/sources. Para uma coleta, restaure os quatro nomes do mapa sources em .tmp/garcom-saidas, use o checkout indicado e o runtime correspondente, e, na raiz do repositório, execute `node .tmp/garcom-saidas/browser.mjs --dist=CAMINHO --label=NOVA-COLETA` com Node22.23.1. Sem flag executa 50; --catalog executa 12; --review-smoke, --payment-refresh, --journey e --stress selecionam os outros escopos. Scripts antigos da base podem não ter todos os auxiliares arquivados; essa limitação está visível no mapa sources. Não sobrescreva evidência anterior. Nenhum runtime é distribuído neste pacote.

A fixture usa data/hora fixa e entidades sintéticas. AMBER adiciona settings.view ao ator da fixture para carregar a configuração; os dois controles coral mantêm as permissões padrão. Imagem do catálogo é um SVG local de teste. O ensaio financeiro muda apenas o saldo retornado por fetch e força refetch por visibilidade da aba. Ele não valida transações reais nem sincronização de dois aparelhos físicos.

Não foram exercitados nesta matriz: teclado virtual, Safari/iOS, entrega parcial, transferência de mesas, persistência offline completa, conflitos reais de banco, close→AVAILABLE por configuração de filial ou todas as permutações de permissões. Fechamento real continua autoridade do backend e pode retornar DIRTY ou AVAILABLE; a jornada aqui cobre DIRTY e limpeza explícita. Contrastes, a11y abrangente, gates oficiais e deploy pertencem aos relatórios da frente principal; os 50+12 casos locais não substituem o gate oficial.
