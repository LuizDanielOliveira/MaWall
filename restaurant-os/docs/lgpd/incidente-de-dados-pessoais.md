# Incidente com dado pessoal — quem faz o quê, e em quanto tempo

> Procedimento de 25/09/2026. Ele complementa a
> [resposta a incidentes](../resposta-a-incidentes.md), que cuida da parte
> técnica (conter, diagnosticar, recuperar). Aqui fica a parte de **pessoas e
> prazos** que a LGPD e a Resolução CD/ANPD nº 15/2024 cobram. Prazos legais a
> confirmar com o jurídico.

## Responsáveis, com nome

| Papel                                          | Quem                                                    | Substituto                           |
| ---------------------------------------------- | ------------------------------------------------------- | ------------------------------------ |
| Encarregado de dados e comandante do incidente | Luiz Daniel Oliveira                                    | `[preencher: substituto, se houver]` |
| Canal por onde chegam avisos e pedidos         | mawalltecnologia@gmail.com (lido pelo dono; 25/09/2026) | o mesmo                              |

Nas ausências, quem cobre é o substituto. Enquanto não houver um, o comandante
deixa registrado quem responde por ele.

## O que conta como incidente

Qualquer acesso, vazamento, perda ou alteração **não autorizada** de dado
pessoal. Alguns exemplos:

- um restaurante vê dado de outro;
- credencial ou token exposto;
- backup ou arquivo exportado fora do lugar;
- link público mostrando pedido de terceiro;
- parceiro (iFood, Mercado Pago) avisando de problema do lado dele que alcança
  os nossos dados.

A dúvida conta como incidente até ser descartada, com registro.

## Linha do tempo

| Quando                          | O quê                                                                                                                                                                                                                                                    | Quem                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Na hora**                     | Conter pela menor mudança reversível: revogar sessão ou segredo, pausar a integração, desligar a chave do recurso. Preservar logs.                                                                                                                       | comandante                         |
| **Até 24 h**                    | Avaliar: quais restaurantes, quais titulares, quais dados, desde quando, se houve exposição de fato. Abrir o registro do incidente.                                                                                                                      | comandante                         |
| **Até 24 h após confirmar**     | **Avisar cada restaurante afetado**, que é o controlador (contrato de operador, cláusula 9), com o [modelo abaixo](#modelo-de-aviso-ao-restaurante).                                                                                                     | comandante                         |
| **Até 3 dias úteis após saber** | O **restaurante** comunica a ANPD e os titulares quando houver risco ou dano relevante (art. 48 e Resolução 15/2024). O MaWall entrega as informações técnicas. Para dado em que o MaWall é o controlador (contas de usuário), quem comunica é o MaWall. | restaurante, com o apoio do MaWall |
| **Depois**                      | Corrigir a causa, rodar a revisão sem culpa e registrar a ação preventiva com dono e prazo.                                                                                                                                                              | comandante                         |

Para agente de tratamento de pequeno porte, a Resolução CD/ANPD nº 2/2022
prevê prazos em dobro em algumas obrigações. Enquanto o jurídico não
confirmar como isso se aplica, **usamos o prazo simples**.

## Registro do incidente

Todo incidente, inclusive o descartado, ganha um registro com:

- data e hora (UTC) de detecção, confirmação e contenção;
- descrição, causa e sistemas envolvidos;
- restaurantes, titulares e categorias de dado;
- medidas tomadas e riscos;
- quem foi avisado e quando (restaurante, ANPD, titulares);
- motivo de qualquer atraso.

Guardar o registro por pelo menos **5 anos**.

## Modelo de aviso ao restaurante

```text
Assunto: [MaWall] Incidente de segurança com dados do seu restaurante

O que aconteceu: <descrição curta, sem jargão>
Quando: detectado em <data/hora>, confirmado em <data/hora>, contido em <data/hora>
Dados envolvidos: <categorias: ex. nome e telefone de clientes do link de pedidos>
Titulares: <quantos, ou estimativa>
O que já fizemos: <contenção e correção>
Riscos para os titulares: <o que pode acontecer>
O que você precisa decidir: a comunicação à ANPD e aos titulares, em até 3 dias úteis
O que entregamos para isso: <anexos técnicos>
Contato: Luiz Daniel Oliveira, <canal de privacidade>, <telefone>
Próxima atualização: <data/hora>
```

## Tabletop

Exercício de 30 minutos, antes do primeiro restaurante real e depois a cada
semestre. Cenário sugerido: um token de integração do iFood aparece num
print. O exercício responde a quatro perguntas:

1. O que se revoga primeiro, e onde?
2. Quais restaurantes e titulares podem ter sido alcançados?
3. Quem avisa quem, até quando, com qual texto?
4. O que fica registrado?

Anote o tempo de cada resposta e o que faltou. O resultado vira ação com dono
e prazo.
