# Endereços, números e confirmação da entrada

Base de implementação: main `41105334d072e3f3671e5a11da38c18ed55b7c49`. Trabalho em `codex/map-address-precision-20260922`, no worktree anunciado `C:/Users/Luiz/.codex/worktrees/auditoria-main-20260921/MaWall`. Não há migration nova.

## Mudanças verificáveis

- Mapbox recebe rua e número separados na busca estruturada. O número digitado, inclusive sufixos como `123B`, permanece no endereço; o rótulo retornado pelo provedor não o apaga.
- O ranking de confiança considera correspondência de rua/número, tipo de resultado e interpolação. Valores como 15, 150 e 800 metros são limites conservadores da aplicação para revisão humana, não medições nem garantias do provedor.
- Mapas GL mostram números reais da camada `housenum_label` em zoom próximo, com contraste nos dois temas. Dados ausentes não são inventados. A camada opcional não pode impedir o uso das ruas e do pino.
- Loja pública invalida ponto/GPS anteriores quando CEP ou número mudam. Complemento e referência mantêm a entrada já indicada. Respostas antigas não substituem escolhas novas. A imagem do mapa permite zoom 12–19 e movimento por teclado.
- Pedidos do balcão exigem número ou S/N e cotação válida para o ponto atual. Taxa desconhecida não vira zero; criação fica bloqueada durante cálculo ou falha. Selecionar candidato também recalcula a taxa no servidor.
- A localização do restaurante exige conferência do mapa antes de salvar. O mesmo ponto escolhido é utilizado como origem e retorno. A API respeita coordenadas válidas mesmo se a geocodificação falhar e rejeita pares incompletos.
- Links de navegação preservam a coordenada escolhida. Endereço completo e número são exibidos ao operador/motoboy sem adicionar parâmetros que obriguem o navegador externo a geocodificar novamente.

## Provas de navegador

Prévia isolada com API/pagamento fictícios, componentes atuais e mapas reais do Mapbox. Usados `localhost:5173` e `localhost:5176`, que já estavam autorizados no token; nenhuma restrição do token foi alterada.

- Painel: números reais visíveis no mapa em claro e escuro. Corrigida causa observada de minimapa cinza: `Marker.addTo` era chamado antes de definir as coordenadas.
- Nova entrega: escolher endereço mostra cálculo pendente e impede criar; a estimativa da busca de R$6,00 é substituída pela cotação de R$6,50. Com item de R$48,90, total R$55,40. Mover o ponto ou alterar o número bloqueia novamente a criação até recalcular.
- Origem: prévia não salva; confirmar o ponto habilita salvar e o cenário local exibe sucesso com o texto informado preservado.
- Loja em 390 × 844: CEP, número, complemento e referência exibidos; ajuste por teclado altera coordenada; zoom não modifica a taxa. Voltar ao checkout mantém o Pix escolhido, nome e instrução editada; o botão informa pagamento Pix na etapa seguinte.

Isso não certifica aparelho físico, GPS físico, rede móvel real nem nova transação financeira em produção. As simulações de cotação validam comportamento de interface; contratos e testes da API validam separadamente o cálculo autoritativo.

A digitação automatizada no campo de telefone desta prévia não foi conclusiva: o campo permaneceu vazio, embora a máscara do artefato servido e seus testes aceitem os valores usados. Não foi identificada causa no produto e esta observação não conta como aprovação da entrada de telefone pelo navegador.

## Validação local do código

O gate requerido foi executado com Node 22.23.2 e pnpm 11.26.0. As etapas 1–38 passaram, incluindo 603 suítes / 7.965 testes da API e 2.861 contratos do painel, builds, typechecks e orçamentos de lint. A etapa 39 inicialmente parou por falta de `CHROME_BIN`; repetida com o Chrome instalado, passou com WebGL ativo, contexto preservado na troca de tema e resolução adaptativa durante o arraste. Não foi alterado o teste para obter esse resultado.

Revisão independente da recuperação do minimapa: 18 testes passaram. Falhas identificadas na camada opcional de números não bloqueiam a camada de ruas. Falhas de tiles da base exigem a recuperação do mesmo tile/fonte; erros sem fonte identificável continuam exigindo recarregar o mapa.

## Limites externos

A cobertura dos números varia por região. Mesmo um resultado rooftop não comprova o portão de entrada; o cliente/operador pode corrigir o ponto. Fontes oficiais: [Mapbox Streets v8](https://docs.mapbox.com/data/tilesets/reference/mapbox-streets-v8/) e [Geocoding v6](https://docs.mapbox.com/api/search/geocoding/).

A política de armazenamento permanente de resultados Mapbox ainda precisa ser conciliada com a conta/contrato do titular. A implementação anterior já persistia coordenadas sem declarar `permanent=true`; esta alteração não habilitou modalidade paga nem declarou essa licença comprovada. É uma pendência específica de configuração/contrato, não uma garantia coberta pelos testes locais.

## Provas operacionais independentes

As provas de [monitor](../releases/evidence/synthetic-restored-2026-09-22.md), [estorno sandbox](../releases/evidence/refund-sandbox-recovery-2026-09-22.md) e [restore com API](../releases/evidence/restore-schema254-and-api-read-smoke-2026-09-22.md) mantêm seus respectivos SHAs e limites. Elas não equivalem à promoção do novo código. GitHub Actions permanece indisponível por decisão do titular; nenhum gate formal foi dispensado nem resultado externo fabricado.
