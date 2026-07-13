# Baseline operacional LGPD — MaWall

> Estado: baseline técnico para piloto; requer validação do responsável de
> privacidade/jurídico antes de produção. Retenções abaixo são hipóteses de
> produto e devem respeitar obrigações trabalhistas, fiscais e contratuais.

## Responsabilidade

| Papel | Responsabilidade inicial |
| --- | --- |
| Restaurante cliente | controlador dos dados de clientes, equipe e operação |
| MaWall | operador conforme contrato e controlador dos próprios dados de conta/segurança |
| Owner de privacidade | aprova inventário, pedidos de titular e retenção |
| Owner de segurança | incidente, acesso privilegiado e evidências técnicas |
| Produto/IA | minimização, evals e proibição de PII desnecessária em prompts |

Nenhum piloto começa sem controlador, canal de contato, DPA, subprocessadores
e responsável por incidente definidos nominalmente.

## Inventário inicial

| Categoria | Campos observados | Finalidade | Acesso | Retenção inicial proposta |
| --- | --- | --- | --- | --- |
| conta/equipe | nome, e-mail, cargo, filial, status, login | autenticação e operação | owner/admin; suporte sob impersonação | vínculo + prazo jurídico validado |
| autenticação | hash de senha, refresh hash, authVersion, IP em auditoria | acesso, revogação, antifraude | auth/security | token até expirar/revogar; evento de segurança 180 dias |
| cliente | nome, telefone, e-mail, nascimento, preferências, consentimento | atendimento, reserva e relacionamento | operação autorizada | 24 meses após última interação, sujeito a validação |
| notas de cliente | texto livre e autor | continuidade de atendimento | operação restrita | revisar necessidade; no máximo ciclo do cliente |
| reserva/espera | nome, telefone, horário, tamanho, observações | prestar atendimento | recepção/gerência | 12 meses após encerramento |
| entregador | nome, telefone, veículo, placa, documento, notas | gestão da entrega e acerto | delivery/financeiro autorizados | vínculo + prazo legal/contratual |
| delivery | cliente, telefone, endereço, coordenadas, itens, valor, rota e prova | entrega, suporte e reconciliação | delivery/financeiro | endereço/coordenada exatos por 90 dias; histórico minimizado depois |
| financeiro | conta, pagamento, caixa, divergência e ator | cobrança, reconciliação e obrigação fiscal | financeiro/owner | prazo fiscal/contábil validado; não apagar por pedido genérico |
| auditoria | ator, entidade, antes/depois, metadata | segurança e responsabilização | security/owner | 5 anos como hipótese; minimizar payload |
| IA bruta | prompt, input, output, erro, modelo, custo | diagnóstico e avaliação | AI/security restritos | 30 dias, salvo incidente/legal hold |
| decisão IA | evidência, recomendação, feedback, execução e outcome | produto, segurança e melhoria | operação/AI autorizados | 180 dias; pseudonimizar para análise longa |
| telemetria | correlation id, rota, latência, erro, tenant/filial | confiabilidade e incidente | engineering/security | 30–90 dias conforme granularidade |

## Regras de minimização

1. Nunca enviar senha, refresh token, documento de entregador, endereço completo,
   telefone ou e-mail ao LLM.
2. Prompts usam IDs opacos, região/faixa e fatos agregados sempre que possível.
3. Telemetria usa allowlist de atributos; body, cookie, authorization e query
   sensível são proibidos.
4. Campo de texto livre é tratado como potencialmente sensível e malicioso.
5. Dados de outro tenant jamais entram em benchmark identificável.
6. Exportações administrativas recebem motivo, expiração e auditoria.
7. Localização precisa deixa o storage quente após cumprir entrega/suporte.

## Fluxo de direitos do titular

```text
receber → autenticar solicitante → localizar por tenant → classificar pedido
       → validar retenção obrigatória → exportar/corrigir/anonimizar
       → revisão de segundo responsável → responder → auditar
```

Checklist por solicitação:

- protocolo, controlador e prazo;
- prova proporcional de identidade;
- sistemas/tabelas/localizações consultados;
- registros sujeitos a obrigação de retenção;
- ação realizada ou fundamento da negativa;
- arquivo de exportação criptografado e com expiração;
- aprovação e data de resposta;
- exclusão do artefato temporário.

## Subprocessadores a confirmar

- hosting, banco, Redis e storage;
- Anthropic/model provider;
- Mapbox, Nominatim e OSRM conforme configuração;
- observabilidade/error tracking;
- e-mail/SMS/WhatsApp, se adicionados;
- PDV/fiscal e marketplaces integrados.

Para cada um registrar contrato/DPA, finalidade, dados, região, subprocessadores,
retenção, exclusão, segurança e canal de incidente.

## Incidente de dados

1. Conter: revogar sessão/segredo, desligar integração/action key e preservar logs.
2. Classificar: tenants, titulares, categorias, volume, período e exposição.
3. Erradicar: corrigir vetor, rotacionar credenciais e validar isolamento.
4. Recuperar: restore/replay controlado, monitoramento e aprovação de retorno.
5. Comunicar: controlador, responsável jurídico e ANPD/titulares quando aplicável.
6. Aprender: postmortem sem culpa, ação preventiva, owner e prazo.

Severidade crítica inclui cross-tenant, credencial privilegiada, dados financeiros,
documento de entregador, localização em massa ou ferramenta da IA exfiltrando PII.

## Gate LGPD para shadow pilot

- [ ] DPA e política de privacidade aprovados;
- [ ] inventário validado por produto, segurança e jurídico;
- [ ] acesso por papel testado;
- [ ] prompts/telemetria inspecionados sem PII desnecessária;
- [ ] subprocessadores e regiões documentados;
- [ ] retenção codificada ou backlog com data anterior ao assist pilot;
- [ ] exportação e anonimização ensaiadas em dados sintéticos;
- [ ] playbook de incidente executado em tabletop;
- [ ] contato do controlador e do MaWall publicado;
- [ ] backup/restore e legal hold definidos.

## Backlog técnico originado

| ID | Entrega |
| --- | --- |
| PRIV-002 | catálogo de classificação por campo e lint de telemetria |
| PRIV-003 | redactor central para prompts/logs/erros |
| PRIV-004 | jobs de retenção idempotentes com dry-run e relatório |
| PRIV-005 | console de busca/exportação/anonimização por titular |
| PRIV-006 | acesso temporário a PII com motivo e step-up |
| PRIV-007 | registro versionado de subprocessadores/DPA |
| PRIV-008 | tabletop e métricas de resposta a incidente |

### Atualização técnica PRIV-004 — Onda 2

O executor, legal hold e archive criptografado foram implementados na política
`2026-07-13.v1`; consulte [retencao-particionamento.md](./retencao-particionamento.md).
O modo padrão é dry-run, purge exige opt-in + confirmação escopada e as classes
de auditoria, Event Store e decisão IA permanecem archive-only. O item continua
aberto para aprovação jurídica, KMS/storage imutável, agendamento e restore
automatizado específico por recurso.
