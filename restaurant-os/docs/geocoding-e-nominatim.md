# Geocoding: quem resolve endereço no sistema

Existem **dois** caminhos que transformam endereço em coordenada, e eles não são
o mesmo código:

| Caminho | Quem usa | Provedores |
|---|---|---|
| `public-store/public-geocoding.service.ts` | Link público (cliente final) | CEP (ViaCEP) + Mapbox v6 + GPS + pino |
| `delivery/geocoding-provider.ts` | Cotação do balcão (autenticada) | Mapbox v6 → Nominatim |

O link público **não usa Nominatim**. Ele resolve a estrutura do endereço pelo
CEP e a coordenada pelo Mapbox. Se você estiver decidindo sobre Nominatim
pensando no link público, está olhando para o lugar errado.

## Por que o balcão é uma cadeia, e não uma escolha

`GeocodingProvider` tenta Mapbox primeiro e cai para Nominatim. A razão não é
preferência por provedor: **uma cotação que falha porque um serviço caiu é pior
que uma cotação um pouco menos precisa**, porque o operador está com o cliente
no telefone esperando um valor.

Os dois caminhos usam o mesmo endpoint da Mapbox de propósito. O balcão e o link
cotando pontos diferentes para a mesma casa seria pior que qualquer imprecisão
isolada.

## Configuração

```
# Token de SERVIDOR. Compra geocoding, rota e área de entrega.
# NÃO restrinja por URL — restrição de URL quebra chamada de servidor com 403,
# e o erro é silencioso.
MAPBOX_TOKEN=sk....

# Token do NAVEGADOR, para o mapa. Este SIM deve ser restrito por URL.
MAPBOX_PUBLIC_TOKEN=pk....

# Reserva. Vazio = servidor público do OpenStreetMap (ver limites abaixo).
NOMINATIM_URL=
```

## As três formas de ter Nominatim

### 1. Não ter (recomendado para começar)

Com `MAPBOX_TOKEN` configurado, o Mapbox responde e a reserva quase nunca é
acionada. O tráfego residual no servidor público do OSM é aceitável.

**Quando isso deixa de bastar:** se os logs mostrarem `Nominatim falhou` ou
`Mapbox geocoding respondeu 4xx` com frequência, a reserva virou o caminho
principal — e aí vale configurar uma URL.

### 2. Nominatim hospedado por terceiro

Serviços como LocationIQ e Geocode.earth vendem Nominatim gerenciado com SLA.
Basta apontar `NOMINATIM_URL` para o endpoint deles. Zero infraestrutura.

### 3. Self-host

Vale quando o volume justifica ou quando os dados não podem sair da sua
infraestrutura.

```yaml
# docker-compose.yml — recorte do Brasil, não do planeta
services:
  nominatim:
    image: mediagis/nominatim:4.4
    environment:
      # Extract do Brasil (~1,5 GB). O planeta inteiro passa de 70 GB e leva
      # dias para importar — não faça isso sem necessidade.
      PBF_URL: https://download.geofabrik.de/south-america/brazil-latest.osm.pbf
      REPLICATION_URL: https://download.geofabrik.de/south-america/brazil-updates/
      IMPORT_WIKIPEDIA: false
      NOMINATIM_PASSWORD: troque-isto
    volumes:
      - nominatim-data:/var/lib/postgresql/16/main
    ports:
      - "8080:8080"
    shm_size: 1gb

volumes:
  nominatim-data:
```

Depois: `NOMINATIM_URL=http://nominatim:8080`.

**O que esperar da importação inicial:**

- ~1,5 GB de download, ~60 GB de disco no fim;
- 8 GB de RAM é o mínimo confortável;
- **várias horas** rodando — não é um `docker compose up` e pronto;
- `shm_size` precisa ser explícito, senão o PostgreSQL de dentro do contêiner
  falha no meio da importação com um erro que não diz isso.

No Railway isso exige um volume persistente e um serviço dedicado. É mais um
componente com estado para você manter atualizado e incluir no backup — pese
isso contra a opção 2.

## Diagnóstico

`GeocodingProvider` registra em nível `debug` a diferença entre os dois modos de
falha, que é a informação que importa:

- `Mapbox geocoding respondeu 403` → credencial errada, quase sempre um token
  `pk.` restrito por URL usado no servidor. **Não** é endereço inexistente.
- `Mapbox geocoding falhou (...)` → rede ou timeout.
- `Nominatim falhou (...)` → a reserva também caiu; a cotação vai degradar.

Uma cotação que devolve `null` nos dois faz o cálculo cair para distância em
linha reta, e isso é marcado em `PublicOrderTicket.deliveryFeeEstimated` para o
operador ver antes de aceitar.
