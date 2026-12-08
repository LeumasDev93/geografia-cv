/**
 * Página pública do mapa da regionalização ({prefixo}/mapa): Cabo Verde com as ilhas pintadas;
 * clicar numa ilha mostra os concelhos; num concelho, as zonas e os lugares. Usa só as rotas
 * públicas (/geojson, /pesquisa, /<código>) e o Leaflet (jsDelivr, como o Swagger).
 */
export function paginaMapa(prefixo: string): string {
  const base = JSON.stringify(prefixo);
  return `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Mapa da regionalização · Cabo Verde</title>
<meta name="description" content="Ilhas, concelhos, zonas e lugares de Cabo Verde no mapa (regionalização oficial).">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css">
<style>
  :root {
    --fundo: #f4f6f5; --cartao: #ffffff; --texto: #17231d; --suave: #66746c; --linha: #e3e8e5;
    --verde: #15803d; --verde-claro: #e7f5ec; --sombra: 0 12px 40px rgba(16, 34, 24, .14);
    --oficial: #15803d; --verificada: #0284c7; --aproximada: #d97706; --sem: #94a3b8;
  }
  @media (prefers-color-scheme: dark) {
    :root { --fundo: #0f1512; --cartao: #18201c; --texto: #e7eee9; --suave: #9aa8a0; --linha: #26312b; --verde-claro: #16301f; --sombra: 0 12px 40px rgba(0, 0, 0, .45); }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: var(--fundo); color: var(--texto); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  #mapa { position: fixed; inset: 0; background: #dfe6e2; }
  .painel { position: fixed; z-index: 1000; top: 16px; left: 16px; bottom: 16px; width: 360px; display: flex; flex-direction: column; background: var(--cartao); border-radius: 22px; box-shadow: var(--sombra); overflow: hidden; animation: entrar .45s cubic-bezier(.22, 1, .36, 1) both; }
  @keyframes entrar { from { opacity: 0; transform: translateX(-16px); } to { opacity: 1; transform: none; } }
  .topo { padding: 18px 18px 12px; border-bottom: 1px solid var(--linha); }
  .marca { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
  .marca i { width: 34px; height: 34px; border-radius: 11px; background: var(--verde); display: grid; place-items: center; color: #fff; font-style: normal; font-weight: 800; }
  .marca strong { font-size: 16px; }
  .marca small { display: block; color: var(--suave); font-size: 12px; }
  .pesquisa { position: relative; }
  .pesquisa input { width: 100%; border: 1px solid var(--linha); background: var(--fundo); color: var(--texto); border-radius: 12px; padding: 10px 12px 10px 36px; font: inherit; outline: none; transition: border-color .2s; }
  .pesquisa input:focus { border-color: var(--verde); }
  .pesquisa svg { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--suave); }
  .resultados { position: absolute; left: 0; right: 0; top: calc(100% + 6px); background: var(--cartao); border: 1px solid var(--linha); border-radius: 12px; box-shadow: var(--sombra); max-height: 320px; overflow: auto; display: none; z-index: 5; }
  .resultados.aberto { display: block; }
  .resultados button { display: block; width: 100%; text-align: left; border: 0; background: none; color: var(--texto); padding: 9px 12px; font: inherit; cursor: pointer; }
  .resultados button:hover, .resultados button:focus { background: var(--verde-claro); outline: none; }
  .resultados small { display: block; color: var(--suave); font-size: 12px; }
  .caminho { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 10px 14px; font-size: 13px; border-bottom: 1px solid var(--linha); }
  .caminho button { border: 0; background: none; color: var(--verde); font: inherit; padding: 3px 6px; border-radius: 8px; cursor: pointer; }
  .caminho button:hover { background: var(--verde-claro); }
  .caminho button:last-child { color: var(--texto); font-weight: 700; cursor: default; background: none; }
  .caminho span { color: var(--suave); }
  .titulo { padding: 14px 18px 6px; }
  .titulo h1 { margin: 0; font-size: 20px; letter-spacing: -.2px; }
  .titulo p { margin: 2px 0 0; color: var(--suave); font-size: 13px; }
  .lista { flex: 1; overflow: auto; padding: 6px 10px 12px; }
  .item { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: none; color: var(--texto); text-align: left; padding: 9px 8px; border-radius: 12px; font: inherit; cursor: pointer; animation: surgir .35s cubic-bezier(.22, 1, .36, 1) both; }
  .item:hover, .item.ativo { background: var(--verde-claro); }
  @keyframes surgir { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
  .item .cor { width: 14px; height: 14px; border-radius: 5px; flex: none; }
  .item .nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item small { color: var(--suave); font-size: 12px; flex: none; }
  .ponto { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: none; }
  .vazio { color: var(--suave); text-align: center; padding: 24px 12px; font-size: 14px; }
  .legenda { display: flex; flex-wrap: wrap; gap: 6px 12px; padding: 10px 18px 14px; border-top: 1px solid var(--linha); font-size: 12px; color: var(--suave); }
  .legenda span { display: inline-flex; align-items: center; gap: 5px; }
  .fundo { position: fixed; z-index: 1000; right: 16px; top: 16px; border: 0; background: var(--cartao); color: var(--texto); border-radius: 12px; padding: 9px 13px; font: 600 13px system-ui, sans-serif; box-shadow: var(--sombra); cursor: pointer; }
  .a-carregar { position: fixed; z-index: 1000; left: 50%; top: 16px; transform: translateX(-50%); background: var(--cartao); color: var(--suave); border-radius: 999px; padding: 6px 14px; font-size: 13px; box-shadow: var(--sombra); display: none; }
  .a-carregar.ativo { display: block; }
  .leaflet-tooltip.rotulo { background: var(--cartao); color: var(--texto); border: 0; border-radius: 8px; box-shadow: 0 4px 14px rgba(0,0,0,.15); font: 600 12px system-ui, sans-serif; }
  .leaflet-popup-content-wrapper { border-radius: 14px; }
  .leaflet-popup-content { margin: 12px 14px; font: 14px/1.45 system-ui, sans-serif; }
  .leaflet-popup-content b { font-size: 15px; }
  .leaflet-popup-content small { color: #66746c; }
  .selo { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 1px 8px; font-size: 11px; font-weight: 700; color: #fff; }
  @media (max-width: 760px) {
    .painel { top: auto; left: 0; right: 0; bottom: 0; width: auto; max-height: 52vh; border-radius: 22px 22px 0 0; padding-bottom: env(safe-area-inset-bottom); animation-name: subir; }
    @keyframes subir { from { transform: translateY(40px); opacity: 0; } to { transform: none; opacity: 1; } }
    .marca { display: none; }
    .topo { padding: 12px 14px 10px; }
    .legenda { display: none; }
  }
  @media (prefers-reduced-motion: reduce) { .painel, .item { animation: none; } }
</style>
</head>
<body>
<div id="mapa" aria-label="Mapa de Cabo Verde"></div>
<button class="fundo" id="fundo" type="button">Satélite</button>
<div class="a-carregar" id="a-carregar">A carregar…</div>
<aside class="painel" aria-label="Regionalização">
  <div class="topo">
    <div class="marca"><i>CV</i><div><strong>Regionalização</strong><small>Ilhas, concelhos, zonas e lugares</small></div></div>
    <div class="pesquisa">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="q" type="search" placeholder="Procurar ilha, concelho, zona ou lugar…" autocomplete="off" aria-label="Procurar">
      <div class="resultados" id="resultados" role="listbox"></div>
    </div>
  </div>
  <nav class="caminho" id="caminho" aria-label="Caminho"></nav>
  <div class="titulo"><h1 id="titulo">Cabo Verde</h1><p id="sub"></p></div>
  <div class="lista" id="lista"></div>
  <div class="legenda">
    <span><i class="ponto" style="background:var(--oficial)"></i>Oficial</span>
    <span><i class="ponto" style="background:var(--verificada)"></i>Verificada</span>
    <span><i class="ponto" style="background:var(--aproximada)"></i>Aproximada</span>
  </div>
</aside>
<script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function () {
  var BASE = ${base};
  var CORES = ["#16a34a", "#0284c7", "#d97706", "#7c3aed", "#db2777", "#0d9488", "#ca8a04", "#2563eb", "#dc2626", "#65a30d", "#9333ea", "#0891b2"];
  var PRECISAO = { oficial: "#15803d", verificada: "#0284c7", aproximada: "#d97706" };
  var ROTULO = { ilha: "Ilha", concelho: "Concelho", freguesia: "Freguesia", zona: "Zona", lugar: "Lugar" };
  var FILHOS = { "": ["ilha"], ilha: ["concelho"], concelho: ["zona", "lugar"], freguesia: ["zona", "lugar"], zona: ["lugar"] };

  var mapa = L.map("mapa", { zoomControl: false, attributionControl: true }).setView([15.95, -24.1], 7);
  L.control.zoom({ position: "bottomright" }).addTo(mapa);
  var ruas = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(mapa);
  var sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "© Esri" });
  var camada = L.featureGroup().addTo(mapa);
  var porId = {};
  var atual = null;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function $(id) { return document.getElementById(id); }
  function carregar(sim) { $("a-carregar").className = "a-carregar" + (sim ? " ativo" : ""); }
  function json(caminho) { return fetch(BASE + caminho).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }

  $("fundo").onclick = function () {
    if (mapa.hasLayer(ruas)) { mapa.removeLayer(ruas); sat.addTo(mapa); this.textContent = "Ruas"; }
    else { mapa.removeLayer(sat); ruas.addTo(mapa); this.textContent = "Satélite"; }
  };

  function popup(p) {
    var cor = PRECISAO[p.precisao] || "#94a3b8";
    var onde = [p.concelho, p.ilha].filter(function (x) { return x && x !== p.nome; }).join(", ");
    return "<b>" + esc(p.nome) + "</b><br><small>" + esc(ROTULO[p.nivel] || p.nivel) + (onde ? " · " + esc(onde) : "") + "</small><br>" +
      '<span class="selo" style="background:' + cor + '">' + esc(p.precisao || "sem precisão") + "</span>" +
      (p.lat != null ? ' <small>' + Number(p.lat).toFixed(5) + ", " + Number(p.lng).toFixed(5) + "</small>" : "") +
      '<br><small>Código ' + esc(p.id) + "</small>";
  }

  // Espaço do painel (à esquerda no computador; por baixo no telemóvel), para não tapar o que se enquadra.
  function margens() {
    var painel = document.querySelector(".painel").getBoundingClientRect();
    return innerWidth <= 760
      ? { paddingTopLeft: [30, 70], paddingBottomRight: [30, painel.height + 20] }
      : { paddingTopLeft: [painel.right + 30, 40], paddingBottomRight: [40, 40] };
  }

  function desenhar(colecoes, podeEntrar, contorno) {
    camada.clearLayers();
    porId = {};
    // Contorno do local aberto (ex.: o concelho), só como referência.
    if (contorno) L.geoJSON(contorno, { interactive: false, style: { color: "#64748b", weight: 2, dashArray: "6 6", fill: false } }).addTo(camada);
    var i = 0;
    colecoes.forEach(function (c) {
      c.features.forEach(function (f) {
        var p = f.properties;
        var cor = CORES[i++ % CORES.length];
        var l;
        if (f.geometry.type === "Point") {
          var grande = p.nivel === "ilha" || p.nivel === "concelho" || p.nivel === "zona";
          l = L.circleMarker([f.geometry.coordinates[1], f.geometry.coordinates[0]], {
            radius: grande ? 9 : 6, color: "#fff", weight: 2, fillColor: grande ? cor : PRECISAO[p.precisao] || "#94a3b8", fillOpacity: 1
          });
        } else {
          l = L.geoJSON(f, { style: { color: cor, weight: 2, fillColor: cor, fillOpacity: 0.22 } });
          l.on("mouseover", function () { l.setStyle({ fillOpacity: 0.42, weight: 3 }); });
          l.on("mouseout", function () { l.setStyle({ fillOpacity: 0.22, weight: 2 }); });
        }
        l.bindTooltip(esc(p.nome), { className: "rotulo", direction: "top", sticky: f.geometry.type !== "Point" });
        if (podeEntrar(p)) l.on("click", function () { abrir(p.id); });
        else l.bindPopup(popup(p));
        l.addTo(camada);
        porId[p.id] = { l: l, cor: f.geometry.type === "Point" ? (PRECISAO[p.precisao] || cor) : cor, p: p };
      });
    });
  }

  function lista(colecoes, total, sem, podeEntrar) {
    var el = $("lista");
    var itens = [];
    colecoes.forEach(function (c) { c.features.forEach(function (f) { itens.push(f.properties); }); });
    itens.sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt"); });
    if (!itens.length) {
      el.innerHTML = '<p class="vazio">Ainda sem coordenadas aqui.<br>Preencha-as no Portal 360 (Regionalização › Preencher coordenadas).</p>';
      return;
    }
    el.innerHTML = itens.map(function (p, n) {
      var cor = porId[p.id] ? porId[p.id].cor : "#94a3b8";
      return '<button class="item" data-id="' + esc(p.id) + '" style="animation-delay:' + Math.min(n, 20) * 15 + 'ms">' +
        '<span class="cor" style="background:' + cor + '"></span><span class="nome">' + esc(p.nome) + "</span><small>" + esc(ROTULO[p.nivel] || "") + "</small></button>";
    }).join("");
    Array.prototype.forEach.call(el.querySelectorAll(".item"), function (b) {
      var id = b.getAttribute("data-id");
      b.onclick = function () {
        var x = porId[id];
        if (x && podeEntrar(x.p)) return abrir(id);
        if (!x) return;
        if (x.l.getBounds) mapa.flyToBounds(x.l.getBounds(), Object.assign({ maxZoom: 16, duration: .8 }, margens()));
        else mapa.flyTo(x.l.getLatLng(), Math.max(mapa.getZoom(), 15), { duration: .8 });
        x.l.openPopup && x.l.openPopup();
      };
      b.onmouseenter = function () { var x = porId[id]; if (x) x.l.openTooltip && x.l.openTooltip(); };
      b.onmouseleave = function () { var x = porId[id]; if (x) x.l.closeTooltip && x.l.closeTooltip(); };
    });
  }

  function caminho(c) {
    var nav = $("caminho");
    var partes = [{ id: "", nome: "Cabo Verde" }].concat(c || []);
    nav.innerHTML = partes.map(function (l, i) {
      return (i ? "<span>›</span>" : "") + '<button data-id="' + esc(l.id) + '">' + esc(l.nome) + "</button>";
    }).join("");
    Array.prototype.forEach.call(nav.querySelectorAll("button"), function (b, i) {
      if (i < partes.length - 1) b.onclick = function () { abrir(b.getAttribute("data-id")); };
    });
  }

  function abrir(id) {
    carregar(true);
    var detalhe = id ? json("/" + encodeURIComponent(id)) : Promise.resolve(null);
    detalhe.then(function (d) {
      atual = d;
      var niveis = FILHOS[d ? d.nivel : ""] || [];
      if (!niveis.length) return d.pai ? abrir(d.pai) : null;
      var dentro = id ? "&dentro=" + encodeURIComponent(id) : "";
      return Promise.all(niveis.map(function (n) { return json("/geojson?nivel=" + n + dentro); })).then(function (cols) {
        var total = cols.reduce(function (s, c) { return s + c.total; }, 0);
        var sem = cols.reduce(function (s, c) { return s + c.semCoordenadas; }, 0);
        // Ilha, concelho e zona abrem o nível de baixo; o lugar mostra o balão.
        var podeEntrar = function (p) { return p.nivel === "ilha" || p.nivel === "concelho" || p.nivel === "zona"; };
        desenhar(cols, podeEntrar, d && d.limites);
        lista(cols, total, sem, podeEntrar);
        caminho(d ? d.caminho : []);
        $("titulo").textContent = d ? d.nome : "Cabo Verde";
        var nomes = niveis.map(function (n) { return n === "lugar" ? "lugares" : n === "zona" ? "zonas" : n + "s"; }).join(" e ");
        $("sub").textContent = (total - sem) + " de " + total + " " + nomes + " no mapa" + (sem ? " · " + sem + " sem coordenadas" : "");
        // Enquadrar: os elementos desenhados; senão a área ou o ponto do local.
        var b = camada.getLayers().length ? camada.getBounds() : null;
        if (b && b.isValid()) mapa.flyToBounds(b, Object.assign({ maxZoom: 15, duration: .8 }, margens()));
        else if (d && d.lat != null) mapa.flyTo([d.lat, d.lng], 13, { duration: .8 });
        history.replaceState(null, "", id ? "#" + id : location.pathname);
      });
    }).catch(function () {
      $("lista").innerHTML = '<p class="vazio">Não foi possível carregar. Tente de novo.</p>';
    }).then(function () { carregar(false); });
  }

  // Pesquisa
  var t = null;
  $("q").oninput = function () {
    var v = this.value.trim();
    clearTimeout(t);
    if (v.length < 2) { $("resultados").className = "resultados"; return; }
    t = setTimeout(function () {
      json("/pesquisa?limite=12&q=" + encodeURIComponent(v)).then(function (r) {
        var el = $("resultados");
        el.innerHTML = r.length ? r.map(function (l) { return '<button data-id="' + esc(l.id) + '" data-nivel="' + esc(l.nivel) + '" data-pai="' + esc(l.pai || "") + '">' + esc(l.nome) + "<small>" + esc(ROTULO[l.nivel] || l.nivel) + "</small></button>"; }).join("") : '<p class="vazio">Nada encontrado</p>';
        el.className = "resultados aberto";
        Array.prototype.forEach.call(el.querySelectorAll("button"), function (b) {
          b.onclick = function () {
            el.className = "resultados";
            $("q").value = "";
            var nivel = b.getAttribute("data-nivel");
            abrir(nivel === "lugar" ? b.getAttribute("data-pai") : b.getAttribute("data-id"));
          };
        });
      }).catch(function () {});
    }, 220);
  };
  document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".pesquisa")) $("resultados").className = "resultados"; });

  abrir(location.hash.slice(1).replace(/[^0-9]/g, ""));
})();
</script>
</body>
</html>`;
}
