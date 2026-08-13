# Diário de incidentes

Crie um arquivo a partir de `incident-template.md` para cada incidente ou drill.
O nome usa apenas data e ID opaco, por exemplo
`2026-08-12-INC-2026-0001.md`. Nunca coloque restaurante, pessoa, telefone,
e-mail, pedido, URL com token ou segredo no nome ou no documento.

O diário é evidência operacional, não chat livre. Registre fatos observados,
horários UTC, decisões, responsável, evidência sanitizada e o que ainda é
desconhecido. Não copie payload, stack, SQL, screenshot com PII ou credencial.

Para OBS-01, um drill só é aprovado quando o arquivo de evidência passa por
`node scripts/observability-drill.mjs verify <arquivo.json>` e uma pessoa
confirma que recebeu, entendeu, reconheceu e viu a recuperação de cada alerta.
O registro exige ainda o papel humano que reconheceu e o alvo do escalonamento;
as referências são opacas e sanitizadas, nunca links autenticados.
O verificador nunca inventa essa confirmação.
