# Checklist 38.4 — abertura diária do piloto

Fonte: auditoria exaustiva 2026-08-11, §38.4. Executado **todo dia de
operação**, antes de a loja abrir. Dez minutos de rotina; qualquer item
reprovado segura a abertura ou liga o kill switch correspondente — a loja não
abre "para ver se passa".

Data: `____________`  Operador: `________________`

## Plataforma

- [ ] **Release esperado** — o SHA no ar é o aprovado ontem:
  `pnpm release:smoke --env production --base-url <vitrine> --api-url <api>
  --expected-sha <sha-aprovado>`; divergência sem release registrado é
  incidente, não curiosidade.
- [ ] **API/worker/fleet saudáveis** — `/health/ready` e `/health/fleet`
  verdes, todos os processos no mesmo commit.
- [ ] **Backup recente (<25h)** — último manifest `COMMITTED` no R2 com menos
  de 25 horas e watchdog sem alerta (`docs/runbooks/backup-r2.md`); em dúvida,
  `pnpm backup:verify --manifest <id>` numa estação confiável.
- [ ] **Storage/DB/Redis saudáveis** — checks de dependência do
  `/health/ready`; nenhum alerta ativo na Central Operacional.

## Loja

- [ ] **Caixa/turno** — caixa aberto do dia, com fundo conferido e turno
  atribuído ao operador presente.
- [ ] **Horário/pausa da loja** — horário de funcionamento e pausas do dia
  corretos no admin (é o que a vitrine pública exibe).
- [ ] **Catálogo/preços/modificadores** — cardápio do dia conferido: itens
  86'd desativados, preços e grupos de modificadores corretos.
- [ ] **Métodos de pagamento** — somente os métodos aceitos hoje habilitados;
  métodos com problema (ex.: máquina quebrada) desligados agora, não "avisando
  o cliente depois".
- [ ] **Impressora/KDS/rede local** — comanda de teste impressa e visível no
  KDS; rede local do salão funcionando.
- [ ] **Link real em aparelho móvel** — abrir o link público da loja num
  celular real (rede móvel, não o Wi-Fi do escritório) e navegar até o
  carrinho; identidade e preços corretos.

## Vigilância e saída de emergência

- [ ] **Synthetic recente** — última execução do `synthetic-monitor` de hoje e
  VERDE (`docs/runbooks/synthetic-monitor.md`).
- [ ] **Suporte/kill switches disponíveis** — canal de suporte ativo e os kill
  switches acessíveis **agora** pelo operador: flags do perfil beta
  (`PUBLIC_STOREFRONT`, `PUBLIC_PICKUP`, ...) e pausa da loja; quem abre o dia
  sabe desligar a loja em menos de um minuto.
