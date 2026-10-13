# Sinapse — verificação visual, 13/10/2026

Capturas locais do código real com dados sintéticos. Não são imagens de produção nem avaliação de respostas do modelo.

- `desktop-dark-response.png`: rota real `/app/ai`, fixture oficial de autenticação/API e resposta de chat sintética.
- `mascot-close-up.png`: recorte direto do Chromium em escala 2×. Animação pausada em 500 ms apenas para enquadrar os olhos abertos.
- `report.json`: matriz claro/escuro, desktop/celular, sete estados, olhar seguindo o mouse, movimento reduzido/modo leve, ausência de estouro horizontal do documento nos quatro casos de chat e envio correto das perguntas de continuação. Resultado `PASS`.

Em celular foi montado o `BrainChat` real num showroom externo: a rota operacional mantém seu bloqueio de viewport. Nenhum acesso de produção ou chamada Claude foi necessário. Este ensaio trata da apresentação e interação; não comprova deploy, latência ou qualidade das respostas do modelo.

O harness e as capturas complementares foram preservados em `/workspace/sinapse-visual-20261013` (`server.mjs`, `capture.mjs`, `preview.tsx`, `preview.html`). Com Node 22.23.3 e Chromium, iniciar `node server.mjs`, depois `node capture.mjs final`. O relatório registra hashes do harness e dos componentes.
