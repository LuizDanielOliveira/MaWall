# Relógio de Pedidos e portais das seções retidas

Base: `codex/otimizacao-20261004` em `4bb6bbf99e326083eea375d7b7464e6fe573d145`, checkout principal. Esta etapa não foi publicada e não representa certificação do Mac físico.

## Comportamento corrigido

O relógio de Pedidos associa a amostra de tempo à visita atual. Na volta com uma nova chave, o primeiro commit dos filhos recebe a hora atual sem um segundo commit provocado por layout effect. O caminho sem chave e a reconexão dentro da mesma visita continuam atualizando o relógio antes da pintura. Mantidas as cadências de1s/30s, correção regressiva de horário, filtros e isolamento entre visitas.

Cada seção retida passa a possuir um destino próprio para seus portais, conectado antes dos efeitos/ref/autofocus dos filhos e excluído no mesmo commit que oculta a seção. Isso cobre a janela entre o gesto de saída e o commit, e os diálogos cujo lazy termina enquanto a seção já está oculta. O replay de StrictMode conserva o foco próprio sem roubar foco de outro controle. Portais fora das seções retidas continuam no body; a operação financeira de mesa possui bypass explícito de contexto. O conteúdo e o código do acerto financeiro de Entregas permanecem intactos, com seu Suspense como irmão da raiz para a ocultação nativa da Activity.

## Provas locais desta etapa

- Relógio: **17/17 PASS** em `orders-clock-candidate-run1.json` e log correspondente. A fonte anterior produz quatro falhas semânticas nos novos testes de primeiro commit, com dois controles preservados (`orders-clock-old-run1.json`). Inclui resolução natural de Suspense sem novo render do pai, mudanças de horário para trás e ausência de commit aninhado na nova visita.
- Portais: diagnóstico externo **18/18 retenção +12/12 ciclo de vida PASS**. A fonte anterior e o controle que omite o destino próprio reproduzem as mesmas quatro fugas de portal; esses recibos continuam separados das provas aprovadas. Testes permanentes usam agora os arquivos atuais do produto, sem depender de manifest, checkout externo ou commit fixo.
- Suítes relacionadas integradas: **431/431 PASS**, zero skips, exit0,80,176s. Log `clock-portal-v23-related-run1.log` (SHA256 `4c492446ea79ae9b2691617b0fb54dbc37b42fcca7cf42dcc6aa1eedae6467d9`); seleção reproduzível em `clock-portal-related-checks-v23.ps1`. Inclui as30 regressões portáveis e os contratos relacionados de Pedidos, KDS, seções, mapas e diálogos.
- Revisão estática independente dos dois patches realizada antes de aplicação/execução. Nenhum pin de pagamento, orçamento ou oráculo de desempenho foi relaxado.

O build, a prova de foco/ocultação no navegador, a comparação de navegação e o gate completo precisam dos respectivos recibos posteriores; os431 testes não substituem essas etapas.

Os três logs brutos estão versionados em `.log.gz`, com descompressão conferida byte a byte por SHA256. Isso conserva as quebras de linha e os espaços emitidos pelo runner; os originais locais não foram editados.
