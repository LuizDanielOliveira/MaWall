# Contrato Focus NFe para NFC-e (lido em 15/10/2026, doc.focusnfe.com.br)

Bases: produção https://api.focusnfe.com.br/v2 · homologação https://homologacao.focusnfe.com.br/v2
Auth: HTTP Basic, usuário = token, senha vazia. O token de emissão é o DA EMPRESA (gerado no cadastro). A conta tem um "Token Master" para cadastrar empresas pela API (doc "como cadastrar uma empresa"); a página de autenticação não detalha.

## Empresa
POST /v2/empresas (dry_run=1 simula). Campos: nome, nome_fantasia, cnpj, inscricao_estadual (int), regime_tributario (1,2,3,4), logradouro, numero (<=60), complemento, bairro, municipio, uf, cep (int), email, telefone, enviar_email_destinatario, discrimina_impostos, habilita_nfce, arquivo_certificado_base64, senha_certificado, csc_nfce_producao, id_token_nfce_producao, csc_nfce_homologacao, id_token_nfce_homologacao, proximo_numero_nfce_producao/homologacao (texto), serie_nfce_producao/homologacao (padrão 1).
Resposta: id, token_producao, token_homologacao (vazios nos exemplos), codigo_municipio só na resposta. 422 = certificado vencido ou de outro CNPJ.
Atualizar: atualizar_empresa.md; consultar: consultar_empresa_por_id.md.

## Emitir
POST /v2/nfce?ref=<ref> (síncrono). Query opcional: completa=0|1, forma_emissao=offline (contingência: exige numero, serie, codigo_unico).
Obrigatórios: cnpj_emitente, data_emissao (com fuso, até 5 min do agora), presenca_comprador, modalidade_frete, local_destino, natureza_operacao (padrão "VENDA AO CONSUMIDOR"), items, formas_pagamento.
Opcionais: nome_destinatario, cpf_destinatario, cnpj_destinatario, indicador_inscricao_estadual_destinatario, informacoes_adicionais_contribuinte, numero, serie, codigo_unico.
Item obrigatórios: numero_item, codigo_ncm, codigo_produto, descricao, quantidade_comercial, quantidade_tributavel, cfop, valor_unitario_comercial, valor_unitario_tributavel, valor_bruto, unidade_comercial, unidade_tributavel, icms_origem, icms_situacao_tributaria. Opcionais: valor_desconto, valor_total_tributos. (PIS/COFINS/CEST/IBS-CBS: nomes A CONFIRMAR na prova do fim; o guia de tributos cita icms_modalidade_base_calculo, icms_base_calculo, icms_aliquota, icms_valor para CST 00.)
Pagamento: forma_pagamento, valor_pagamento; opcionais tipo_integracao, nome_credenciadora (doc cita cnpj_credenciadora), bandeira_operadora, numero_autorizacao. valor_troco não documentado na página.
Numeração automática (a API define numero/serie se não vierem).
Resposta 201: cnpj_emitente, ref, status (autorizado | erro_autorizacao; denegado/processando não listados), status_sefaz, mensagem_sefaz, chave_nfe, numero, serie, caminho_xml_nota_fiscal, caminho_danfe (.html), qrcode_url, url_consulta_nf, contingencia_offline, contingencia_offline_efetivada.
Erros: 400, 401, 403, 415, 422 com {codigo, mensagem, erros?}.

## Cancelar
DELETE /v2/nfce/{ref} com {"justificativa": 15..255 chars}. Síncrono, até 30 min. Resposta: status cancelado|erro_cancelamento, status_sefaz, mensagem_sefaz, caminho_xml_cancelamento, numero_protocolo. 422 nfe_nao_autorizada / already_processed; 404 nfce_nao_encontrada.

## Consultar
GET /v2/nfce/{ref}?completa=1 (consultar_nfce.md — campos a confirmar).

## Webhooks
POST /v2/hooks {event, url, cnpj?, authorization?, authorization_header?}. Eventos de NFC-e: só nfce_contingencia e nfce_consulta_automatica (emissão normal é síncrona). Reenvio com backoff por até 48 h. Corpo do disparo não documentado na página.

## E-mail
enviar_nfce_email.md: até 10 e-mails por requisição, em segundo plano.
