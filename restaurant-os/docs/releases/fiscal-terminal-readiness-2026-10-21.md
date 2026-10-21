# Fiscal e maquininha — preparação para publicação

Escopo: código de NFC-e, prontidão de configuração, cobrança manual Smart/Pro pela API Orders e recuperação financeira. A evidência integral do candidato pertence ao recibo em `docs/releases/evidence/gate/`; testes locais isolados não substituem esse recibo, autorização SEFAZ ou prova em aparelho físico.

## Código entregue neste lote

- Cadastro fiscal por produto/categoria, herança explícita, CSV e tela com parâmetros de ICMS/FCP/PIS/COFINS/IBS/CBS. Zero e ausência têm significados diferentes. Campos inválidos apontam produto e motivo.
- Cálculo decimal por inteiros e validação da matriz NFC-e antes do envio. Prontidão, onboarding e emissão usam as mesmas regras. Combinações não suportadas são recusadas sem substituir o enquadramento.
- Configuração de terminais Orders separada do protocolo legado, com lease, conferência do modo PDV, controle de ocupação e autorização por filial/conta.
- Cobrança manual na tela da conta, seleção de terminal, retentativa com a mesma intenção, retomada após fechamento da tela, cancelamento explícito e atualização pelo estado confirmado no servidor.
- Conferência humana e recuperação de pagamento tardio no extrato do gateway. Decisão humana não equivale a pagamento autorizado. Adoção e devolução revalidam provedor, identidade e valores; uma referência externa ausente deve ser recuperada e conferida.
- Tratamento administrativo de notificações antigas do outbox com prévia, vínculo às evidências, confirmação exata e recibo imutável. Nenhuma notificação real foi descartada nesta entrega.

## Publicação suspensa por solicitação do dono

Os 13 gatilhos de publicação automática vinculados à `main` na Railway foram desabilitados e reconferidos. Isso não interrompe serviços em execução. Não houve deploy, emissão de nota, cobrança, estorno real nem habilitação de produção neste trabalho.

O site Casa Brasa é um repositório separado: a correção WebKit está em `siteMaWall`, branch `feat/noite-casa-brasa`, PR #15. A publicação automática dessa branch também está suspensa. WebKit em Windows foi testado; Safari nos aparelhos Intel, Apple Silicon e iOS precisa de conferência física.

## Sequência restante para o responsável

1. Regularizar a cobrança da Railway. Confirmar a disponibilidade do projeto antes de publicar.
2. Publicar manualmente o último commit aprovado da `main`, usando **Deploy Latest Commit**. Não reimplantar um deployment antigo. Os gatilhos automáticos ficam suspensos até decisão explícita de retomá-los.
3. Conferir o SHA publicado em cada perfil, execução das migrações, API/fleet, jobs, filas, notificações e monitor sintético. Usar `pnpm check:published-sha -- --sha=<SHA publicado> --strict` junto das verificações operacionais. Depois de confirmar a publicação, atualizar a identificação do vigia externo com o SHA e roster efetivamente publicados, conforme [CONTRIBUTING.md](../../../CONTRIBUTING.md#depois-do-merge-deploy). Um merge não prova essa etapa.
4. Para NFC-e, completar emitente, certificado, CSC, credenciais Focus e armazenamento privado de XML. O contador deve confirmar o enquadramento e os parâmetros reais. Resolver os bloqueios da tela e realizar homologação representativa na UF antes de habilitar emissão de produção.
5. Para Smart/Pro, associar o aparelho à loja/POS no Mercado Pago, configurar PDV, reiniciar quando solicitado e conferir o modo. Produzir as evidências reais de venda, cancelamento, interrupção, retomada, liquidação e aprovação do provedor. Um administrador autorizado registra o grant da filial/conta, com validade e StepUp, e configura a certificação. As chaves não são ativadas automaticamente pelo código.
6. No Mac, atualizar a pasta da branch Casa Brasa pelo aplicativo Git usado no computador e abrir novamente o Live Server. Se a animação falhar, abrir o mesmo endereço com `?diagnostico=animacoes` para obter o relatório copiável. Ele não depende de comandos Git e não envia dados automaticamente.

## Referências e limites

- [Matriz tributária, regra temporal e homologação](../runbooks/nfce-tax-parameters.md). O motor deste lote cobre RTC 2026; a atualização para 2027 continua sendo manutenção do produto, não uma configuração a ser improvisada pelo operador.
- [Configuração e autorização Smart/Pro](../design/maquininha/continuidade-software-20261021.md). Mini, SmartApp e fila compartilhada v2 não fazem parte da cobrança manual implementada neste lote.
- [Disposição administrativa do outbox](../runbooks/outbox-notification-disposition.md).

As dependências externas acima não foram simuladas como concluídas. A liberação fiscal e de hardware continua separada da publicação do software.

A auditoria histórica anterior a este lote, sobre `0f26a9a8`, encontrou 26 estados atestados e quatro sem atestação registrada: `7a70d70e` (PR #445), `d61a4338` (PR #450), `977fee50` (PR #453) e `f5811776` (PR #459). A atestação integral da nova árvore e a auditoria do novo merge devem ser conferidas separadamente; elas não apagam essas lacunas históricas.
