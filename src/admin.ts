/**
 * Gestão da regionalização (para o Portal 360): criar, renomear e remover locais na tabela `geografia`.
 * Só funciona com base de dados (DATABASE_URL) e com a chave CHAVE_ADMIN no cabeçalho
 * `Authorization: Bearer <chave>`. Nunca exponha a chave no browser: chame a partir do servidor.
 *
 *   GET    {prefixo}/admin/estado
 *   POST   {prefixo}/admin/locais            { nome, pai, id? }   → cria um filho de `pai` (ilha nova: pai = "238")
 *   PATCH  {prefixo}/admin/locais/<código>   { nome }
 *   DELETE {prefixo}/admin/locais/<código>                         → só sem filhos
 *   POST   {prefixo}/admin/recarregar
 *   GET    {prefixo}/admin/exportar                           → todas as linhas da tabela (formato do dump)
 *   POST   {prefixo}/admin/importar          { linhas, modo: "atualizar" | "substituir", simular }
 *   PUT    {prefixo}/admin/locais/<código>/coordenadas  { lat, lng, limites?, precisao? }  (DELETE apaga)
 *   POST   {prefixo}/admin/coordenadas/osm   { dentro?, lote?, forcar? }  → preenche pelo OpenStreetMap, aos poucos
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { NIVEIS, caixaDe, normalizar, type Geografia, type Limites, type NomeNivel, type Precisao } from "./nucleo.js";
import { marcarAlteracao, transacao, type FonteBase } from "./bd.js";
import type { Resposta } from "./http.js";

const COLUNA: Record<number, string> = { 1: "pais", 2: "ilha", 3: "concelho", 4: "freguesia", 5: "zona" };
/** Quantos dígitos o código ganha em cada nível (ilha 2387 → concelho 238704 → freguesia 238704001 …). */
const DIGITOS: Record<number, number> = { 2: 1, 3: 2, 4: 3, 5: 3, 6: 3 };

const igual = (a: string, b: string) => {
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(a), h(b));
};
const erro = (status: number, mensagem: string): Resposta => ({ status, corpo: { erro: mensagem } });

export async function responderAdmin(
  metodo: string,
  caminho: string,
  corpo: unknown,
  autorizacao: string | undefined,
  opcoes: { chave?: string; fonte?: FonteBase },
): Promise<Resposta> {
  if (!opcoes.chave) return erro(503, "Gestão desligada: defina CHAVE_ADMIN no serviço");
  const dada = (autorizacao ?? "").replace(/^Bearer\s+/i, "");
  if (!dada || !igual(dada, opcoes.chave)) return erro(401, "Chave de gestão inválida");
  const fonte = opcoes.fonte;
  if (!fonte) return erro(409, "A gestão precisa de base de dados (DATABASE_URL)");

  const partes = caminho.split("?")[0]!.split("/").filter(Boolean).map(decodeURIComponent);
  const g = await fonte();
  const pool = await fonte.pool();
  const b = (corpo ?? {}) as Record<string, unknown>;

  if (metodo === "GET" && partes[0] === "estado") {
    const porNivel = Object.fromEntries(Object.keys(NIVEIS).map((n) => [n, g.listar(n as NomeNivel).length]));
    return { status: 200, corpo: { fonte: "base_de_dados", total: g.total, porNivel, coordenadas: g.coordenadas(), carregadaEm: fonte.carregadaEm() } };
  }
  if (metodo === "POST" && partes[0] === "coordenadas" && partes[1] === "osm") return preencherPeloOsm(b, g, pool, fonte);
  if (partes[0] === "locais" && partes[2] === "coordenadas" && partes.length === 3) return coordenadas(metodo, partes[1]!, b, g, pool, fonte);
  if (metodo === "POST" && partes[0] === "recarregar") {
    const n = await fonte.alterado();
    return { status: 200, corpo: { total: n.total, carregadaEm: fonte.carregadaEm() } };
  }

  if (metodo === "GET" && partes[0] === "exportar") {
    const { rows } = await pool.query("SELECT id, nome, pais, ilha, concelho, freguesia, zona, nome_norm, nivel_detalhe, lat, lng, precisao FROM geografia ORDER BY nivel_detalhe, id");
    return { status: 200, corpo: rows };
  }
  if (metodo === "POST" && partes[0] === "importar") return importar(b, pool, fonte);

  if (partes[0] !== "locais") return erro(404, "Rota não encontrada");
  const nome = typeof b.nome === "string" ? b.nome.replace(/\s+/g, " ").trim() : "";
  if ((metodo === "POST" || metodo === "PATCH") && (nome.length < 2 || nome.length > 120)) return erro(400, "O nome tem de ter entre 2 e 120 letras");
  const nomeBd = nome.toLocaleUpperCase("pt");

  // Criar um filho
  if (metodo === "POST" && partes.length === 1) {
    // O país não é uma linha da tabela: uma ilha nova tem como "pai" o código do país (ex.: 238 = Cabo Verde).
    const paisId = typeof b.pai === "string" && /^[0-9]{1,5}$/.test(b.pai) && !g.obter(b.pai) && (g.listar("ilha").some((i) => i.pai === b.pai) || b.pai === "238") ? b.pai : null;
    const pai = paisId ? { id: paisId, nome: "Cabo Verde", nivel: "pais" as const, pai: null } : typeof b.pai === "string" ? g.obter(b.pai) : null;
    if (!pai) return erro(400, "Indique o local de cima (pai) com um código existente");
    const nivelPai = NIVEIS[pai.nivel];
    const nivel = nivelPai + 1;
    if (nivel > 6) return erro(400, "Um lugar não pode ter locais por baixo");
    const irmaos = paisId ? g.listar("ilha").filter((i) => i.pai === paisId) : g.filhos(pai.id);
    if (irmaos.some((l) => normalizar(l.nome) === normalizar(nome))) return erro(409, `Já existe «${nome}» em ${pai.nome}`);
    let id = typeof b.id === "string" && b.id.trim() ? b.id.trim() : "";
    if (id) {
      if (!/^[0-9]{2,20}$/.test(id)) return erro(400, "O código só pode ter algarismos");
      if (g.obter(id)) return erro(409, "Já existe um local com esse código");
    } else {
      // Próximo número livre por baixo do pai (ex.: 238704 → 238704002).
      const d = DIGITOS[nivel]!;
      const usados = irmaos.map((l) => l.id).filter((x) => x.startsWith(pai.id) && x.length === pai.id.length + d).map((x) => Number(x.slice(pai.id.length)));
      let n = usados.length ? Math.max(...usados) + 1 : 1;
      while (g.obter(pai.id + String(n).padStart(d, "0"))) n++;
      if (String(n).length > d) return erro(409, "Não há mais códigos livres neste nível; indique o código (id)");
      id = pai.id + String(n).padStart(d, "0");
    }
    // Colunas de cima: copiadas do caminho do pai.
    const cols: Record<string, string | null> = { pais: null, ilha: null, concelho: null, freguesia: null, zona: null };
    if (!paisId) for (const l of g.caminho(pai.id)) cols[COLUNA[NIVEIS[l.nivel]]!] = l.id;
    if (nivel === 2) cols.pais = pai.id;
    if (!cols.pais) cols.pais = g.caminho(pai.id)[0]?.pai ?? null;
    await pool.query(
      `INSERT INTO geografia (id, nome, pais, ilha, concelho, freguesia, zona, nome_norm, nivel_detalhe) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, nomeBd, cols.pais, cols.ilha, cols.concelho, cols.freguesia, cols.zona, normalizar(nome).toUpperCase(), String(nivel)],
    );
    const nova = await fonte.alterado();
    return { status: 201, corpo: nova.detalhe(id) };
  }

  const id = partes[1];
  if (!id || partes.length !== 2) return erro(404, "Rota não encontrada");
  const local = g.obter(id);
  if (!local) return erro(404, "Local não encontrado");

  if (metodo === "PATCH") {
    const irmaos = local.pai ? g.filhos(local.pai) : [];
    if (irmaos.some((l) => l.id !== id && normalizar(l.nome) === normalizar(nome))) return erro(409, `Já existe «${nome}» no mesmo sítio`);
    await pool.query("UPDATE geografia SET nome = $2, nome_norm = $3 WHERE id = $1", [id, nomeBd, normalizar(nome).toUpperCase()]);
    const nova = await fonte.alterado();
    return { status: 200, corpo: nova.detalhe(id) };
  }
  if (metodo === "DELETE") {
    const filhos = g.filhos(id).length;
    if (filhos) return erro(409, `${local.nome} tem ${filhos} local(is) por baixo: remova-os primeiro`);
    await pool.query("DELETE FROM geografia WHERE id = $1", [id]);
    await fonte.alterado();
    return { status: 200, corpo: { ok: true } };
  }
  return erro(405, "Método não suportado");
}

/** Lê o corpo JSON de um pedido Node (até 8 MB: a importação envia a tabela inteira). */
export async function lerCorpo(req: AsyncIterable<Buffer | string> & { body?: unknown }, maximo = 8 * 1024 * 1024): Promise<unknown> {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body; // Vercel/Express já leram
  let texto = "";
  for await (const parte of req) {
    texto += parte.toString();
    if (texto.length > maximo) throw new Error("Pedido demasiado grande");
  }
  return texto ? JSON.parse(texto) : {};
}

// ---------------------------------------------------------------- Importação (tabela inteira ou parte)

type LinhaTabela = {
  id: string;
  nome: string;
  pais: string | null;
  ilha: string | null;
  concelho: string | null;
  freguesia: string | null;
  zona: string | null;
  nome_norm: string;
  nivel_detalhe: string;
  /** Coordenadas (opcionais no ficheiro): sem elas, ficam as que já existiam. */
  lat?: number | null;
  lng?: number | null;
  precisao?: string | null;
  limites?: string | null;
};
const COLS = ["pais", "ilha", "concelho", "freguesia", "zona"] as const;
const PAI_DO_NIVEL: Record<number, (typeof COLS)[number]> = { 2: "pais", 3: "ilha", 4: "concelho", 5: "freguesia", 6: "zona" };

/**
 * Importa linhas no formato da tabela (id, nome, pais, ilha, concelho, freguesia, zona, nivel_detalhe).
 *  - modo "atualizar" (por omissão): cria as novas e atualiza as que mudaram; não apaga nada.
 *  - modo "substituir": apaga TODOS os dados atuais e grava só os do ficheiro.
 *  - simular: só devolve o resumo (nada é gravado).
 * Tudo numa transação: ou entra tudo, ou nada.
 */
async function importar(b: Record<string, unknown>, pool: Awaited<ReturnType<FonteBase["pool"]>>, fonte: FonteBase): Promise<Resposta> {
  const modo = b.modo === "substituir" ? "substituir" : "atualizar";
  const simular = b.simular !== false;
  if (!Array.isArray(b.linhas) || !b.linhas.length) return erro(400, "Envie as linhas em «linhas»");
  if (b.linhas.length > 50_000) return erro(400, "Demasiadas linhas (máx. 50 000)");

  const invalidas: { linha: number; id?: string; motivo: string }[] = [];
  const validas = new Map<string, LinhaTabela>();
  const texto = (v: unknown) => (v === null || v === undefined || String(v).trim() === "" || String(v).trim().toLowerCase() === "null" ? null : String(v).trim());
  (b.linhas as Record<string, unknown>[]).forEach((l, i) => {
    const id = texto(l.id);
    const nome = texto(l.nome); // como vem no ficheiro (o serviço formata ao mostrar)
    const nivel = Number(texto(l.nivel_detalhe) ?? texto(l.nivel));
    if (!id || !/^[0-9]{1,20}$/.test(id)) return invalidas.push({ linha: i + 1, id: id ?? undefined, motivo: "Código (id) em falta ou com letras" });
    if (!nome || nome.length < 2) return invalidas.push({ linha: i + 1, id, motivo: "Nome em falta ou com menos de 2 letras" });
    if (!(nivel >= 2 && nivel <= 6)) return invalidas.push({ linha: i + 1, id, motivo: "Nível (nivel_detalhe) tem de ser 2 a 6" });
    if (validas.has(id)) return invalidas.push({ linha: i + 1, id, motivo: "Código repetido no ficheiro" });
    const linha: LinhaTabela = { id, nome, pais: null, ilha: null, concelho: null, freguesia: null, zona: null, nome_norm: texto(l.nome_norm) ?? normalizar(nome).toUpperCase(), nivel_detalhe: String(nivel) };
    for (const c of COLS) linha[c] = texto(l[c]);
    // Coordenadas: aceita lat/lng ou latitude/longitude, com vírgula ou ponto decimal.
    const num = (v: unknown) => (texto(v) === null ? null : Number(String(texto(v)).replace(",", ".")));
    const lat = num(l.lat ?? l.latitude);
    const lng = num(l.lng ?? l.lon ?? l.longitude);
    if (lat !== null || lng !== null) {
      if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return invalidas.push({ linha: i + 1, id, motivo: "Coordenadas incompletas ou inválidas (lat e lng)" });
      if (!emCaboVerde(lat, lng)) return invalidas.push({ linha: i + 1, id, motivo: "Coordenadas fora de Cabo Verde (lat e lng trocadas?)" });
      linha.lat = lat;
      linha.lng = lng;
      const p = texto(l.precisao)?.toLowerCase();
      linha.precisao = PRECISOES.includes(p as Precisao) ? p : "oficial";
    }
    if (nivel >= 3 && !linha[PAI_DO_NIVEL[nivel]!]) return invalidas.push({ linha: i + 1, id, motivo: `Falta o código do nível de cima (${PAI_DO_NIVEL[nivel]})` });
    validas.set(id, linha);
  });

  const atuais = new Map(
    (await pool.query("SELECT id, nome, pais, ilha, concelho, freguesia, zona, nome_norm, nivel_detalhe, lat, lng, precisao, limites::text AS limites FROM geografia")).rows.map((r) => [
      String(r.id),
      r as unknown as LinhaTabela,
    ]),
  );
  // O "pai" de cada linha tem de existir no ficheiro ou (no modo atualizar) na tabela.
  const existe = (id: string) => validas.has(id) || (modo === "atualizar" && atuais.has(id));
  for (const [id, l] of [...validas]) {
    const n = Number(l.nivel_detalhe);
    const pai = n >= 3 ? l[PAI_DO_NIVEL[n]!] : null;
    if (pai && !existe(pai)) {
      validas.delete(id);
      invalidas.push({ linha: 0, id, motivo: `O ${PAI_DO_NIVEL[n]} ${pai} não existe` });
    }
  }
  if (invalidas.length) return { status: 422, corpo: { erro: `${invalidas.length} linha(s) com problemas: nada foi gravado`, invalidas: invalidas.slice(0, 200), totalInvalidas: invalidas.length } };

  const campos = ["nome", "pais", "ilha", "concelho", "freguesia", "zona", "nivel_detalhe"] as const;
  const novas: LinhaTabela[] = [];
  const mudadas: { antes: LinhaTabela; depois: LinhaTabela }[] = [];
  let iguais = 0;
  for (const l of validas.values()) {
    const a = atuais.get(l.id);
    if (!a) novas.push(l);
    else if (
      campos.some((c) => (a[c]?.trim() || null) !== (l[c]?.trim() || null)) ||
      (l.lat != null && (Number(a.lat) !== l.lat || Number(a.lng) !== l.lng || (a.precisao ?? null) !== l.precisao))
    )
      mudadas.push({ antes: a, depois: l });
    else iguais++;
  }
  const apagar = modo === "substituir" ? [...atuais.keys()].filter((id) => !validas.has(id)) : [];
  const resumo = {
    modo,
    simulacao: simular,
    total: validas.size,
    novas: novas.length,
    atualizadas: mudadas.length,
    iguais,
    apagadas: apagar.length,
    /** Substituir: apaga TODAS as linhas atuais e grava as do ficheiro. */
    apagarTodas: modo === "substituir" ? atuais.size : 0,
    gravadas: modo === "substituir" ? validas.size : novas.length + mudadas.length,
    /** Linhas do ficheiro que trazem coordenadas (lat, lng). */
    comCoordenadas: [...validas.values()].filter((l) => l.lat != null).length,
    exemplos: {
      novas: novas.slice(0, 10).map((l) => ({ id: l.id, nome: l.nome, nivel: Number(l.nivel_detalhe) })),
      atualizadas: mudadas.slice(0, 10).map((m) => ({ id: m.depois.id, antes: m.antes.nome, depois: m.depois.nome })),
      apagadas: apagar.slice(0, 10).map((id) => ({ id, nome: atuais.get(id)!.nome })),
    },
  };
  if (simular) return { status: 200, corpo: resumo };

  try {
    await transacao(pool, async (c) => {
      await marcarAlteracao(c);
      // Substituir: a tabela é esvaziada e fica só com o que vem no ficheiro.
      if (modo === "substituir") await c.query("DELETE FROM geografia");
      const todas = (modo === "substituir" ? [...validas.values()] : [...novas, ...mudadas.map((m) => m.depois)]).map((l) => {
        // Sem coordenadas no ficheiro: mantém as que já existiam (também ao substituir).
        const a = atuais.get(l.id);
        if (l.lat != null || !a || a.lat == null) return l;
        return { ...l, lat: Number(a.lat), lng: Number(a.lng), precisao: a.precisao ?? "aproximada", limites: a.limites ?? null };
      });
      for (let i = 0; i < todas.length; i += 500) {
        const lote = todas.slice(i, i + 500);
        const col = (k: keyof LinhaTabela) => lote.map((l) => l[k] ?? null);
        await c.query(
          `INSERT INTO geografia (id, nome, pais, ilha, concelho, freguesia, zona, nome_norm, nivel_detalhe, lat, lng, precisao, limites, coord_em)
           SELECT u.*, CASE WHEN u.lat IS NULL THEN NULL ELSE now() END
             FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[],
                         $10::float8[], $11::float8[], $12::text[], $13::jsonb[]) AS u(id, nome, pais, ilha, concelho, freguesia, zona, nome_norm, nivel_detalhe, lat, lng, precisao, limites)
           ON CONFLICT (id) DO UPDATE SET nome = excluded.nome, pais = excluded.pais, ilha = excluded.ilha, concelho = excluded.concelho,
             freguesia = excluded.freguesia, zona = excluded.zona, nome_norm = excluded.nome_norm, nivel_detalhe = excluded.nivel_detalhe,
             lat = coalesce(excluded.lat, geografia.lat), lng = coalesce(excluded.lng, geografia.lng),
             precisao = coalesce(excluded.precisao, geografia.precisao), limites = coalesce(excluded.limites, geografia.limites),
             coord_em = coalesce(excluded.coord_em, geografia.coord_em)`,
          [col("id"), col("nome"), col("pais"), col("ilha"), col("concelho"), col("freguesia"), col("zona"), col("nome_norm"), col("nivel_detalhe"), col("lat"), col("lng"), col("precisao"), col("limites")],
        );
      }
    });
  } catch (e) {
    return erro(500, `A importação falhou e nada foi gravado: ${(e as Error).message}`);
  }
  const g = await fonte.recarregar();
  return { status: 200, corpo: { ...resumo, totalAgora: g.total } };
}

// ---------------------------------------------------------------- Coordenadas

type PoolG = Awaited<ReturnType<FonteBase["pool"]>>;
const PRECISOES: Precisao[] = ["oficial", "verificada", "aproximada"];
/** Cabo Verde e um pouco à volta (para apanhar coordenadas trocadas ou erradas). */
const emCaboVerde = (lat: number, lng: number) => lat >= 14.5 && lat <= 17.5 && lng >= -26 && lng <= -22.3;

function validarLimites(v: unknown): Limites | null | "invalido" {
  if (v === null || v === undefined) return null;
  const g = (v as { type?: string; geometry?: unknown }).type === "Feature" ? (v as { geometry: unknown }).geometry : v;
  const t = (g as { type?: string })?.type;
  const c = (g as { coordinates?: unknown })?.coordinates;
  if ((t !== "Polygon" && t !== "MultiPolygon") || !Array.isArray(c)) return "invalido";
  if (JSON.stringify(g).length > 500_000) return "invalido";
  const pontos = (t === "Polygon" ? [c] : c).flat(2) as unknown[];
  if (!pontos.length || !pontos.every((p) => Array.isArray(p) && p.length >= 2 && p.every((n) => typeof n === "number" && Number.isFinite(n)))) return "invalido";
  return g as Limites;
}

/** Marcar (PUT) ou apagar (DELETE) as coordenadas de um local. */
async function coordenadas(metodo: string, id: string, b: Record<string, unknown>, g: Geografia, pool: PoolG, fonte: FonteBase): Promise<Resposta> {
  if (!g.obter(id)) return erro(404, "Local não encontrado");
  if (metodo === "DELETE") {
    await pool.query("UPDATE geografia SET lat = NULL, lng = NULL, limites = NULL, precisao = NULL, coord_em = now() WHERE id = $1", [id]);
    return { status: 200, corpo: (await fonte.alterado()).detalhe(id) };
  }
  if (metodo !== "PUT" && metodo !== "PATCH") return erro(405, "Método não suportado");
  const limites = validarLimites(b.limites);
  if (limites === "invalido") return erro(400, "A área (limites) tem de ser um Polygon ou MultiPolygon GeoJSON");
  let lat = Number(b.lat);
  let lng = Number(b.lng);
  // Só a área: o ponto é o centro dela.
  if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && limites) {
    const [s, o, n, l] = caixaDe(limites);
    lat = (s + n) / 2;
    lng = (o + l) / 2;
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return erro(400, "Indique lat e lng (graus decimais) ou a área");
  if (!emCaboVerde(lat, lng)) return erro(400, "Essas coordenadas não ficam em Cabo Verde (confirme se a latitude e a longitude não estão trocadas)");
  const precisao = PRECISOES.includes(b.precisao as Precisao) ? (b.precisao as Precisao) : "verificada";
  await pool.query("UPDATE geografia SET lat = $2, lng = $3, limites = $4::jsonb, precisao = $5, coord_em = now() WHERE id = $1", [
    id,
    lat,
    lng,
    limites ? JSON.stringify(limites) : null,
    precisao,
  ]);
  return { status: 200, corpo: (await fonte.alterado()).detalhe(id) };
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Preenche pelo OpenStreetMap (Nominatim) as coordenadas que faltam, aos poucos (`lote` locais por
 * pedido, 1 por segundo como pede o Nominatim). Ordem: ilhas e concelhos primeiro (com a área), depois
 * freguesias, zonas e lugares, procurados só dentro da área do concelho. Ficam como "aproximada".
 * Os que não forem encontrados não voltam a ser tentados durante 30 dias (salvo `forcar`).
 */
async function preencherPeloOsm(b: Record<string, unknown>, g: Geografia, pool: PoolG, fonte: FonteBase): Promise<Resposta> {
  const base = (process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org").replace(/\/+$/, "");
  if (base === "desligado") return erro(503, "OpenStreetMap desligado (NOMINATIM_URL)");
  const lote = Math.min(25, Math.max(1, Number(b.lote) || 8));
  const dentro = typeof b.dentro === "string" && /^[0-9]{1,20}$/.test(b.dentro) ? b.dentro : null;
  const forcar = b.forcar === true;
  const tentados = new Set(
    forcar ? [] : (await pool.query("SELECT id FROM geografia WHERE lat IS NULL AND osm_tentado_em > now() - interval '30 days'")).rows.map((r) => String(r.id)),
  );
  const candidatos = (dentro ? [g.obter(dentro)!, ...g.descendentes(dentro)].filter(Boolean) : ["ilha", "concelho", "freguesia", "zona", "lugar"].flatMap((n) => g.listar(n as NomeNivel)))
    .filter((l) => l.lat === undefined && !tentados.has(l.id))
    .sort((a, c) => NIVEIS[a.nivel] - NIVEIS[c.nivel]);
  const faltam = candidatos.length;
  const feitos: { id: string; nome: string; ok: boolean }[] = [];
  for (const l of candidatos.slice(0, lote)) {
    if (feitos.length) await espera(1100);
    const caminho = g.caminho(l.id);
    const concelho = caminho.find((x) => x.nivel === "concelho");
    const ilha = caminho.find((x) => x.nivel === "ilha");
    const area = concelho && concelho.id !== l.id ? g.detalhe(concelho.id)?.limites : null;
    const q = new URLSearchParams({
      q: [l.nome, concelho && concelho.id !== l.id ? concelho.nome : null, ilha && ilha.id !== l.id ? ilha.nome : null, "Cabo Verde"].filter(Boolean).join(", "),
      format: "jsonv2",
      limit: "1",
      countrycodes: "cv",
      "accept-language": "pt",
    });
    // Ilhas e concelhos: com a área (o contorno), para os lugares serem procurados lá dentro.
    if (l.nivel === "ilha" || l.nivel === "concelho") q.set("polygon_geojson", "1");
    if (area) {
      const [s, o, n, e] = caixaDe(area);
      q.set("viewbox", `${o},${n},${e},${s}`);
      q.set("bounded", "1");
    }
    let ok = false;
    try {
      const r = await fetch(`${base}/search?${q}`, { headers: { "User-Agent": "geografia-cv/1.0 (regionalizacao de Cabo Verde)", accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      const [d] = r.ok ? ((await r.json()) as { lat: string; lon: string; geojson?: unknown }[]) : [];
      const lat = Number(d?.lat);
      const lng = Number(d?.lon);
      if (d && emCaboVerde(lat, lng)) {
        const lim = validarLimites(d.geojson);
        await pool.query("UPDATE geografia SET lat = $2, lng = $3, limites = $4::jsonb, precisao = 'aproximada', coord_em = now() WHERE id = $1 AND lat IS NULL", [
          l.id,
          lat,
          lng,
          lim && lim !== "invalido" ? JSON.stringify(lim) : null,
        ]);
        ok = true;
      }
    } catch {
      /* sem resposta: conta como tentado */
    }
    if (!ok) await pool.query("UPDATE geografia SET osm_tentado_em = now() WHERE id = $1", [l.id]);
    feitos.push({ id: l.id, nome: l.nome, ok });
  }
  const nova = feitos.some((f) => f.ok) ? await fonte.alterado() : g;
  return {
    status: 200,
    corpo: { preenchidos: feitos.filter((f) => f.ok).length, naoEncontrados: feitos.filter((f) => !f.ok).length, restam: Math.max(0, faltam - feitos.length), feitos, coordenadas: nova.coordenadas() },
  };
}
