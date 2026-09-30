# Preparação SMS Twilio — revisão independente

Data: 30/09/2026. Checkout autoritativo `C:\Users\Luiz\Documents\GitHub\MaWall`, branch `feat/loja-app-v5`. Escopo exclusivo: `messaging/twilio.messenger.ts` e spec, factory/module e specs, diff do schema/env/spec e release-capabilities/spec. Fontes em trabalho; este documento não certifica o SHA completo ou produção. Nenhum arquivo desses módulos foi alterado pelo revisor.

**Conclusão:** não identifiquei P1 ou P2 concreto nos arquivos examinados. O preparo do adaptador é coerente com Programmable Messaging e com a decisão de preservar o OTP que a própria loja gera e valida. Não equivale a habilitar contas sincronizadas ou envio real. Não há prova de credencial, remetente, cobrança, entrega, CAPTCHA, aviso de privacidade ou operação em produção neste relatório.

## 1. Provas e limites

Revisei código e assertions; não executei testes, build, freeze ou gates, não consultei segredos, não configurei variáveis e não enviei SMS. Após as duas melhorias pontuais sugeridas nesta revisão, root informou 268 testes em sete suites verdes, incluindo freeze API 23, sem SMS real, credenciais ou produção. Esse resultado é prova do autor. A revisão independente é por leitura, complementada por documentação oficial atual do Twilio para autenticação, Message resource e trial.

O último steering do dono é: enquanto a conta Twilio não for elevada para uso real, a entrada apenas por número é **perfil neste aparelho**. Esse perfil não autoriza lookup de histórico, saldo, endereços ou conta privada de outra pessoa. SMS posterior adiciona prova de posse e sincronização; o trial não deve ser usado para simular posse no produto.

## 2. Fronteira de saída e credencial

`restaurant-os/services/api/src/messaging/twilio.messenger.ts:76` valida Account SID, API Key SID e exatamente uma opção de origem, `From` ou Messaging Service SID. IDs só aceitam os formatos AC/SK/MG completos; a origem SMS não aceita `whatsapp:`. O host não vem de variável nem mensagem: `:119` usa HTTPS fixo em `api.twilio.com`, no caminho da conta validada. Não há URL fornecida pelo cliente, anexos ou callback arbitrário.

`twilio.messenger.ts:100` verifica cancelamento antes de resolver o segredo; `:101` o obtém somente da fronteira de cofre e `:102` verifica cancelamento de novo depois desse await. O Basic de `:122` usa API Key SID como usuário e API key secret como senha, combinação prevista na [documentação oficial de requests](https://www.twilio.com/docs/usage/requests-to-twilio). Account SID permanece no caminho, não é substituído pelo API Key SID.

`messaging-provider.factory.ts:81` aceita somente referência `sealed:/scoped:` e resolve pelo serviço de segredos; não devolve a referência como plaintext. A guarda em `:90` recusa segredo cru e `env:` mesmo em override programático. `twilio.messenger.ts:103` recusa segredo vazio, excessivo, whitespace e controles. Identificadores/remetente são metadados de configuração; a chave secreta não foi adicionada ao schema ou request por variável de ambiente.

O transporte nativo em `twilio.messenger.ts:35` passa o mesmo AbortSignal ao fetch e recusa redirecionamentos com `redirect: 'error'` em `:42`. Assim, a credencial não segue um Location externo. O corpo usa `URLSearchParams`, evitando montagem manual do formulário.

**Limite:** configuração sintaticamente completa não prova que a key pertence à conta correta, tem permissão de criar Messages, que o cofre consegue resolvê-la ou que o remetente está liberado. Isso exige prova operacional controlada após o preparo, com login ainda desligado até conclusão.

## 3. Dados enviados e logs

`twilio.messenger.ts:89` restringe a saída a celular brasileiro normalizado, código de seis dígitos e validade inteira de 1 a 60 minutos, antes do cofre e do transporte. O body em `:147` inclui apenas código, marca normalizada e validade. A marca perde diacríticos, caracteres não alfanuméricos, URLs/pontuação e controles, e é limitada a quarenta caracteres. Não leva nome do consumidor, slug, challengeId, metadata de pedido ou idempotencyKey. Essa normalização de cópia não muda o HMAC, prazo ou consumo do OTP local.

O catch em `twilio.messenger.ts:128` não loga erro bruto, corpo ou header Basic. No rejeitado, `:135` registra somente nome do evento e status HTTP. Respostas completas do provedor não entram no receipt: somente `provider='sms'` e Message SID em `:143`.

Os testes em `twilio.messenger.spec.ts:154` cobrem respostas que contêm telefone/código/segredo e garantem que esses dados não entram nos logs do adapter; o teste de timeout em `:184` confere o mesmo para exceção sensível. É coerente com minimizar o que o código local registra. Isso **não** significa que o provedor ou operadoras não recebam telefone/código: é a finalidade do envio e deve estar no aviso de privacidade.

**Limite específico de escopo:** a resolução do cofre acontece antes do catch de transporte. Sem ler o serviço de segredos e o filtro global, não certifico a redação de erros internos desse componente. Os arquivos lidos não imprimem o segredo resolvido; não encontrei um vazamento concreto a classificar.

## 4. Aceite, timeout e ausência de retry

`twilio.messenger.ts:119` contém uma chamada ao transport. Não há laço, retry, SDK com auto-retry ou reenvio após 429, 5xx, erro de leitura ou timeout. `twilio.messenger.spec.ts:175` e `:193` verificam uma única chamada nos casos correspondentes. O challengeId não é enviado como uma suposta deduplicação do provedor. Depois de um timeout, uma mensagem pode ter sido aceita; reenviar automaticamente duplicaria SMS e custo.

`twilio.messenger.ts:160` só retorna recibo para 2xx, JSON parseável, SID de Message no formato SM e status reconhecido de mensagem de saída. `failed`, corpo vazio/malformado, 4xx e 5xx não viram sucesso silencioso. `accepted/queued` são aceite do provedor; `sent/delivered` são outros estágios válidos. O adapter não declara entrega a partir de HTTP bem-sucedido. O [Message resource oficial](https://www.twilio.com/docs/messaging/api/message-resource) documenta esse endpoint e distingue aceite, fila e entrega.

Não há status callback novo, polling, consumo de código no provedor ou troca para Twilio Verify. O serviço OTP da loja continua dono do código. A documentação de [SMS trial](https://www.twilio.com/docs/usage/trials/try-out-sms) informa templates predefinidos e destinatários verificados; corpo personalizado só após sair dessas limitações. Logo, o body deste adapter está preparado para a conta adequada, sem fingir compatibilidade com trial atual.

## 5. Capability e DI

`messaging-provider.factory.ts:41` seleciona SMS explicitamente, e `messaging.module.ts:31` registra/injeta Twilio. O default continua noop; instanciar o adapter não resolve cofre nem dispara rede. A troca de seleção não ativa por si mesma a rota de login.

`config/env.schema.ts:316` adiciona apenas os quatro metadados opcionais. Ausência deles não impede o ambiente do perfil local. `config/release-capabilities.ts:408` ainda exige CAPTCHA ativo, canal real e referência de cofre; em `:419`, SMS também exige `smsTransportConfigured`. Esse helper em `:423` aplica as mesmas formas/xor que o adapter. `:677` inclui os metadados na leitura de ConfigService; não há a falha de validar uma chave que nunca chega ao resolvedor.

`release-capabilities.spec.ts:165` cobre SMS completo; `:180` cobre metadata ausente e capability false com issue nomeado. `twilio.messenger.spec.ts:99` cobre cada metadata inválida, mantendo capability false e impedindo acesso ao cofre/rede. `env.schema.spec.ts:16` cobre passagem dos identificadores e default noop; `:20` recusa caminho arbitrário e remetente WhatsApp.

A capability mede presença/forma e intenção, não entrega nem verificação do estado comercial trial/standard. Isso é um limite operacional, não motivo para adicionar código de trial inferido de SID. Manter `PUBLIC_CUSTOMER_LOGIN=false` até a prova do canal é a decisão atual e deve continuar explícita na execução.

## 6. Duas melhorias sugeridas e já confirmadas na fonte

1. **Abort durante o await do cofre — resolvido.** `twilio.messenger.ts:102` ganhou o segundo `throwIfAborted()` depois da resolução. O teste de cofre pendente→abort→resolve em `twilio.messenger.spec.ts:208` verifica ausência de chamada do transport. Confirmei as duas mudanças por releitura; elas eliminam inclusive a chamada de um transporte injetado que não respeitasse o sinal. Antes disso, o transporte nativo já recusava um signal abortado; foi melhoria da costura, não vazamento ou envio indevido comprovado.

2. **Matriz de receipt — ampliada.** `twilio.messenger.spec.ts:227` agora percorre todos os cinco status aceitos: accepted/queued/sending/sent/delivered. Em `:242`, failed/undelivered/canceled/unknown/ausente rejeitam, além dos malformed/HTTP negativos anteriores. Confirmei essas assertions por releitura. O decoder continua com allowlist explícita, portanto estados de agendamento/entrada não são aceitos. Não é necessário exigir somente HTTP 201 quando o contrato atual aceita um objeto Message válido em 2xx; o importante é não promover aceite a entrega.

Não recomendo retry automático, mudar o OTP para Verify, expor o segredo em env ou adicionar uma seleção implícita de WhatsApp como correção desses pontos.

## 7. Pagamento e conclusão de readiness

Nos arquivos/diffs examinados não há imports de pagamento, mudança de reserva, cobrança, SDK/3DS, idempotência de pedido, snapshot, locks financeiros ou recovery. A mudança é seleção de mensageria, adapter e pré-condições SMS. Essa conclusão vale para o escopo lido; o freeze independente deve continuar verde no commit completo.

O preparo local pode seguir com a suíte focada informada pelo autor e este parecer. A ativação posterior precisa da conta/remetente/chave próprios, referência do cofre, CAPTCHA pronto, aviso de privacidade e prova de envio/consumo sem dados sensíveis nos logs. Ajustes de Railway já autorizados pelo dono são executáveis quando houver readiness; este relatório não cria uma nova solicitação de consentimento. Até lá, perfil neste aparelho e checkout guest continuam, sem consulta privada por telefone.
