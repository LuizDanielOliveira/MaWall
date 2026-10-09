# Portal do entregador por link (`COURIER_LINK`) — decisão do dono, 09/10/2026

## O que foi decidido

`COURIER_LINK` fica **ligado em produção**. A decisão foi dada pelo dono na
sessão de 09/10/2026, depois de informado de que a capacidade já estava `true`
nos cinco serviços de backend e de que o perfil beta dizia `false` sem nenhuma
decisão registrada para ligar.

`COURIER_LINK` nunca esteve em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`: não é
parede de certificação, e o próprio catálogo diz que ligar "e decisao do dono"
(`services/api/src/config/release-capabilities.ts`, comentário da chave). O que
faltava era o registro. Este arquivo é ele.

## O estado no momento da decisão

| Fato                    | Estado                                                                                                                                             | Fonte                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Valor em produção       | `true` em `intelligent-charm` (API) e nos quatro workers                                                                                           | [leitura de 26/09](./evidence/owner-reports-2026-09-26-sessao-local.md), item A6; a API já estava `true` em 22/09 (snapshot) |
| Perfil beta e manifesto | `"false"` até esta decisão                                                                                                                         | `scripts/lib/release-candidate.mjs`, `rel-00-beta-candidate.json`                                                            |
| Quem lê a capacidade    | só a API: as três rotas do link (`delivery.controller.ts`, `@RequireReleaseCapability('COURIER_LINK')`) e o portal anônimo `/public/v1/run/:token` | código                                                                                                                       |
| Dependência             | resolve `false` sem `DELIVERY_ENABLED`; o pré-deploy recusa `COURIER_LINK=true` sem ele (`DELIVERY_ENABLED_REQUIRED`)                              | `release-capabilities.ts`                                                                                                    |

Como o valor é igual nos cinco, a checagem de frota (`/health/fleet`,
`capability-drift`) não acusa nada nesta chave.

## O que a capacidade liga

- O operador com `delivery.dispatch` manda ao entregador um link **pessoal**
  (`<origem pública>/pedir/e/<token>`), normalmente por WhatsApp; com
  `delivery.view` vê o estado do link; com `delivery.courier.manage` revoga.
- O portador do link vê só a corrida dele (nome, endereço e telefone apenas das
  paradas ativas, forma de pagamento e quanto receber) e relata "Cheguei",
  "Entreguei" e "Voltei", e a posição se ele optar.
- O link vive 30 dias por atividade (`COURIER_LINK_TTL_MS`), é renovado a cada
  envio sem trocar o token e pode ser revogado. Token inexistente, vencido e
  revogado recebem o mesmo 404. Só o SHA-256 do token vai para o banco.

O inventário de dados pessoais descreve tudo isso em
`docs/lgpd-inventario-dados-pessoais.md` (D-12).

## Os riscos aceitos, nomeados

1. **O link é uma credencial que circula em WhatsApp.** Quem tiver o link vê a
   corrida ativa daquele entregador (nome, endereço e telefone do cliente das
   paradas ativas). O freio por pessoa é revogar o link; o freio global é a
   capacidade.
2. **"Cheguei" sai da casa.** Num pedido de canal (iFood), tocar "Cheguei" no
   link faz o restaurante avisar o canal de que o entregador chegou
   (`REPORT_ARRIVED_AT_DESTINATION`). Nenhum outro relato do portal sai da casa.
3. **O relato não é baixa.** "Entreguei" e "Voltei" gravam carimbos do
   entregador; `deliveredAt`, `settledAt` e `returnedAt` continuam do operador.

## Freio e reversão

- **Freio rápido:** `COURIER_LINK=false` nos cinco serviços (API e quatro
  workers), na mesma alteração, com deploy. As três rotas e o portal somem com
  404 antes de o token ser lido; nenhum dado é apagado e os links voltam a
  valer se a capacidade for religada dentro do prazo. Por desenho, isso não
  invalida a evidência de release: a chave está em
  `BETA_PROFILE_CANARY_REVERSIBLE` com `"false"`.
- **Volta definitiva:** o perfil beta volta a `"false"` (perfil, manifesto e
  template REL-01) com novo registro do dono.
- **Puxe o freio se:** um link vazar para quem não é o entregador; um relato
  do portal virar baixa sem o operador; ou um "Cheguei" sair para o canal num
  pedido que não é daquele entregador.

## O que NÃO afrouxou junto

- `COURIER_LINK` continua nascendo `false` (`safeDefault`): ausência de env
  nunca liga o portal.
- Continua dependente de `DELIVERY_ENABLED`, no runtime e no pré-deploy.
- As três autoridades do link continuam separadas (mandar, ver, revogar).
- Nada aqui mexe em `PUBLIC_DELIVERY`, no pagamento na porta ou na baixa.

## Passos operacionais

1. Nenhuma troca na Railway: o valor decidido é o que já está nos cinco.
   Conferir apenas que `DELIVERY_ENABLED=true` também está nos cinco.
2. Perfil beta, manifesto e template REL-01 passam a declarar `"true"`, com o
   freio `"false"` em `BETA_PROFILE_CANARY_REVERSIBLE` (09/10/2026).
3. Fecha com a leitura da frota (`/api/health/fleet`) sem `capability-drift`,
   publicada a versão que contém a checagem.

## Desfecho

_Pendente — registrar a leitura da frota com data._
