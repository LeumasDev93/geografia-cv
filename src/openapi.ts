/** Especificação OpenAPI 3 (Swagger) da middleware e a página Swagger UI. */
const nivel = { type: "string", enum: ["pais", "ilha", "concelho", "freguesia", "zona", "lugar"] };
const Local = {
  type: "object",
  required: ["id", "nome", "nivel", "pai"],
  properties: {
    id: { type: "string", example: "238704", description: "Código oficial" },
    nome: { type: "string", example: "Praia" },
    nivel: { ...nivel, example: "concelho" },
    pai: { type: "string", nullable: true, example: "2387", description: "Código do nível de cima (ilha: 238 = Cabo Verde)" },
    lat: { type: "number", example: 14.9177, description: "Latitude do ponto central (só quando já tem coordenadas)" },
    lng: { type: "number", example: -23.5092, description: "Longitude do ponto central" },
    precisao: { type: "string", enum: ["oficial", "verificada", "aproximada"], description: "oficial (INE), verificada (marcada à mão) ou aproximada (OpenStreetMap)" },
  },
};
const lista = { description: "Lista de locais", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Local" } } } } };
const erro = (d: string) => ({ description: d, content: { "application/json": { schema: { $ref: "#/components/schemas/Erro" } } } });
const dentro = { name: "dentro", in: "query", required: false, schema: { type: "string", pattern: "^[0-9]{1,20}$" }, description: "Código de um local de cima (ex.: 238704 = Praia)", example: "238704" };
const codigo = { name: "codigo", in: "path", required: true, schema: { type: "string", pattern: "^[0-9]{1,20}$" }, example: "238704" };
const porNivel = (plural: string, n: string, exemplo?: string) => ({
  get: {
    tags: ["Listas"],
    summary: `${plural[0]!.toUpperCase()}${plural.slice(1)}`,
    description: `Todos os locais de nível **${n}**, opcionalmente só dentro de um local de cima.`,
    parameters: [{ ...dentro, ...(exemplo ? { example: exemplo } : {}) }],
    responses: { 200: lista, 400: erro("Código inválido em `dentro`") },
  },
});

export function especificacao(prefixo: string) {
  return {
    openapi: "3.0.3",
    info: {
      title: "geografia-cv — Regionalização de Cabo Verde",
      version: "1.0.0",
      description:
        "Middleware com a regionalização oficial (ilha → concelho → freguesia → zona → lugar).\n\n" +
        "- As leituras são **públicas** (GET, JSON, CORS aberto, cache de 5 min).\n" +
        "- Pesquisa sem acentos e sem maiúsculas.\n" +
        `- **Mapa**: [${prefixo}/mapa](${prefixo}/mapa) mostra a regionalização no mapa (usa \`/geojson\`).`,
    },
    servers: [{ url: prefixo || "/", description: "Este servidor" }],
    tags: [
      { name: "Listas", description: "Locais por nível" },
      { name: "Locais", description: "Um local pelo código" },
      { name: "Pesquisa" },
      { name: "Coordenadas", description: "Do ponto (GPS) para o local" },
      { name: "Serviço", description: "Saúde e níveis" },
    ],
    paths: {
      "/saude": {
        get: {
          tags: ["Serviço"],
          summary: "Saúde (monitorização)",
          responses: {
            200: { description: "A funcionar", content: { "application/json": { schema: { type: "object", properties: { estado: { type: "string", example: "ok" }, total: { type: "integer", example: 2363 } } } } } },
            503: erro("Sem dados"),
          },
        },
      },
      "/niveis": {
        get: {
          tags: ["Serviço"],
          summary: "Níveis da regionalização",
          responses: {
            200: {
              description: "Os 6 níveis",
              content: { "application/json": { schema: { type: "array", items: { type: "object", properties: { chave: nivel, nivel: { type: "integer" }, rotulo: { type: "string" } } } } } },
            },
          },
        },
      },
      "/ilhas": porNivel("ilhas", "ilha", "238"),
      "/concelhos": porNivel("concelhos", "concelho", "2387"),
      "/freguesias": porNivel("freguesias", "freguesia"),
      "/zonas": porNivel("zonas", "zona"),
      "/lugares": porNivel("lugares", "lugar", "238704001001"),
      "/pesquisa": {
        get: {
          tags: ["Pesquisa"],
          summary: "Pesquisar por nome",
          description: "Primeiro os que começam pelo texto, depois os que o contêm.",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string", minLength: 2, maxLength: 80 }, example: "palmarejo" },
            { name: "nivel", in: "query", required: false, schema: { type: "string" }, description: "Um ou vários níveis separados por vírgula", example: "zona,lugar" },
            dentro,
            { name: "limite", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
          ],
          responses: { 200: lista, 400: erro("Texto curto ou parâmetros inválidos") },
        },
      },
      "/geojson": {
        get: {
          tags: ["Coordenadas"],
          summary: "GeoJSON para desenhar num mapa",
          description:
            "Uma `FeatureCollection` com um elemento por local que já tem coordenadas: a área (Polygon/MultiPolygon) ou o ponto. " +
            "Pronto para Leaflet (`L.geoJSON`), MapLibre, QGIS ou geojson.io. `total` e `semCoordenadas` dizem quantos ficaram de fora.",
          parameters: [
            { name: "nivel", in: "query", required: false, schema: { type: "string", default: "concelho" }, description: "Um ou vários níveis, separados por vírgula", example: "concelho" },
            dentro,
            { name: "geometria", in: "query", required: false, schema: { type: "string", enum: ["auto", "area", "ponto"], default: "auto" }, description: "auto = área se houver, senão o ponto" },
          ],
          responses: {
            200: {
              description: "FeatureCollection",
              content: {
                "application/geo+json": {
                  schema: {
                    type: "object",
                    properties: {
                      type: { type: "string", example: "FeatureCollection" },
                      features: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            type: { type: "string", example: "Feature" },
                            id: { type: "string", example: "238704" },
                            geometry: { type: "object", description: "Polygon, MultiPolygon ou Point ([lng, lat])" },
                            properties: {
                              type: "object",
                              properties: { id: { type: "string" }, nome: { type: "string" }, nivel, precisao: { type: "string", nullable: true }, ilha: { type: "string", nullable: true }, concelho: { type: "string", nullable: true } },
                            },
                          },
                        },
                      },
                      total: { type: "integer" },
                      semCoordenadas: { type: "integer" },
                    },
                  },
                },
              },
            },
            400: erro("Nível ou geometria inválidos"),
          },
        },
      },
      "/perto": {
        get: {
          tags: ["Coordenadas"],
          summary: "O local de um ponto (GPS)",
          description:
            "O local mais pequeno cuja área contém o ponto; senão, o lugar ou zona com coordenadas mais próximo (até `raio` metros). " +
            "Devolve o local com o caminho completo (ilha › concelho › … ), a distância e se o ponto está dentro da área.",
          parameters: [
            { name: "lat", in: "query", required: true, schema: { type: "number" }, example: 14.9177 },
            { name: "lng", in: "query", required: true, schema: { type: "number" }, example: -23.5092 },
            { name: "nivel", in: "query", required: false, schema: { type: "string", default: "lugar,zona" }, description: "Níveis a procurar, separados por vírgula" },
            { name: "raio", in: "query", required: false, schema: { type: "integer", minimum: 50, maximum: 50000, default: 5000 }, description: "Distância máxima em metros" },
          ],
          responses: {
            200: {
              description: "O local",
              content: {
                "application/json": {
                  schema: {
                    allOf: [
                      { $ref: "#/components/schemas/LocalDetalhado" },
                      { type: "object", properties: { distancia_m: { type: "integer", example: 120 }, dentro: { type: "boolean", description: "O ponto está dentro da área do local" } } },
                    ],
                  },
                },
              },
            },
            400: erro("lat/lng em falta ou inválidas"),
            404: erro("Nenhum local com coordenadas perto"),
          },
        },
      },
      "/{codigo}": {
        get: {
          tags: ["Locais"],
          summary: "Um local, com o caminho completo",
          parameters: [codigo],
          responses: {
            200: { description: "O local", content: { "application/json": { schema: { $ref: "#/components/schemas/LocalDetalhado" } } } },
            404: erro("Não encontrado"),
          },
        },
      },
      "/{codigo}/filhos": {
        get: { tags: ["Locais"], summary: "Filhos diretos", parameters: [codigo], responses: { 200: lista, 404: erro("Não encontrado") } },
      },
    },
    components: {
      schemas: {
        Local,
        LocalDetalhado: {
          allOf: [
            { $ref: "#/components/schemas/Local" },
            {
              type: "object",
              properties: {
                caminho: { type: "array", items: { $ref: "#/components/schemas/Local" } },
                filhos: { type: "integer", example: 1 },
                limites: { type: "object", nullable: true, description: "Área do local em GeoJSON (Polygon ou MultiPolygon), quando existe" },
              },
            },
          ],
        },
        Erro: { type: "object", properties: { erro: { type: "string" } } },
      },
    },
  };
}

/** Página Swagger UI (scripts do jsDelivr). */
export function paginaSwagger(urlEspecificacao: string) {
  return `<!doctype html>
<html lang="pt"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>geografia-cv · API</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui.css">
<style>body{margin:0}.topbar{display:none}</style></head>
<body><div id="swagger"></div>
<script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
<script>window.ui = SwaggerUIBundle({ url: ${JSON.stringify(urlEspecificacao)}, dom_id: "#swagger", deepLinking: true, docExpansion: "list", defaultModelsExpandDepth: -1 });</script>
</body></html>`;
}
