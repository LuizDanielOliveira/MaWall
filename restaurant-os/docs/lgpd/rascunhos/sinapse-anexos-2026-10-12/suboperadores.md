# Rascunho — suboperadores: leitura de anexos pela Anthropic

Proposta pendente de aprovação do dono; não altera o registro vigente.

| Suboperadora | Finalidade proposta | Dados transmitidos | Persistência MaWall |
| --- | --- | --- | --- |
| Anthropic | Extração de documentos e análise de qualidade/layout na Sinapse | Bytes da foto ou PDF em chamada autenticada à API; podem conter dados pessoais presentes no documento | Somente extração estruturada redigida, sem bytes ou nome de arquivo |

A implementação envia mídia inline e não usa a Files API nem buckets públicos.
Os bytes existem apenas durante o pedido no servidor. Essa escolha descreve a
retenção da MaWall, sem inferir a retenção contratual da Anthropic. Confirmar
DPA, transferências internacionais, localização de tratamento e prazos vigentes
na conta antes de ativar. Permissão `settings.manage`, aviso no compositor,
limites de volume e teto diário restringem a funcionalidade.
