/**
 * Regionalização de Cabo Verde (ilha → concelho → freguesia → zona → lugar).
 * Núcleo sem dependências: funciona em Node, no browser, em Workers, etc.
 */
import { DADOS, type Coordenadas, type Limites, type Linha, type Precisao } from "./dados.js";
export type { Coordenadas, Limites, Precisao };

export const NIVEIS = { pais: 1, ilha: 2, concelho: 3, freguesia: 4, zona: 5, lugar: 6 } as const;
export type NomeNivel = keyof typeof NIVEIS;
const NOME_NIVEL: Record<number, NomeNivel> = { 1: "pais", 2: "ilha", 3: "concelho", 4: "freguesia", 5: "zona", 6: "lugar" };
export const ROTULO_NIVEL: Record<NomeNivel, string> = { pais: "País", ilha: "Ilha", concelho: "Concelho", freguesia: "Freguesia", zona: "Zona", lugar: "Lugar" };

export interface Local {
  /** Código oficial (ex.: "238704" = concelho da Praia). */
  id: string;
  nome: string;
  nivel: NomeNivel;
  /** Código do nível de cima (null no topo). */
  pai: string | null;
  /** Ponto central (só quando já tem coordenadas). */
  lat?: number;
  lng?: number;
  /** oficial (INE), verificada (marcada à mão) ou aproximada (OpenStreetMap). */
  precisao?: Precisao;
}
export interface LocalDetalhado extends Local {
  /** Área do local em GeoJSON, quando existe. */
  limites?: Limites | null;
  /** Do topo até ao próprio (ex.: Santiago › Praia › Nossa Senhora da Graça › …). */
  caminho: Local[];
  /** Quantos filhos diretos tem. */
  filhos: number;
}

/** Texto para comparar: sem acentos, minúsculas, sem "de/da/do", espaços simples. */
export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’'`´]/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((p) => p && !["de", "da", "do", "das", "dos", "d", "e"].includes(p))
    .join(" ");
}

const PEQUENAS = new Set(["de", "da", "do", "das", "dos", "e", "d’"]);
/** "ACHADA SANTO ANTÓNIO" → "Achada Santo António"; "PONTA D’ACHADA" → "Ponta d’Achada". */
export function formatarNome(s: string): string {
  return s
    .replace(/[\u0091\u0092\u2018\u2019\u00B4`']/g, "’")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("pt")
    .split(" ")
    .map((p, i) => {
      if (i > 0 && PEQUENAS.has(p)) return p;
      if (/^d’./.test(p)) return `d’${p.charAt(2).toLocaleUpperCase("pt")}${p.slice(3)}`;
      return p.charAt(0).toLocaleUpperCase("pt") + p.slice(1);
    })
    .join(" ");
}

export class Geografia {
  private readonly porId = new Map<string, Local>();
  private readonly filhosDe = new Map<string, Local[]>();
  private readonly norm = new Map<string, string>();
  private readonly areas = new Map<string, { limites: Limites; caixa: [number, number, number, number] }>();

  constructor(linhas: readonly Linha[] = DADOS) {
    for (const [id, nome, nivel, pai, c] of linhas) {
      const l: Local = { id, nome, nivel: NOME_NIVEL[nivel] ?? "lugar", pai };
      if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        l.lat = c.lat;
        l.lng = c.lng;
        l.precisao = c.precisao;
        if (c.limites) this.areas.set(id, { limites: c.limites, caixa: caixaDe(c.limites) });
      }
      this.porId.set(id, l);
      this.norm.set(id, normalizar(nome));
    }
    for (const l of this.porId.values()) {
      const chave = l.pai ?? "";
      if (!this.filhosDe.has(chave)) this.filhosDe.set(chave, []);
      this.filhosDe.get(chave)!.push(l);
    }
    for (const f of this.filhosDe.values()) f.sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }

  /** Total de registos. */
  get total(): number {
    return this.porId.size;
  }

  obter(id: string): Local | null {
    return this.porId.get(id) ?? null;
  }

  /** O local com o caminho completo e o número de filhos. */
  detalhe(id: string): LocalDetalhado | null {
    const l = this.porId.get(id);
    if (!l) return null;
    const area = this.areas.get(id);
    return { ...l, ...(area ? { limites: area.limites } : {}), caminho: this.caminho(id), filhos: this.filhosDe.get(id)?.length ?? 0 };
  }

  /**
   * O local de um ponto: primeiro o mais pequeno cuja área (limites) contém o ponto; senão o
   * lugar ou zona com coordenadas mais próximo (até `raioM` metros). Null se não houver nenhum.
   */
  perto(lat: number, lng: number, opcoes: { niveis?: NomeNivel[]; raioM?: number } = {}): { local: Local; distanciaM: number; dentro: boolean } | null {
    const niveis = new Set(opcoes.niveis ?? ["lugar", "zona"]);
    let melhorArea: Local | null = null;
    for (const [id, a] of this.areas) {
      const [s, o, n, l] = a.caixa;
      if (lat < s || lat > n || lng < o || lng > l || !dentroDe(a.limites, lat, lng)) continue;
      const loc = this.porId.get(id)!;
      if (!melhorArea || NIVEIS[loc.nivel] > NIVEIS[melhorArea.nivel]) melhorArea = loc;
    }
    // A área já é a de um lugar/zona: é essa.
    if (melhorArea && niveis.has(melhorArea.nivel)) return { local: melhorArea, distanciaM: 0, dentro: true };
    // Mais próximo com coordenadas (dentro da área encontrada, se houver: ex. lugares do concelho).
    const base = melhorArea ? this.descendentes(melhorArea.id) : [...this.porId.values()];
    let perto: Local | null = null;
    let dist = Infinity;
    for (const l of base) {
      if (l.lat === undefined || l.lng === undefined || !niveis.has(l.nivel)) continue;
      const d = distanciaM(lat, lng, l.lat, l.lng!);
      if (d < dist) {
        dist = d;
        perto = l;
      }
    }
    if (perto && dist <= (opcoes.raioM ?? 5000)) return { local: perto, distanciaM: Math.round(dist), dentro: false };
    return melhorArea ? { local: melhorArea, distanciaM: 0, dentro: true } : null;
  }

  /**
   * GeoJSON (FeatureCollection) para desenhar num mapa: um elemento por local com coordenadas.
   * `geometria`: "auto" = a área se houver, senão o ponto; "area" = só os que têm área; "ponto" = sempre o ponto.
   */
  geojson(opcoes: { niveis: NomeNivel[]; dentro?: string | null; geometria?: "auto" | "area" | "ponto" }): ColecaoGeo {
    const modo = opcoes.geometria ?? "auto";
    const base = opcoes.niveis.flatMap((n) => this.listar(n, opcoes.dentro));
    const features: ColecaoGeo["features"] = [];
    let semCoordenadas = 0;
    for (const l of base) {
      const area = this.areas.get(l.id)?.limites;
      const temPonto = l.lat !== undefined && l.lng !== undefined;
      const geometry = modo === "ponto" ? (temPonto ? ponto(l) : null) : area ? area : modo === "auto" && temPonto ? ponto(l) : null;
      if (!geometry) {
        semCoordenadas++;
        continue;
      }
      const caminho = this.caminho(l.id);
      features.push({
        type: "Feature",
        id: l.id,
        geometry,
        properties: {
          id: l.id,
          nome: l.nome,
          nivel: l.nivel,
          pai: l.pai,
          precisao: l.precisao ?? null,
          ilha: caminho.find((c) => c.nivel === "ilha")?.nome ?? null,
          concelho: caminho.find((c) => c.nivel === "concelho")?.nome ?? null,
          ...(temPonto ? { lat: l.lat, lng: l.lng } : {}),
        },
      });
    }
    return { type: "FeatureCollection", features, total: base.length, semCoordenadas };
  }

  /** Quantos locais têm coordenadas, por precisão (e quantos faltam). */
  coordenadas(): { com: number; sem: number; porPrecisao: Record<string, number> } {
    const porPrecisao: Record<string, number> = {};
    let com = 0;
    for (const l of this.porId.values()) {
      if (l.lat === undefined) continue;
      com++;
      porPrecisao[l.precisao ?? "aproximada"] = (porPrecisao[l.precisao ?? "aproximada"] ?? 0) + 1;
    }
    return { com, sem: this.total - com, porPrecisao };
  }

  /** Do topo até ao local (inclui o próprio). */
  caminho(id: string): Local[] {
    const out: Local[] = [];
    let atual = this.porId.get(id);
    while (atual && out.length < 10) {
      out.unshift(atual);
      atual = atual.pai ? this.porId.get(atual.pai) : undefined;
    }
    return out;
  }

  /** Filhos diretos (ex.: concelhos de uma ilha). */
  filhos(id: string): Local[] {
    return this.filhosDe.get(id) ?? [];
  }

  /** Todos os descendentes de um local, opcionalmente só de um nível (ex.: todas as zonas de um concelho). */
  descendentes(id: string, nivel?: NomeNivel): Local[] {
    const out: Local[] = [];
    const pilha = [...this.filhos(id)];
    while (pilha.length) {
      const l = pilha.shift()!;
      if (!nivel || l.nivel === nivel) out.push(l);
      if (!nivel || NIVEIS[l.nivel] < NIVEIS[nivel]) pilha.push(...this.filhos(l.id));
    }
    return out.sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }

  /** Lista por nível; `dentro` limita a um local de cima (ex.: freguesias do concelho 238704). */
  listar(nivel: NomeNivel, dentro?: string | null): Local[] {
    if (dentro) return this.descendentes(dentro, nivel);
    return [...this.porId.values()].filter((l) => l.nivel === nivel).sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
  }

  /** O antepassado de um dado nível (ex.: o concelho de um lugar). */
  acima(id: string, nivel: NomeNivel): Local | null {
    return this.caminho(id).find((l) => l.nivel === nivel) ?? null;
  }

  /**
   * Pesquisa por nome, sem acentos (ex.: "achada sto antonio" não; "achada santo antonio" sim; "palmarejo" sim).
   * Primeiro os que começam pelo texto, depois os que o contêm.
   */
  pesquisar(texto: string, opcoes: { nivel?: NomeNivel | NomeNivel[]; dentro?: string | null; limite?: number } = {}): Local[] {
    const q = normalizar(texto);
    if (!q) return [];
    const niveis = opcoes.nivel ? new Set(Array.isArray(opcoes.nivel) ? opcoes.nivel : [opcoes.nivel]) : null;
    const base = opcoes.dentro ? this.descendentes(opcoes.dentro) : [...this.porId.values()];
    const comeca: Local[] = [];
    const contem: Local[] = [];
    for (const l of base) {
      if (niveis && !niveis.has(l.nivel)) continue;
      const n = this.norm.get(l.id)!;
      if (n === q || n.startsWith(q)) comeca.push(l);
      else if (n.includes(q) || q.split(" ").every((p) => n.includes(p))) contem.push(l);
    }
    const ordem = (a: Local, b: Local) => NIVEIS[a.nivel] - NIVEIS[b.nivel] || a.nome.localeCompare(b.nome, "pt");
    return [...comeca.sort(ordem), ...contem.sort(ordem)].slice(0, opcoes.limite ?? 50);
  }

  /** O melhor local para um nome (ex.: ligar "Achada Santo António" ao código oficial). */
  encontrar(nome: string, opcoes: { nivel?: NomeNivel | NomeNivel[]; dentro?: string | null } = {}): Local | null {
    const q = normalizar(nome);
    const r = this.pesquisar(nome, { ...opcoes, limite: 20 });
    return r.find((l) => this.norm.get(l.id) === q) ?? null;
  }
}

export interface ColecaoGeo {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    id: string;
    geometry: Limites | { type: "Point"; coordinates: [number, number] };
    properties: Record<string, unknown>;
  }[];
  /** Locais pedidos (com e sem coordenadas). */
  total: number;
  /** Os que ficaram de fora por ainda não terem coordenadas (ou área, com geometria=area). */
  semCoordenadas: number;
}
const ponto = (l: Local) => ({ type: "Point" as const, coordinates: [l.lng!, l.lat!] as [number, number] });

/** Distância em metros entre dois pontos (fórmula de haversine). */
export function distanciaM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = (g: number) => (g * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const poligonos = (g: Limites): number[][][][] => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);

/** [sul, oeste, norte, leste] de uma área. */
export function caixaDe(g: Limites): [number, number, number, number] {
  let s = 90, o = 180, n = -90, l = -180;
  for (const p of poligonos(g)) for (const anel of p) for (const [x, y] of anel) {
    if (y! < s) s = y!;
    if (y! > n) n = y!;
    if (x! < o) o = x!;
    if (x! > l) l = x!;
  }
  return [s, o, n, l];
}

/** O ponto está dentro da área? (ray casting; os buracos do polígono contam como fora). */
export function dentroDe(g: Limites, lat: number, lng: number): boolean {
  const noAnel = (anel: number[][]) => {
    let dentro = false;
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
      const [xi, yi] = anel[i]!;
      const [xj, yj] = anel[j]!;
      if (yi! > lat !== yj! > lat && lng < ((xj! - xi!) * (lat - yi!)) / (yj! - yi!) + xi!) dentro = !dentro;
    }
    return dentro;
  };
  return poligonos(g).some(([exterior, ...buracos]) => !!exterior && noAnel(exterior) && !buracos.some(noAnel));
}

/** Instância partilhada com os dados incluídos no pacote. */
let padrao: Geografia | null = null;
export function geografia(): Geografia {
  return (padrao ??= new Geografia());
}
