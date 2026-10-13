# Laboratório operacional e caderno de tentativas — EVO17 / EVO39

O laboratório abre os bundles reais de administração, loja e entregador, com APIs sintéticas, relógio de domínio fixo e um recibo idempotente mantido no processo Node. É operável por uma pessoa e também tem verificação automatizada. O rótulo **LABORATÓRIO SINTÉTICO · sem pagamento real** permanece visível. Não existe cobrança, pedido, GPS, mensagem ou serviço externo real.

## Executar

Na raiz `restaurant-os`, use Node e pnpm fixados no `package.json`. São necessários os builds de `apps/web/dist` e `apps/menu/dist`, Playwright e Chromium. O script aceita o módulo Playwright instalado no ambiente por `PLAYWRIGHT_MODULE_PATH` e um executável por `AGENCY_CHROMIUM_BIN`; sem estes usa a resolução normal do Node/Playwright. Não instala nem baixa nada automaticamente.

```powershell
# Caminhos do ambiente Windows usado nesta implementação:
$env:PLAYWRIGHT_MODULE_PATH='C:/Users/Luiz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'
$env:AGENCY_CHROMIUM_BIN='C:/Program Files/Google/Chrome/Application/chrome.exe'
pnpm lab:operation --scenario=all --seed=agency-17-39
```

Feche o navegador ou pressione Ctrl+C para encerrar. Cada aba usa contexto efêmero, sem perfil pessoal. Nenhum caderno, screenshot ou relatório de participante é salvo automaticamente, nem ao encerrar. O diretório de saída pode ser criado vazio. Para repetir o estado inicial, encerre e execute novamente com a mesma seed; não use F5 como reinicialização de cenário.

Para fixar os bundles, passe `--builds=<diretorio>` contendo subpastas `web/` e `menu/`, com seus `index.html`, assets e `menu/courier.html`. O laboratório calcula um digest de todos os arquivos. Nesta rodada foram usadas cópias em `artifacts/agency-evolution/lab/builds/current/`; os assets preservados são anteriores à frente42 e não certificam aquela tela. `sourceSha` e digest do diff identificam a árvore no início da execução; o digest do build identifica exatamente o artefato executado, sem fingir que toda mudança pendente já está compilada.

```powershell
pnpm lab:verify --seed=agency-17-39 --builds=artifacts/agency-evolution/lab/builds/current
node --test scripts/lib/operation-lab.test.mjs
```

`--verify` usa Chromium headless e salva apenas evidência técnica sintética: `verification.json`, screenshots finais e, em falha, screenshot/diagnóstico sintético. Não salva tentativas humanas. `--output` seleciona diretório de saída; `--scenario=admin|checkout|courier|all` limita as abas. O modo interativo não requer a aplicação de produção, API, PostgreSQL ou credenciais.

## Cobertura dos três cenários

| Cenário real                                       | EVO17: tarefa/medida preparada                                                                                                    | EVO39: falha e recuperação operável                                                                                                                         | Critério objetivo sintético                                                                                                                                                         |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Catálogo `MenuCenter` / `ProductTable` / `BulkBar` | Selecionar os três primeiros produtos com Tab/Space e corrigir disponibilidade; tempo, ajuda e acionamentos incorretos no caderno | Primeira operação recebe403 em um item. A tela mantém o resultado parcial. O controle do laboratório restaura a permissão; a pessoa repete a ação existente | Três produtos disponíveis, uma recusa e uma restauração. Verificação usa Tab, Space e Enter nativos, inclusive no controle do laboratório; não chama `onSelect` nem programa o foco |
| Loja `CheckoutScreen` / coordenador real do pedido | Retirada/Pix com dados fictícios, resposta perdida e recuperação                                                                  | Primeiro POST é aceito pelo recibo Node e a resposta se perde. A pessoa usa **Verificar o pedido sem duplicar**                                             | Dois POSTs, uma chave, um corpo e um pedido. Estado permanece `PENDING_SYNTHETIC_NO_PROVIDER`; QR é texto explicitamente não pagável. Não há confirmação financeira                 |
| Portal courier real                                | **Cheguei** na segunda parada e conferir envio sem novo comando                                                                   | Primeiro comando aplica a chegada e perde a resposta. A tela mostra envio incerto; a pessoa usa **Conferir envio**                                          | Dois POSTs com mesmo envelope/chave, um efeito; recibo de replay atualiza a vista. Nenhuma entrega ou pagamento inferido de um clique                                               |

No checkout, avance o relógio sintético5s pelo painel depois de preencher os dados e antes de enviar, para cumprir a barreira antirrobô do contrato. O relógio de domínio começa em `2026-10-13T15:00:00Z`. Timers longos dos fixtures existentes são neutralizados; a duração do caderno usa `performance.now()` real. O backend sintético fixa a mesma disponibilidade, preço de catálogo e tentativa da corrida em cada reinicialização.

## Caderno voluntário e comparação

Abra **Roteiro e caderno voluntário**. Explique a tarefa e o uso exclusivo de dados fictícios. A pessoa pode praticar sem registro. Para registrar: marcar consentimento, escolher tecnologia assistiva, **Iniciar tentativa consentida**, realizar a tarefa, **Encerrar tentativa**, revisar resultado/ajuda/recuperação/acionamentos incorretos e, somente então, **Salvar JSON anônimo nesta máquina**. Desmarcar consentimento ou **Descartar** apaga a tentativa em memória; fechar a aba sem salvar não cria arquivo.

O JSON contém apenas enums, contagens, duração, seed, cenário/fase, ambiente com campos estritos e hashes de árvore/build, mais contadores do recibo sintético. Não contém nome, texto digitado, telefone, endereço, URL, seletor, payload, tecla individual, áudio, vídeo ou screenshot de participante. O ambiente também é reconstruído por allowlist: campos extras são descartados, hashes/versões/viewport são validados e campos obrigatórios ausentes geram erro. Arquivos ficam em `<output>/attempts/`; revisão e exclusão locais seguem a decisão do responsável pela sessão, sem envio automático.

O facilitador registra ajuda efetivamente dada e marca acionamentos incorretos; uma contagem de cliques isolada não determina erro. A conclusão declarada deve concordar com o recibo sintético incluído. A sessão começa/termina por gesto explícito, portanto inclui o tempo do participante entre esses gestos e não o tempo de preparação do harness.

Para comparar, execute uma versão baseline preservada e uma versão modificada, com a mesma seed, tarefa, viewport, navegador e política de ajuda. Use `--phase=baseline` ou `--phase=change` e `--builds` explícito; não rotule o mesmo build como melhoria. O pareamento é escolhido pelo facilitador, fora do arquivo anônimo; o caderno não mantém identidade do participante.

```powershell
pnpm lab:compare --baseline=caminho/tentativa-baseline.json --change=caminho/tentativa-change.json --output=caminho/par.json
```

O comparador exige consentimento, mesma tarefa/seed e fases corretas; reconstrói o ambiente validado e sinaliza diferenças de plataforma/navegador/viewport/tecnologia assistiva. Gera diferenças simples de tempo, contagens e desfechos, sem significância estatística ou conclusão de eficácia populacional. Recusa sobrescrever um par existente. Nenhuma sessão humana, baseline humana ou ganho de usabilidade foi medido nesta implementação.

## Isolamento e manutenção

O servidor escuta somente em127.0.0.1, serve arquivos locais e não possui upstream/proxy. Rotas API não tratadas e métodos diferentes de GET são negados. O contexto bloqueia requests fora da origem, requests API nativos e WebSockets; service workers, microfone, câmera, geolocalização e pagamento são desabilitados. Chromium usa resolução DNS externa desabilitada e flags sem rede de fundo. Isso é isolamento do harness/contexto, não certificação de firewall do sistema operacional. A página HTML servida substitui apenas a meta CSP pela política do laboratório para exibir seus controles; arquivos em disco e política do produto não são alterados. Esta execução não testa a CSP de produção.

Os fixtures reutilizados vêm de `check-web-browser-quality.mjs`, `check-menu-browser-quality.mjs` e `capture-courier-portal.mjs`; o ledger exige repetição exata de chave/corpo e rejeita um comando diferente para efeito já aplicado. Não representa uma API/PG real. As suítes HTTP/PG do produto continuam sendo evidência separada de autorização, transação e concorrência.

Para incorporar regressão de campo, descreva a sequência e o estado mínimo, substitua identidades, endereços, valores livres, tokens e referências por fixtures sintéticos, confirme o contrato atual e acrescente cenário curado/teste. Nunca cole um payload de produção no caderno. Adições precisam manter o bloqueio de rede e os limites de escrita. Os três cenários iniciais não simulam toda a operação de pico, retorno com numerário, GPS ou periféricos.

Evidência local: `artifacts/agency-evolution/lab/implementation.json`, `verification.json`, `repeat/verification.json`, `determinism.json` e `unit.log`. Chromium neste Windows não certifica macOS Intel, iOS, leitor de tela ou equipamento físico. Tempo automático com fixtures não é tempo humano, Core Web Vitals em campo nem SLO.
