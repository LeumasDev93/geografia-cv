import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { Geografia, dentroDe, geografia, middlewareGeografia, normalizar, responder } from "./index.js";

const g = geografia();

describe("núcleo", () => {
  it("carrega a hierarquia de Santiago", () => {
    expect(g.total).toBeGreaterThan(2300);
    expect(g.listar("concelho").map((c) => c.nome)).toContain("Praia");
    expect(g.listar("concelho", "2387")).toHaveLength(9);
  });
  it("caminho e antepassados", () => {
    const l = g.encontrar("ACHADA SANTO ANTONIO", { nivel: "lugar", dentro: "238704" })!;
    expect(l.nome).toBe("Achada Santo António");
    expect(g.caminho(l.id).map((x) => x.nivel)).toEqual(["ilha", "concelho", "freguesia", "zona", "lugar"]);
    expect(g.acima(l.id, "concelho")?.nome).toBe("Praia");
  });
  it("pesquisa sem acentos e por partes", () => {
    expect(normalizar("São Lourenço dos Órgãos")).toBe("sao lourenco orgaos");
    expect(g.pesquisar("sao lourenco", { nivel: "concelho" })[0]?.nome).toBe("São Lourenço dos Órgãos");
    const r = g.pesquisar("palmarejo", { dentro: "238704" });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => g.acima(x.id, "concelho")?.id === "238704")).toBe(true);
  });
  it("descendentes por nível", () => {
    const zonasPraia = g.listar("zona", "238704");
    expect(zonasPraia.length).toBeGreaterThan(5);
    expect(zonasPraia.every((z) => z.nivel === "zona")).toBe(true);
  });
});

describe("http", () => {
  it("responder", () => {
    expect(responder("/concelhos", { dentro: "2387" }).corpo).toHaveLength(9);
    expect(responder("/238704").corpo).toMatchObject({ nome: "Praia", nivel: "concelho" });
    expect(responder("/238704/filhos").status).toBe(200);
    expect(responder("/999").status).toBe(404);
    expect(responder("/saude")).toMatchObject({ status: 200, corpo: { estado: "ok" } });
    expect(responder("/pesquisa", { q: "a" }).status).toBe(400);
    expect(responder("/concelhos", { dentro: "x;drop" }).status).toBe(400);
  });
  it("middleware em Node puro (passa o resto ao next)", async () => {
    const mw = middlewareGeografia({ prefixo: "/geo" });
    const srv = createServer((req, res) => mw(req, res, () => res.writeHead(418).end()));
    await new Promise<void>((r) => srv.listen(0, r));
    const porta = (srv.address() as { port: number }).port;
    const r = await fetch(`http://localhost:${porta}/geo/pesquisa?q=praia&nivel=concelho`);
    expect(r.headers.get("cache-control")).toContain("max-age");
    expect((await r.json())[0].nome).toBe("Praia");
    expect((await fetch(`http://localhost:${porta}/outra`)).status).toBe(418);
    const spec = await (await fetch(`http://localhost:${porta}/geo/openapi.json`)).json();
    expect(spec.openapi).toBe("3.0.3");
    expect(spec.servers[0].url).toBe("/geo");
    expect((await fetch(`http://localhost:${porta}/geo/docs`)).headers.get("content-type")).toContain("text/html");
    srv.close();
  });
});

describe("coordenadas", () => {
  // Praia com área (quadrado), dois lugares com ponto e um sem coordenadas.
  const area = { type: "Polygon" as const, coordinates: [[[-23.6, 14.88], [-23.45, 14.88], [-23.45, 15.0], [-23.6, 15.0], [-23.6, 14.88]]] };
  const gc = new Geografia([
    ["2387", "Santiago", 2, "238"],
    ["238704", "Praia", 3, "2387", { lat: 14.93, lng: -23.51, precisao: "oficial", limites: area }],
    ["238704001", "N. S. da Graça", 4, "238704"],
    ["238704001001", "Cidade da Praia", 5, "238704001"],
    ["238704001001001", "Plateau", 6, "238704001001", { lat: 14.9155, lng: -23.5085, precisao: "verificada" }],
    ["238704001001002", "Achada Santo António", 6, "238704001001", { lat: 14.922, lng: -23.522, precisao: "aproximada" }],
    ["238704001001003", "Sem Ponto", 6, "238704001001"],
  ]);
  it("o lugar mais próximo do ponto, com o caminho e a distância", () => {
    const r = gc.perto(14.916, -23.509)!;
    expect(r.local.nome).toBe("Plateau");
    expect(r.distanciaM).toBeLessThan(100);
    expect(gc.caminho(r.local.id).map((l) => l.nome)).toEqual(["Santiago", "Praia", "N. S. da Graça", "Cidade da Praia", "Plateau"]);
  });
  it("longe de todos os lugares mas dentro do concelho: o concelho; fora de tudo: nada", () => {
    expect(gc.perto(14.99, -23.46, { raioM: 1000 })?.local.nome).toBe("Praia");
    expect(gc.perto(16.88, -24.98)).toBeNull();
  });
  it("detalhe com a área e contagem por precisão", () => {
    expect(gc.detalhe("238704")?.limites?.type).toBe("Polygon");
    expect(gc.obter("238704001001001")).toMatchObject({ lat: 14.9155, lng: -23.5085, precisao: "verificada" });
    expect(gc.obter("238704001001003")?.lat).toBeUndefined();
    expect(gc.coordenadas()).toEqual({ com: 3, sem: 4, porPrecisao: { oficial: 1, verificada: 1, aproximada: 1 } });
  });
  it("rota /perto", () => {
    expect(responder("/perto", { lat: "14.916", lng: "-23.509" }, gc)).toMatchObject({ status: 200, corpo: { nome: "Plateau", dentro: false } });
    expect(responder("/perto", { lat: "x" }, gc).status).toBe(400);
    expect(responder("/perto", { lat: "16.88", lng: "-24.98" }, gc).status).toBe(404);
  });
  it("dentroDe com buraco", () => {
    const comBuraco = { type: "Polygon" as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
    expect(dentroDe(comBuraco, 2, 2)).toBe(true);
    expect(dentroDe(comBuraco, 5, 5)).toBe(false);
    expect(dentroDe(comBuraco, 20, 20)).toBe(false);
  });
  it("GeoJSON: áreas e pontos prontos para o mapa", () => {
    const c = gc.geojson({ niveis: ["concelho"] });
    expect(c).toMatchObject({ type: "FeatureCollection", total: 1, semCoordenadas: 0 });
    expect(c.features[0]).toMatchObject({ id: "238704", geometry: { type: "Polygon" }, properties: { nome: "Praia", ilha: "Santiago", precisao: "oficial" } });
    const l = gc.geojson({ niveis: ["lugar"], dentro: "238704" });
    expect(l.total).toBe(3);
    expect(l.semCoordenadas).toBe(1);
    expect(l.features.map((f) => f.geometry)).toContainEqual({ type: "Point", coordinates: [-23.5085, 14.9155] });
    // Só pontos (o concelho também tem ponto) e só áreas
    expect(gc.geojson({ niveis: ["concelho"], geometria: "ponto" }).features[0]!.geometry.type).toBe("Point");
    expect(gc.geojson({ niveis: ["lugar"], geometria: "area" }).features).toHaveLength(0);
    const r = responder("/geojson", { nivel: "lugar,concelho" }, gc);
    expect(r).toMatchObject({ status: 200, tipo: "application/geo+json; charset=utf-8" });
    expect(responder("/geojson", { nivel: "pais" }, gc).status).toBe(400);
    expect(responder("/geojson", { geometria: "x" }, gc).status).toBe(400);
  });
  it("página do mapa em {prefixo}/mapa", async () => {
    const mw = middlewareGeografia({ prefixo: "/geo", geografia: gc });
    const srv = createServer((q, r) => mw(q, r));
    await new Promise<void>((ok) => srv.listen(0, ok));
    const r = await fetch(`http://localhost:${(srv.address() as { port: number }).port}/geo/mapa`);
    expect(r.headers.get("content-type")).toContain("text/html");
    const html = await r.text();
    expect(html).toContain('var BASE = "/geo";');
    expect(html).toContain("leaflet@1.9.4");
    srv.close();
  });
});
