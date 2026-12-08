/** Gestão (precisa de Postgres): TEST_DATABASE_URL=postgres://… npm test */
import { createServer, type Server } from "node:http";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { geografiaDaBase, middlewareGeografia } from "./index.js";

const url = process.env.TEST_DATABASE_URL;
const CHAVE = "chave-de-teste-muito-longa";

describe.skipIf(!url)("gestão (Portal 360)", () => {
  let srv: Server;
  let base = "";
  beforeAll(async () => {
    execFileSync("node", ["dist/migrar.js", "--substituir"], { env: { ...process.env, DATABASE_URL: url }, stdio: "ignore" });
    const fonte = geografiaDaBase(url!, 60);
    const mw = middlewareGeografia({ prefixo: "/geo", geografia: fonte, fonteBase: fonte, chaveAdmin: CHAVE });
    srv = createServer((q, r) => mw(q, r));
    await new Promise<void>((r) => srv.listen(0, r));
    base = `http://localhost:${(srv.address() as { port: number }).port}/geo`;
  });
  afterAll(() => srv?.close());
  const admin = (metodo: string, caminho: string, corpo?: unknown, chave = CHAVE) =>
    fetch(`${base}/admin${caminho}`, { method: metodo, headers: { authorization: `Bearer ${chave}`, "content-type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });

  it("exige a chave", async () => {
    expect((await admin("GET", "/estado", undefined, "errada")).status).toBe(401);
    const e = await (await admin("GET", "/estado")).json();
    expect(e).toMatchObject({ fonte: "base_de_dados", total: 2363 });
  });
  it("cria, renomeia e remove; as leituras públicas mudam logo", async () => {
    const r = await admin("POST", "/locais", { nome: "Bairro Novo", pai: "238704001001" });
    expect(r.status).toBe(201);
    const novo = await r.json();
    expect(novo).toMatchObject({ nome: "Bairro Novo", nivel: "lugar", pai: "238704001001" });
    expect(novo.id).toMatch(/^238704001001\d{3}$/);
    expect((await admin("POST", "/locais", { nome: "bairro novo", pai: "238704001001" })).status).toBe(409);
    expect((await (await fetch(`${base}/pesquisa?q=bairro%20novo`)).json())[0].id).toBe(novo.id);

    expect((await (await admin("PATCH", `/locais/${novo.id}`, { nome: "Bairro Renovado" })).json()).nome).toBe("Bairro Renovado");
    expect((await admin("DELETE", "/locais/238704")).status).toBe(409); // tem filhos
    expect((await admin("DELETE", `/locais/${novo.id}`)).status).toBe(200);
    expect((await fetch(`${base}/${novo.id}`)).status).toBe(404);
  });
  it("ilha nova em Cabo Verde (pai = 238), com código indicado ou gerado", async () => {
    const r = await admin("POST", "/locais", { nome: "Sal", pai: "238", id: "2384" });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ id: "2384", nome: "Sal", nivel: "ilha", pai: "238" });
    expect((await (await fetch(`${base}/ilhas`)).json()).map((i: { nome: string }) => i.nome)).toContain("Sal");
    expect((await admin("POST", "/locais", { nome: "sal", pai: "238" })).status).toBe(409);
    const g = await (await admin("POST", "/locais", { nome: "Ilha Teste", pai: "238" })).json();
    expect(g.id).toMatch(/^238\d$/);
    await admin("DELETE", `/locais/${g.id}`);
    await admin("DELETE", "/locais/2384");
  });
  it("importa: simula, valida, atualiza e substitui", async () => {
    const tabela = await (await admin("GET", "/exportar")).json();
    expect(tabela.length).toBe(2363);
    // Erros: pai inexistente e código com letras → nada é gravado.
    const mau = await admin("POST", "/importar", { linhas: [{ id: "23870499", nome: "X", nivel_detalhe: "4", concelho: "999999", ilha: "2387", pais: "238" }, { id: "abc", nome: "Y", nivel_detalhe: "5" }], simular: false });
    expect(mau.status).toBe(422);
    expect((await mau.json()).totalInvalidas).toBe(2);
    // Atualizar: um nome muda, um lugar novo, o resto igual.
    const linhas = tabela.map((l: Record<string, string>) => (l.id === "238704001001005" ? { ...l, nome: "ACHADA STO ANTONIO NOVO" } : l));
    linhas.push({ id: "238704001001999", nome: "Lugar Importado", pais: "238", ilha: "2387", concelho: "238704", freguesia: "238704001", zona: "238704001001", nivel_detalhe: "6" });
    const sim = await (await admin("POST", "/importar", { linhas, modo: "atualizar", simular: true })).json();
    expect(sim).toMatchObject({ novas: 1, atualizadas: 1, iguais: 2362, apagadas: 0, simulacao: true });
    expect((await fetch(`${base}/238704001001999`)).status).toBe(404); // simulação não grava
    const feito = await (await admin("POST", "/importar", { linhas, modo: "atualizar", simular: false })).json();
    expect(feito.totalAgora).toBe(2364);
    expect((await (await fetch(`${base}/238704001001005`)).json()).nome).toBe("Achada Sto Antonio Novo");
    // Substituir pela tabela original: apaga o lugar importado e repõe o nome.
    const rep = await (await admin("POST", "/importar", { linhas: tabela, modo: "substituir", simular: false })).json();
    expect(rep).toMatchObject({ apagadas: 1, atualizadas: 1, apagarTodas: 2364, gravadas: 2363, totalAgora: 2363 });
    // Substituir com um ficheiro pequeno: fica só o que vem nele.
    const so = await (await admin("POST", "/importar", { linhas: tabela.filter((l: { nivel_detalhe: string }) => Number(l.nivel_detalhe) <= 3), modo: "substituir", simular: false })).json();
    expect(so.totalAgora).toBe(10);
    await admin("POST", "/importar", { linhas: tabela, modo: "substituir", simular: false });
  });
  it("várias instâncias (Vercel): a alteração feita numa aparece nas outras", async () => {
    const outra = geografiaDaBase(url!, 60, 0); // verifica a versão em cada pedido
    expect((await outra()).obter("2387")?.nome).toBe("Santiago");
    const c = await (await admin("POST", "/locais", { nome: "Ilha Noutra Instancia", pai: "238" })).json();
    expect((await outra()).obter(c.id)?.nome).toBe("Ilha Noutra Instancia");
    await admin("DELETE", `/locais/${c.id}`);
    expect((await outra()).obter(c.id)).toBeNull();
    await (await outra.pool()).end();
  });
  it("concelho novo numa ilha ganha código de 2 dígitos", async () => {
    const c = await (await admin("POST", "/locais", { nome: "Concelho Teste", pai: "2387" })).json();
    expect(c.id).toMatch(/^2387\d{2}$/);
    expect(c.nivel).toBe("concelho");
    await admin("DELETE", `/locais/${c.id}`);
  });
  it("coordenadas: marcar, validar, apagar e /perto", async () => {
    const praia = { type: "Polygon", coordinates: [[[-23.6, 14.88], [-23.45, 14.88], [-23.45, 15.0], [-23.6, 15.0], [-23.6, 14.88]]] };
    expect((await admin("PUT", "/locais/238704/coordenadas", { limites: praia, precisao: "oficial" })).status).toBe(200);
    const r = await admin("PUT", "/locais/238704001001005/coordenadas", { lat: 14.922, lng: -23.522 });
    expect(await r.json()).toMatchObject({ lat: 14.922, lng: -23.522, precisao: "verificada" });
    // Trocadas (lng, lat) ou fora de Cabo Verde: recusadas
    expect((await admin("PUT", "/locais/238704001001005/coordenadas", { lat: -23.522, lng: 14.922 })).status).toBe(400);
    expect((await admin("PUT", "/locais/238704001001005/coordenadas", { lat: 14.9, lng: -23.5, limites: { type: "Point" } })).status).toBe(400);
    // Público: o ponto e o local do GPS
    expect(await (await fetch(`${base}/238704001001005`)).json()).toMatchObject({ lat: 14.922, precisao: "verificada" });
    const p = await (await fetch(`${base}/perto?lat=14.9221&lng=-23.5221`)).json();
    expect(p).toMatchObject({ id: "238704001001005", dentro: false });
    expect(p.caminho.map((l: { nivel: string }) => l.nivel)).toEqual(["ilha", "concelho", "freguesia", "zona", "lugar"]);
    const e = await (await admin("GET", "/estado")).json();
    expect(e.coordenadas).toMatchObject({ com: 2, porPrecisao: { oficial: 1, verificada: 1 } });
    // Importar com lat/lng (ex.: base do INE) e substituir sem coordenadas mantém as que existiam.
    const tabela = await (await admin("GET", "/exportar")).json();
    const comInE = tabela.map((l: Record<string, unknown>) => (l.id === "238704001001001" ? { ...l, lat: "14,915", lng: "-23,508" } : l));
    const imp = await (await admin("POST", "/importar", { linhas: comInE, modo: "atualizar", simular: false })).json();
    expect(imp).toMatchObject({ atualizadas: 1, comCoordenadas: 3 });
    expect(await (await fetch(`${base}/238704001001001`)).json()).toMatchObject({ lat: 14.915, lng: -23.508, precisao: "oficial" });
    const semCoords = tabela.map(({ lat: _a, lng: _b, precisao: _c, ...l }: Record<string, unknown>) => l);
    await admin("POST", "/importar", { linhas: semCoords, modo: "substituir", simular: false });
    expect((await (await fetch(`${base}/238704001001001`)).json()).lat).toBe(14.915);
    expect((await (await fetch(`${base}/238704`)).json()).limites?.type).toBe("Polygon");
    expect((await admin("DELETE", "/locais/238704001001005/coordenadas")).status).toBe(200);
    expect((await (await fetch(`${base}/238704001001005`)).json()).lat).toBeUndefined();
  });
  it("preenche pelo OpenStreetMap aos poucos (servidor falso)", async () => {
    const osm = createServer((q, r) => {
      const nome = new URL(q.url ?? "/", "http://x").searchParams.get("q") ?? "";
      r.setHeader("content-type", "application/json");
      r.end(JSON.stringify(nome.startsWith("Inexistente") ? [] : [{ lat: "14.95", lon: "-23.5" }]));
    });
    await new Promise<void>((ok) => osm.listen(0, ok));
    process.env.NOMINATIM_URL = `http://localhost:${(osm.address() as { port: number }).port}`;
    const r = await (await admin("POST", "/coordenadas/osm", { dentro: "238701001001", lote: 2 })).json();
    expect(r.preenchidos).toBe(2);
    expect(r.restam).toBeGreaterThan(0);
    const ja = r.feitos[0].id;
    expect(await (await fetch(`${base}/${ja}`)).json()).toMatchObject({ lat: 14.95, precisao: "aproximada" });
    // Não repete os que já têm coordenadas
    const r2 = await (await admin("POST", "/coordenadas/osm", { dentro: "238701001001", lote: 2 })).json();
    expect(r2.feitos.map((f: { id: string }) => f.id)).not.toContain(ja);
    osm.close();
    delete process.env.NOMINATIM_URL;
  }, 20_000);
});
