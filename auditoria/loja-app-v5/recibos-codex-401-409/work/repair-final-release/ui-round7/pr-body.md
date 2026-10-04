A conta do cliente na loja pública aceita senhas a partir de cinco caracteres. Por exemplo, `abcde` passa no cadastro e `abcd` é recusada. Não há exigência de maiúsculas, números ou símbolos.

Cadastro, login, recuperação de senha e confirmação da senha atual usam a mesma contagem de caracteres na tela e na API, preservando o valor digitado. O marcador coordena a publicação das sete aplicações no mesmo commit.

Validação local: 25 testes de formulário React/DOM, 90 contratos públicos, 12 regressões da política interna e 44 integrações com PostgreSQL passaram. ESLint, typecheck, builds da loja/API e contrato de deploy passaram. Semgrep cobriu as oito fontes TypeScript sem achados; a varredura de segredos e os canários dos dois scanners passaram.
