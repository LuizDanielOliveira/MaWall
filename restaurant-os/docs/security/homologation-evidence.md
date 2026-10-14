# Evidência externa de chaves, acesso, rede e bucket (EVO-11)

O harness local valida integridade e completude de recibos de homologação. **Não consulta provedores, descobre credenciais, rotaciona chaves, altera ACL, muda rede, grava objetos nem modifica lifecycle.** Nenhuma configuração real é inferida do código. Sem os recibos externos, a proposta continua pendente de homologação.

```powershell
node scripts/check-security-homologation.mjs --template
node scripts/check-security-homologation.mjs --evidence caminho/recibo.json
node --test scripts/security-homologation.test.mjs
```

O template tem oito controles pendentes. Preencha somente após observar o ambiente de **homologação**, com SHA do release, fingerprint SHA-256 da identidade estável do ambiente/recurso e a função do responsável. O fingerprint evita imprimir conta, projeto, bucket ou hostname; não é autenticação do responsável. Guarde o mapeamento e os arquivos originais no diretório restrito de evidências. Não registre valores de chaves, tokens, cookies, plaintext de segredos, corpos de anexos ou dados pessoais.

Cada controle observado exige `source`, `observedAt` UTC, `facts` com exatamente os campos previstos e `evidence: {file, sha256}`. O arquivo deve estar dentro do mesmo diretório do recibo, inclusive após resolução de symlinks, e ter no máximo 2 MiB. O harness calcula seu hash, mas não imprime seu conteúdo. O recibo tem no máximo 64 KiB. Recibos de produção, campos inesperados, paths fora do bundle e hashes divergentes são rejeitados. Observações futuras ou com mais de 24 horas precisam ser renovadas; para lifecycle, o horário refere-se à leitura final da observação, e o arquivo original preserva toda a linha do tempo.

`recorded` significa que os fatos declarados atendem à política e os arquivos conferem. Mesmo um bundle completo devolve `independentlyHomologated: false`: hashes não autenticam origem cloud e declarações booleanas não são prova independente. O responsável precisa conferir a proveniência e o recurso no painel/API antes de assinar o recibo externo. `reviewerRole` é apenas rótulo de responsabilidade, sem efeito de autorização. O CLI retorna 0 para evidência completa/consistente e 1 para falta ou falha; esse 0 nunca é gate de deploy.

## O que observar e guardar

| Controle | Evidência necessária |
| --- | --- |
| Custódia de chave | Export do plano de controle com identidade de serviço, restrição de leitura, separação por propósito e proteção dos logs; somente metadados, sem material de chave |
| Rotação | Recibo já existente de rotação autorizada, versão corrente, política da versão anterior e conferência sem plaintext; não executar rotação por este harness |
| Acesso ao bucket | `r2.dev` desabilitado, zero domínios públicos ligados diretamente ao bucket, Worker como única leitura pública e credencial limitada ao bucket/ações necessários |
| Rede privada | Export dos serviços/ambiente confirmando banco/Redis sem acesso público e revisão das identidades, ingresso e saída; uma URL privada no fonte não prova que o endpoint público foi desativado |
| Política de lifecycle | Regra habilitada para `pending/`, expiração em um dia, identidade do bucket e revisão de regras conflitantes; não aplicar uma regra global que remova objetos confirmados |
| Acesso em runtime | Recibo de leitura de objeto pendente **sabidamente existente**, negativa também no acesso direto/cache e controle positivo de objeto confirmado; 404 em chave aleatória não prova isolamento |
| Lifecycle em runtime | Canário de homologação previamente criado em ensaio autorizado, existência anterior e remoção posterior à janela da política, com controle de autenticação e atraso registrado; este harness só lê o recibo |
| Content-Length no R2 | Recibo do ensaio previamente autorizado: tamanho exato aceito, maior e menor rejeitados pelo R2 real e objeto sem confirmação não público. Assinatura HMAC local/Miniflare/HEAD não satisfaz este controle |

Uma inspeção read-only da Cloudflare pode obter os metadados de [acesso r2.dev](https://developers.cloudflare.com/api/resources/r2/subresources/buckets/subresources/domains/subresources/managed/methods/list/), domínios customizados e política de lifecycle. O operador deve selecionar explicitamente o recurso de homologação e usar escopo mínimo; o harness não recebe nem lê essa credencial. Desabilitar r2.dev por si só não demonstra que os outros caminhos públicos estão fechados.

O código atual de `services/api/src/secrets/secrets.module.ts` injeta `EnvMasterKeyProvider`: uma porta com contrato de chave versionada existe, mas isso **não comprova um KMS cloud ativo**. A custódia efetiva da variável, a autorização de leitura e a rotação precisam de evidência do ambiente. Não confundir esse cofre da aplicação com a [criptografia de armazenamento do R2](https://developers.cloudflare.com/r2/reference/data-security/), cujas chaves padrão são geridas pela Cloudflare.

A [documentação de lifecycle do R2](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) informa processamento assíncrono: a remoção costuma ocorrer dentro de 24 horas após a expiração e pode demorar mais conforme o volume. Regra de um dia não significa exclusão precisamente 24 horas após o upload. O monitor da aplicação é a defesa operacional; lifecycle é a proteção adicional para pendências órfãs. Registre o atraso real, não transforme a documentação numa medição do bucket.

Para preparar os testes futuros, separe objetos sintéticos de homologação, nomes sem PII e uma quantidade/tamanho limitada aprovada. Ensaios que criam objetos, exercem PUT com tamanho divergente, rotacionam chaves ou mudam regras são ações externas adicionais; não são executados pelo validador local. Os arquivos `services/api/src/media/UPLOAD-SECURITY.md` e `docs/secrets-master-key-rotation.md` trazem as condições específicas de mídia e rotação.

Os testes do harness usam somente arquivos sintéticos, incluem rejeição de evidência stale/cross-environment, travessia de caminho, hash divergente, fatos de tipo incorreto e saída de erro sem dados privados. Eles validam a ferramenta, não o ambiente externo.
