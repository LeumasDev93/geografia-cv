# geografia-cv

Regionalização de Cabo Verde (**ilha → concelho → freguesia → zona → lugar**) como pacote independente:
dados incluídos, pesquisa sem acentos e um middleware HTTP. **Sem dependências**, por isso pode ser usado
noutros projetos (APIs Node/Express/Fastify, Next.js, scripts, browser).

> Dados atuais: ilha de Santiago — 9 concelhos, 11 freguesias, 215 zonas, 2127 lugares (dump `dados/geografia.sql`).

## Níveis

| nível | chave | exemplo |
|---|---|---|
| 2 | `ilha` | Santiago (`2387`) |
| 3 | `concelho` | Praia (`238704`) |
| 4 | `freguesia` | N. S. da Graça (`238704001`) |
| 5 | `zona` | Palmarejo Grande |
| 6 | `lugar` | Achada Santo António |

## Em código

```ts
import { geografia } from "geografia-cv";

const g = geografia();
g.listar("concelho");                       // todos os concelhos
g.listar("zona", "238704");                 // zonas do concelho da Praia
g.filhos("238704");                         // filhos diretos (freguesias)
g.caminho("238704001001005");               // Santiago › Praia › … › Achada Santo António
g.acima("238704001001005", "concelho");     // { id: "238704", nome: "Praia", … }
g.pesquisar("sao lourenco", { nivel: "concelho" });
g.encontrar("ACHADA SANTO ANTONIO", { dentro: "238704" }); // liga um nome ao código oficial
```

## Como serviço HTTP

Rotas (todas `GET`, JSON, `Cache-Control` de 1 dia, CORS aberto):

```
/saude                → { estado: "ok", total }  (monitorização do Portal 360)
/niveis
/ilhas  /concelhos  /freguesias  /zonas  /lugares      ?dentro=<código>
/pesquisa?q=<texto>&nivel=zona,lugar&dentro=<código>&limite=20
/<código>            → o local com o caminho, o nº de filhos e a área (limites), se houver
/<código>/filhos     → filhos diretos
/perto?lat=&lng=&nivel=lugar,zona&raio=5000  → o local de um ponto (GPS), com o caminho e a distância
/geojson?nivel=concelho&dentro=<código>&geometria=auto|area|ponto  → GeoJSON para desenhar num mapa
```

**Mapa pronto**: `{prefixo}/mapa` (ex.: https://geografia-api.cidadelimpa.cv/geografia/mapa) mostra Cabo Verde com as
ilhas pintadas; clicar numa ilha mostra os concelhos, num concelho as zonas e os lugares (com pesquisa e ruas/satélite).
`/mapa#<código>` abre logo num local.

**Desenhar num mapa** (Leaflet): `L.geoJSON(await (await fetch("…/geografia/geojson?nivel=concelho")).json()).addTo(mapa)`.
Cada elemento traz `id`, `nome`, `nivel`, `precisao`, `ilha` e `concelho` nas propriedades.

Cada local pode ter **coordenadas**: `lat`, `lng` (ponto central) e `precisao`
(`oficial` = INE, `verificada` = marcada à mão no Portal 360, `aproximada` = OpenStreetMap).
O detalhe (`/<código>`) traz também a área (`limites`, GeoJSON) quando existe.
`/perto` devolve o local mais pequeno cuja área contém o ponto; senão o lugar ou zona mais próximo.

**Express / Connect / Node puro**

```ts
import express from "express";
import { middlewareGeografia } from "geografia-cv";
app.use(middlewareGeografia({ prefixo: "/geografia" }));
```

**Fastify** (é assim que a API do Cidade Limpa o usa, em `/api/v1/geografia`)

```ts
import { pluginFastifyGeografia } from "geografia-cv";
await app.register(pluginFastifyGeografia, { prefix: "/geografia" });
```

**Serviço autónomo**

```bash
npm install
npm run build
npm start            # PORT=4100 por omissão → http://localhost:4100/geografia/concelhos
```

## Base de dados (opcional)

Com `DATABASE_URL` (ex.: Neon), os dados vêm da tabela `geografia` — o mesmo formato do dump oficial —
e o serviço volta a lê-la a cada `RECARREGAR_MINUTOS` (por omissão 60), para as alterações aparecerem sem reiniciar.

```bash
cp .env.example .env        # e ponha o DATABASE_URL
npm run migrate             # cria a tabela e carrega dados/geografia.sql (se estiver vazia)
npm start                   # "… (dados da base de dados)"
```

- `npm run migrate` pode correr várias vezes: não duplica nem apaga.
- Cria também **vistas por nível**, com os nomes dos níveis de cima, para relatórios e consultas diretas:
  `vw_ilhas`, `vw_concelhos`, `vw_freguesias`, `vw_zonas`, `vw_lugares`
  (ex.: `SELECT nome, zona_nome, concelho_nome FROM vw_lugares WHERE concelho = '238704'`).
  Os dados continuam só na tabela `geografia`.
- `npm run migrate:substituir` apaga os dados da tabela e volta a carregar o dump (para atualizar a regionalização).
- Sem `DATABASE_URL`, usa os dados incluídos no pacote.

## Gestão (Portal 360)

Com base de dados e `CHAVE_ADMIN` definida, o Portal 360 gere a regionalização por estas rotas
(cabeçalho `Authorization: Bearer <CHAVE_ADMIN>`; chamar sempre a partir do servidor, nunca do browser):

```
GET    /geografia/admin/estado
POST   /geografia/admin/locais           { "nome": "Bairro Novo", "pai": "238704001001" }   (código gerado sozinho)
PATCH  /geografia/admin/locais/<código>  { "nome": "Novo nome" }
DELETE /geografia/admin/locais/<código>  (só sem locais por baixo)
POST   /geografia/admin/recarregar
GET    /geografia/admin/exportar          (tabela inteira)
POST   /geografia/admin/importar          { "linhas": [...], "modo": "atualizar" | "substituir", "simular": true }
PUT    /geografia/admin/locais/<código>/coordenadas   { "lat": 14.92, "lng": -23.52, "limites"?: GeoJSON, "precisao"?: "verificada" }
DELETE /geografia/admin/locais/<código>/coordenadas
POST   /geografia/admin/coordenadas/osm   { "dentro"?: "<código>", "lote"?: 8 }   → preenche pelo OpenStreetMap, aos poucos
```

**Coordenadas**: as colunas são criadas sozinhas na base. A importação aceita as colunas `lat`, `lng`
(ou `latitude`, `longitude`) e `precisao` (por omissão `oficial`); sem elas, as coordenadas existentes
mantêm-se, também ao substituir. O preenchimento pelo OpenStreetMap faz ilhas e concelhos primeiro (com a
área) e depois procura os lugares dentro do concelho; os que não encontra não voltam a ser tentados durante
30 dias. `NOMINATIM_URL` muda o servidor (por omissão o público, 1 pedido por segundo).

A importação valida tudo (códigos, níveis, nível de cima existente) e grava numa só transação: se uma linha estiver mal, nada é gravado.

As alterações aparecem logo nas leituras públicas (o serviço volta a ler a base depois de cada alteração).

## Monitorização (Portal 360)

Registe a aplicação no Portal 360 (código `geografia-cv`), gere a chave em Monitorização e defina:

```
PORTAL_URL=https://<portal-360>
PORTAL_APP_ID=geografia-cv
MONITOR_CHAVE=<chave gerada no portal>
```

O serviço envia ao portal os pedidos (rota, código, tempo) e obedece ao modo manutenção e aos endpoints
bloqueados configurados lá. O caminho de saúde é `/geografia/saude`. Sem estas variáveis, não monitoriza.

## Publicar

- **Vercel:** importar este repositório (o `vercel.json` já encaminha tudo para `api/index.js`).
  Fica em `https://<projeto>.vercel.app/geografia/...`.
- **Docker:** `docker build -t geografia-cv . && docker run -p 4100:4100 geografia-cv`.
- Variáveis: `DATABASE_URL` (opcional), `PORT` (servidor autónomo), `PREFIXO` (por omissão `/geografia`) `RECARREGAR_MINUTOS` e `CHAVE_ADMIN` (gestão).

## Usar noutro projeto

```bash
npm install github:LeumasDev93/geografia-cv
```

Ou consumir só por HTTP, apontando para o serviço publicado (é o que faz o Cidade Limpa, com `GEOGRAFIA_URL`).

## Swagger

- Documentação interativa: **`/geografia/docs`** (ex.: https://geografia-cv.vercel.app/geografia/docs) — dá para experimentar cada rota ("Try it out"). Só mostra as rotas públicas; a gestão (`/admin/...`) é só para o Portal 360.
- Especificação OpenAPI 3: **`/geografia/openapi.json`** (também em `docs/openapi.json`, para importar no Postman, Insomnia, etc.).

## Postman

Coleção com todas as rotas em `docs/geografia-cv.postman_collection.json` (Postman → Import). Mude a variável `base_url` para o endereço publicado.

## Atualizar os dados

Substitua `dados/geografia.sql` pelo dump novo (UTF-8 ou Latin-1, com `INSERT INTO geografia (...) VALUES (...)`) e corra:

```bash
npm run importar && npm run build
```

O script gera `src/dados.ts` (nomes em maiúsculas passam a "Achada Santo António").
Para outra fonte de dados, também pode criar `new Geografia(linhas)` com as suas linhas `[código, nome, nível, pai]`.
