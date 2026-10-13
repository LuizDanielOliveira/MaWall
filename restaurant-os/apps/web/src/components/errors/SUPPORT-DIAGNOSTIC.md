# Recibo mínimo para suporte (OP-03)

`SafeErrorBoundary` oferece **Revisar diagnóstico** depois de uma falha capturada. A ação produz uma prévia local; **Copiar diagnóstico** copia exatamente essa prévia. Nenhum envio, ticket, sessão de suporte ou impersonação é criado. Falha de geração ou clipboard não dispara retry nem altera uma operação financeira.

O recibo `mawall-support-v1` contém apenas SHA do build (ou `local`), classe de rota, superfície conhecida, fingerprint, código de erro aprovado, referência de request truncada, instante da captura/exportação, frescor, rede na exportação, classe de plataforma e orientação de triagem/resolução. Plataforma vem do user-agent reduzido a uma categoria e não certifica aparelho/SO. A rede é o estado informado pelo navegador; não comprova alcance do backend.

Mensagens, stack, payload, query/hash da URL, tenant/branch, cliente, telefone, carrinho, conversa, senha, token e código MFA são excluídos. IDs de tentativa/recibo não são capturados. `requestId` só entra se tiver formato opaco aprovado e apenas como `request:…` mais oito caracteres finais; isso ajuda correlação parcial, não autoriza acesso nem identifica uma operação de forma única. Um código que apenas parece técnico não basta: precisa pertencer à lista explícita. Nomes arbitrários de erro/superfície/segmento de rota viram classes genéricas, sem copiar slugs que possam conter dados pessoais.

O horário da falha é capturado uma vez; revisar atualiza somente o instante da exportação/rede. Depois de 15 minutos o recibo avisa que a evidência é antiga. Instante futuro/inválido não é anunciado como recente. A prévia é texto selecionável e acessível por teclado; o usuário escolhe onde compartilhar.

A triagem separa acesso, integração, UI e **revisão de pagamento**. Esta última é conservadora para telas financeiras e códigos aprovados: consultar a tentativa existente e confirmar o resultado no servidor; nunca criar outra cobrança para testar recuperação. O código não decide o resultado financeiro. A resolução pede abertura da mesma tela e confirmação do estado existente, sem novo efeito externo automático.

Validação local: testes de estrutura/redação, vazamento por slug/getter/erro/URL, versões, frescor, rede, triagem e clipboard; fallback React/idioma real em Chromium com 390/1280px, prévia antes da cópia, cópia igual e falha de clipboard não bloqueante. A prova usa erro/clipboard sintéticos e não implica atendimento real, pagamento, integração ou aparelho homologado. Os artefatos ficam em `artifacts/agency-evolution/support`.
