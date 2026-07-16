/* ═══════════════════════════════════════════════════════════════
   Visualizador de colectivos — Comodoro Rivadavia
   Requiere: Leaflet 1.9, data/lineas.js (LINEAS_DATA),
             data/paradas.js (PARADAS_DATA)
   ═══════════════════════════════════════════════════════════════ */
"use strict";

/* ── Tema ─────────────────────────────────────────────────────── */
const TEMA_KEY = "bondis-tema";
function temaActual() {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}
function aplicarTema(tema) {
  if (tema === "dark") document.documentElement.setAttribute("data-theme", "dark");
  else document.documentElement.removeAttribute("data-theme");
  try { localStorage.setItem(TEMA_KEY, tema); } catch (e) { /* file:// puede bloquear */ }
}
(function initTema() {
  let guardado = null;
  try { guardado = localStorage.getItem(TEMA_KEY); } catch (e) { /* noop */ }
  const preferido = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  aplicarTema(guardado || preferido);
})();

/* ── Utilidades ───────────────────────────────────────────────── */
function colorChipTexto(hex) {
  // texto blanco u oscuro segun luminancia relativa del color del chip
  const n = parseInt(hex.slice(1), 16);
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.36 ? "#0b0b0b" : "#ffffff";
}
function colorLinea(linea) { return temaActual() === "dark" ? linea.colorDark : linea.color; }
function fmtDist(m) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`; }
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

let toastTimer = null;
function toast(msg, ms = 4000) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/* ── Mapa base ────────────────────────────────────────────────── */
const mapa = L.map("mapa", { zoomControl: false, attributionControl: true });
mapa.attributionControl.setPrefix(false);
L.control.zoom({ position: "bottomright" }).addTo(mapa);
L.control.scale({ imperial: false, position: "bottomleft" }).addTo(mapa);

const ATTR_IGN = '&copy; <a href="https://www.ign.gob.ar" target="_blank" rel="noopener">IGN Argentina (ARGENMAP)</a> &middot; &copy; colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
const TILE_OPTS = { maxZoom: 19, maxNativeZoom: 18, attribution: ATTR_IGN };

const capaArgenmapClaro = L.tileLayer(
  "https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/capabaseargenmap@EPSG:3857@png/{z}/{x}/{-y}.png", TILE_OPTS);
const capaArgenmapOscuro = L.tileLayer(
  "https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/argenmap_oscuro@EPSG:3857@png/{z}/{x}/{-y}.png", TILE_OPTS);
const capaSatelite = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  // Esri no tiene imagenes z18 en Comodoro: sirve placeholders con status 200
  { maxZoom: 19, maxNativeZoom: 17, attribution: "&copy; Esri, Maxar, Earthstar Geographics" });

let baseActiva = "mapa"; // 'mapa' | 'satelite'
function capaBase() {
  if (baseActiva === "satelite") return capaSatelite;
  return temaActual() === "dark" ? capaArgenmapOscuro : capaArgenmapClaro;
}
let capaBaseActual = capaBase().addTo(mapa);
function actualizarBase() {
  const nueva = capaBase();
  if (nueva !== capaBaseActual) {
    mapa.removeLayer(capaBaseActual);
    capaBaseActual = nueva.addTo(mapa);
  }
}

/* panes: casing < lineas < paradas < foco */
mapa.createPane("casing").style.zIndex = 391;
mapa.createPane("lineas").style.zIndex = 393;
mapa.createPane("paradas").style.zIndex = 395;
mapa.createPane("foco").style.zIndex = 397;
const rendererParadas = L.canvas({ pane: "paradas", padding: 0.4 });

/* ── Estado ───────────────────────────────────────────────────── */
const estado = {
  visibles: new Set(LINEAS_DATA.map((l) => l.id)),   // lineas mostradas
  enfocada: null,                                    // id de linea enfocada
  rutasApagadas: new Set(),                          // rutas desactivadas via pills
  paradasOn: true,
  filtros: { refugio: "todas", cartel: "todas", poste: "todas" },
};

/* ── Capas de líneas ──────────────────────────────────────────── */
const CASING = { light: "#ffffff", dark: "#0a0a0a" };
const rutasPorLinea = new Map();  // id linea -> [{ruta, casing, poly, latlngs}]
const lineaPorId = new Map(LINEAS_DATA.map((l) => [l.id, l]));

function tooltipLinea(linea, ruta) {
  const fg = colorChipTexto(colorLinea(linea));
  const cartel = ruta.cartel || linea.nombre;
  return `<span class="tt-chip" style="background:${colorLinea(linea)};color:${fg}">${esc(linea.id)}</span>` +
         `<strong>${esc(cartel)}</strong><br><span class="tt-sub">${esc(ruta.sentido)} · tocá para enfocar</span>`;
}

for (const linea of LINEAS_DATA) {
  const items = [];
  for (const ruta of linea.rutas) {
    const latlngs = ruta.paths.length === 1 ? ruta.paths[0] : ruta.paths;
    const casing = L.polyline(latlngs, {
      pane: "casing", color: CASING[temaActual()], weight: 8, opacity: 0.85,
      lineCap: "round", lineJoin: "round", interactive: false,
    }).addTo(mapa);
    const poly = L.polyline(latlngs, {
      pane: "lineas", color: colorLinea(linea), weight: 3.4, opacity: 1,
      lineCap: "round", lineJoin: "round",
    }).addTo(mapa);
    poly.bindTooltip(() => tooltipLinea(linea, ruta), { sticky: true, className: "tt-linea", opacity: 1 });
    poly.on("mouseover", () => {
      if (!estado.enfocada || estado.enfocada === linea.id) poly.setStyle({ weight: 6 });
    });
    poly.on("mouseout", () => reestilarLinea(linea.id));
    poly.on("click", (e) => { L.DomEvent.stop(e); alternarFoco(linea.id); });
    items.push({ ruta, casing, poly, latlngs: ruta.paths.flat() });
  }
  rutasPorLinea.set(linea.id, items);
}

/* re-aplica el estilo que corresponde a TODAS las rutas de una linea
   segun visibilidad, foco y tema */
function reestilarLinea(id) {
  const linea = lineaPorId.get(id);
  const items = rutasPorLinea.get(id);
  const hayFoco = estado.enfocada !== null;
  const esFoco = estado.enfocada === id;
  for (const it of items) {
    const rutaOn = estado.visibles.has(id) && !(esFoco && estado.rutasApagadas.has(it.ruta.id));
    if (!rutaOn) {
      mapa.removeLayer(it.poly);
      mapa.removeLayer(it.casing);
      continue;
    }
    if (!mapa.hasLayer(it.poly)) { it.casing.addTo(mapa); it.poly.addTo(mapa); }
    it.casing.setStyle({ color: CASING[temaActual()] });
    if (!hayFoco) {
      it.poly.setStyle({ color: colorLinea(linea), weight: 3.4, opacity: 1 });
      it.casing.setStyle({ opacity: 0.85, weight: 8 });
    } else if (esFoco) {
      it.poly.setStyle({ color: colorLinea(linea), weight: 5, opacity: 1 });
      it.casing.setStyle({ opacity: 0.95, weight: 10 });
      it.poly.bringToFront();
    } else {
      it.poly.setStyle({ color: colorLinea(linea), weight: 2.4, opacity: 0.14 });
      it.casing.setStyle({ opacity: 0, weight: 6 });
    }
  }
}
function reestilarTodo() {
  for (const l of LINEAS_DATA) reestilarLinea(l.id);
}

/* ── Animación de sentido (foco) ──────────────────────────────── */
const anim = { overlays: [], dots: [], raf: null, t0: 0 };

function limpiarAnimacion() {
  if (anim.raf) cancelAnimationFrame(anim.raf);
  anim.raf = null;
  for (const o of anim.overlays) mapa.removeLayer(o);
  for (const d of anim.dots) { mapa.removeLayer(d.dot); mapa.removeLayer(d.halo); }
  anim.overlays = [];
  anim.dots = [];
}

function armarAnimacion(id) {
  limpiarAnimacion();
  const linea = lineaPorId.get(id);
  const items = rutasPorLinea.get(id).filter(
    (it) => mapa.hasLayer(it.poly));
  for (const it of items) {
    // dashes blancos fluyendo en el sentido de circulacion
    const overlay = L.polyline(it.poly.getLatLngs(), {
      pane: "foco", color: "#ffffff", weight: 2.4, opacity: 0.95,
      dashArray: "3 15", className: "linea-flujo", interactive: false,
      lineCap: "round",
    }).addTo(mapa);
    anim.overlays.push(overlay);

    // punto viajero: precomputar distancias acumuladas
    const pts = it.latlngs.map(([la, ln]) => L.latLng(la, ln));
    const acum = [0];
    for (let i = 1; i < pts.length; i++) acum.push(acum[i - 1] + pts[i - 1].distanceTo(pts[i]));
    const total = acum[acum.length - 1];
    if (total < 50) continue;
    const halo = L.circleMarker(pts[0], {
      pane: "foco", radius: 11, color: colorLinea(linea), weight: 2.5,
      fill: false, className: "dot-viajero-halo", interactive: false,
    }).addTo(mapa);
    const dot = L.circleMarker(pts[0], {
      pane: "foco", radius: 5.5, color: "#ffffff", weight: 2,
      fillColor: colorLinea(linea), fillOpacity: 1, interactive: false,
    }).addTo(mapa);
    // duracion proporcional al largo, entre 14 y 38 s
    const dur = Math.min(38000, Math.max(14000, total / 0.45));
    anim.dots.push({ pts, acum, total, dur, dot, halo, idx: 1, offset: Math.random() * 0.35 });
  }
  if (anim.dots.length) {
    anim.t0 = performance.now();
    anim.raf = requestAnimationFrame(pasoAnimacion);
  }
}

function pasoAnimacion(now) {
  for (const d of anim.dots) {
    const p = ((now - anim.t0) / d.dur + d.offset) % 1;
    const objetivo = p * d.total;
    if (d.acum[d.idx - 1] > objetivo) d.idx = 1; // reinicio de vuelta
    while (d.idx < d.acum.length - 1 && d.acum[d.idx] < objetivo) d.idx++;
    const a = d.acum[d.idx - 1], b = d.acum[d.idx];
    const f = b > a ? (objetivo - a) / (b - a) : 0;
    const p1 = d.pts[d.idx - 1], p2 = d.pts[d.idx];
    const pos = L.latLng(p1.lat + (p2.lat - p1.lat) * f, p1.lng + (p2.lng - p1.lng) * f);
    d.dot.setLatLng(pos);
    d.halo.setLatLng(pos);
  }
  anim.raf = requestAnimationFrame(pasoAnimacion);
}

/* ── Foco de línea ────────────────────────────────────────────── */
function alternarFoco(id) {
  if (estado.enfocada === id) desenfocar();
  else enfocar(id);
}

function enfocar(id) {
  estado.enfocada = id;
  estado.rutasApagadas.clear();
  if (!estado.visibles.has(id)) {
    estado.visibles.add(id); // enfocar una oculta la re-muestra
  }
  reestilarTodo();
  armarAnimacion(id);
  actualizarPanelFoco();
  const bounds = boundsDeLinea(id);
  if (bounds) mapa.flyToBounds(bounds, { padding: [46, 46], duration: 0.7 });
  if (window.matchMedia("(max-width: 860px)").matches) cerrarPanelMovil();
}

function desenfocar() {
  estado.enfocada = null;
  estado.rutasApagadas.clear();
  limpiarAnimacion();
  reestilarTodo();
  actualizarPanelFoco();
}

function boundsDeLinea(id) {
  let b = null;
  for (const it of rutasPorLinea.get(id)) {
    if (!mapa.hasLayer(it.poly)) continue;
    b = b ? b.extend(it.poly.getBounds()) : L.latLngBounds(it.poly.getBounds().getSouthWest(), it.poly.getBounds().getNorthEast());
  }
  return b;
}

/* ── Panel: lista de líneas ───────────────────────────────────── */
const listaLineas = document.getElementById("lista-lineas");
const filasPorId = new Map();

const ICONO_OJO = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>';
const FLECHAS = { ida: "→", vuelta: "←", circular: "↻", unico: "→" };

for (const linea of LINEAS_DATA) {
  const li = document.createElement("li");
  li.className = "linea-row";
  li.dataset.id = linea.id;
  const fg = colorChipTexto(linea.color);
  const pills = linea.rutas.map((r) =>
    `<button class="pill sentido activo" data-ruta="${esc(r.id)}" title="${esc(r.cartel || linea.nombre)}">` +
    `${FLECHAS[r.tipo] || "→"} ${esc(r.sentido)}</button>`
  ).join("");
  const carteles = linea.rutas.some((r) => r.cartel)
    ? `<p class="detalle-cartel">${linea.rutas.filter((r) => r.cartel).map((r) => esc(`${r.sentido}: ${r.cartel}`)).join(" · ")}</p>`
    : "";
  li.innerHTML =
    `<div class="linea-main">` +
      `<span class="chip" style="--c:${linea.color};--chip-fg:${fg}">${esc(linea.id)}</span>` +
      `<span class="linea-nombre">${esc(linea.nombre)}</span>` +
      `<button class="btn-ojo" title="Mostrar u ocultar línea ${esc(linea.id)}" aria-label="Mostrar u ocultar línea ${esc(linea.id)}">${ICONO_OJO}</button>` +
    `</div>` +
    `<div class="linea-detalle">${pills}${carteles}</div>`;
  listaLineas.appendChild(li);
  filasPorId.set(linea.id, li);

  li.querySelector(".linea-main").addEventListener("click", (e) => {
    if (e.target.closest(".btn-ojo")) return;
    alternarFoco(linea.id);
  });
  li.querySelector(".btn-ojo").addEventListener("click", () => {
    const visible = estado.visibles.has(linea.id);
    if (visible) {
      estado.visibles.delete(linea.id);
      if (estado.enfocada === linea.id) desenfocar();
    } else {
      estado.visibles.add(linea.id);
    }
    reestilarLinea(linea.id);
    actualizarPanelFoco();
  });
  li.querySelectorAll(".pill.sentido").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rid = btn.dataset.ruta;
      if (estado.rutasApagadas.has(rid)) estado.rutasApagadas.delete(rid);
      else {
        // no permitir apagar la ultima ruta visible de la linea enfocada
        const encendidas = linea.rutas.filter((r) => !estado.rutasApagadas.has(r.id));
        if (encendidas.length <= 1) return;
        estado.rutasApagadas.add(rid);
      }
      btn.classList.toggle("activo", !estado.rutasApagadas.has(rid));
      reestilarLinea(linea.id);
      if (estado.enfocada === linea.id) armarAnimacion(linea.id);
    });
  });
}

function actualizarPanelFoco() {
  for (const [id, li] of filasPorId) {
    li.classList.toggle("enfocada", estado.enfocada === id);
    li.classList.toggle("oculta", !estado.visibles.has(id));
    if (estado.enfocada !== id) {
      li.querySelectorAll(".pill.sentido").forEach((b) => b.classList.add("activo"));
    }
  }
}

document.getElementById("btn-todas").addEventListener("click", () => {
  LINEAS_DATA.forEach((l) => estado.visibles.add(l.id));
  reestilarTodo();
  actualizarPanelFoco();
});
document.getElementById("btn-ninguna").addEventListener("click", () => {
  estado.visibles.clear();
  if (estado.enfocada) desenfocar();
  reestilarTodo();
  actualizarPanelFoco();
});

/* ── Paradas ──────────────────────────────────────────────────── */
const grupoParadas = L.layerGroup().addTo(mapa);
const marcadoresParadas = new Map(); // id -> marker
const COLOR_PARADA = { light: "#3a3935", dark: "#e9e7df" };

function radioParadas() {
  const z = mapa.getZoom();
  return z >= 16 ? 5.5 : z >= 14.5 ? 4 : z >= 13 ? 3 : 2.2;
}

function popupParada(p) {
  const attr = (nombre, val) =>
    `<span class="pop-attr ${val ? "si" : ""}">${val ? "✓" : "✗"} ${nombre}</span>`;
  const esquina = p.esquina ? ` <span style="color:var(--muted)">esq.</span> ${esc(p.esquina)}` : "";
  return `<p class="pop-titulo">Parada ${esc(p.id)}</p>` +
         `<p class="pop-sub">${esc(p.calle || "Calle sin nombre")}${esquina}</p>` +
         `<div class="pop-chips">${attr("Refugio", p.refugio)}${attr("Cartel", p.cartel)}${attr("Poste", p.poste)}</div>`;
}

for (const p of PARADAS_DATA) {
  const m = L.circleMarker([p.lat, p.lng], {
    renderer: rendererParadas, pane: "paradas",
    radius: 3, weight: 1.1,
    color: CASING[temaActual() === "dark" ? "dark" : "light"],
    fillColor: COLOR_PARADA[temaActual()], fillOpacity: 0.92, opacity: 0.9,
  });
  m.bindPopup(() => popupParada(p), { closeButton: true });
  m.bindTooltip(
    () => `<strong>Parada ${esc(p.id)}</strong><br><span class="tt-sub">${esc(p.calle || "s/n")}${p.esquina ? " esq. " + esc(p.esquina) : ""}</span>`,
    { className: "tt-parada", direction: "top", offset: [0, -4], opacity: 1 });
  marcadoresParadas.set(p.id, m);
}

function pasaFiltros(p) {
  for (const campo of ["refugio", "cartel", "poste"]) {
    const f = estado.filtros[campo];
    if (f === "si" && !p[campo]) return false;
    if (f === "no" && p[campo]) return false;
  }
  return true;
}

function aplicarFiltrosParadas() {
  grupoParadas.clearLayers();
  let n = 0;
  if (estado.paradasOn) {
    const r = radioParadas();
    for (const p of PARADAS_DATA) {
      if (!pasaFiltros(p)) continue;
      const m = marcadoresParadas.get(p.id);
      m.setRadius(r);
      grupoParadas.addLayer(m);
      n++;
    }
  }
  const cont = document.getElementById("conteo-paradas");
  cont.innerHTML = estado.paradasOn
    ? `Mostrando <strong>${n}</strong> de ${PARADAS_DATA.length} paradas`
    : "Capa de paradas apagada";
  document.getElementById("seccion-paradas").classList.toggle("apagada", !estado.paradasOn);
}

function reestilarParadas() {
  const fill = COLOR_PARADA[temaActual()];
  const ring = CASING[temaActual() === "dark" ? "dark" : "light"];
  for (const m of marcadoresParadas.values()) m.setStyle({ fillColor: fill, color: ring });
}

mapa.on("zoomend", () => {
  const r = radioParadas();
  grupoParadas.eachLayer((m) => m.setRadius(r));
});

document.getElementById("chk-paradas").addEventListener("change", (e) => {
  estado.paradasOn = e.target.checked;
  aplicarFiltrosParadas();
});

document.querySelectorAll(".filtro-fila").forEach((fila) => {
  const campo = fila.dataset.campo;
  fila.querySelectorAll(".seg").forEach((btn) => {
    btn.addEventListener("click", () => {
      estado.filtros[campo] = btn.dataset.val;
      fila.querySelectorAll(".seg").forEach((b) => b.classList.toggle("activo", b === btn));
      aplicarFiltrosParadas();
    });
  });
});

/* ── Geolocalización ──────────────────────────────────────────── */
/* color concreto: var(--geoloc) no funciona en atributos SVG de Leaflet */
function geoColor() { return temaActual() === "dark" ? "#3987e5" : "#2a78d6"; }
let geoMarcadores = [];
function limpiarGeo() {
  geoMarcadores.forEach((m) => mapa.removeLayer(m));
  geoMarcadores = [];
  document.getElementById("tarjeta-cercanas").hidden = true;
}

function ubicarme() {
  if (!("geolocation" in navigator)) {
    toast("Este navegador no soporta geolocalización.");
    return;
  }
  toast("Buscando tu ubicación…", 8000);
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      limpiarGeo();
      document.getElementById("toast").hidden = true;
      const { latitude: lat, longitude: lng, accuracy } = pos.coords;
      const aqui = L.latLng(lat, lng);
      const precision = L.circle(aqui, {
        radius: Math.min(accuracy, 400), color: geoColor(),
        weight: 1, opacity: 0.5, fillColor: geoColor(), fillOpacity: 0.12, interactive: false,
      }).addTo(mapa);
      const halo = L.circleMarker(aqui, {
        radius: 13, color: geoColor(), weight: 2.5, fill: false,
        className: "geo-halo", interactive: false,
      }).addTo(mapa);
      const punto = L.circleMarker(aqui, {
        radius: 6.5, color: "#ffffff", weight: 2.5,
        fillColor: geoColor(), fillOpacity: 1,
      }).bindTooltip("Estás acá", { direction: "top", className: "tt-parada", offset: [0, -6] }).addTo(mapa);
      geoMarcadores.push(precision, halo, punto);

      // 5 paradas mas cercanas
      const cercanas = PARADAS_DATA
        .map((p) => ({ p, d: aqui.distanceTo([p.lat, p.lng]) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 5);
      const ol = document.getElementById("lista-cercanas");
      ol.innerHTML = "";
      for (const { p, d } of cercanas) {
        const anillo = L.circleMarker([p.lat, p.lng], {
          radius: 9, color: geoColor(), weight: 2.5, fill: false, interactive: false,
        }).addTo(mapa);
        geoMarcadores.push(anillo);
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.innerHTML =
          `<span class="cercana-nombre">Parada ${esc(p.id)} · ${esc(p.calle || "s/n")}${p.esquina ? " esq. " + esc(p.esquina) : ""}</span>` +
          `<span class="cercana-dist">${fmtDist(d)}</span>`;
        btn.addEventListener("click", () => {
          mapa.flyTo([p.lat, p.lng], Math.max(mapa.getZoom(), 16), { duration: 0.6 });
          const m = marcadoresParadas.get(p.id);
          if (m && grupoParadas.hasLayer(m)) m.openPopup();
          else L.popup({ closeButton: true }).setLatLng([p.lat, p.lng]).setContent(popupParada(p)).openOn(mapa);
        });
        li.appendChild(btn);
        ol.appendChild(li);
      }
      document.getElementById("tarjeta-cercanas").hidden = false;
      mapa.flyTo(aqui, Math.max(mapa.getZoom(), 15), { duration: 0.8 });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        toast(location.protocol === "file:"
          ? "El navegador bloquea la geolocalización al abrir el archivo directamente. Probá servirlo por http(s)."
          : "Permiso de ubicación denegado.");
      } else {
        toast("No se pudo obtener tu ubicación.");
      }
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }
  );
}
document.getElementById("btn-cerrar-cercanas").addEventListener("click", limpiarGeo);

/* ── Controles del mapa (base + acciones) ─────────────────────── */
const CtrlMapa = L.Control.extend({
  options: { position: "topright" },
  onAdd() {
    const div = L.DomUtil.create("div", "ctrl-mapa");
    div.innerHTML =
      `<div class="ctrl-grupo" role="group" aria-label="Mapa base">` +
        `<button id="btn-base-mapa" class="activo" title="Mapa ARGENMAP">Mapa</button>` +
        `<button id="btn-base-sat" title="Imagen satelital">Satélite</button>` +
      `</div>` +
      `<div class="ctrl-grupo vertical">` +
        `<button id="btn-ubicarme" title="Mi ubicación y paradas cercanas" aria-label="Mi ubicación">` +
          `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="8"/><path d="M12 1.5V4m0 16v2.5M1.5 12H4m16 0h2.5"/></svg>` +
        `</button>` +
        `<button id="btn-encuadre" title="Ver toda la red" aria-label="Ver toda la red">` +
          `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>` +
        `</button>` +
      `</div>`;
    L.DomEvent.disableClickPropagation(div);
    L.DomEvent.disableScrollPropagation(div);
    return div;
  },
});
mapa.addControl(new CtrlMapa());

document.getElementById("btn-base-mapa").addEventListener("click", () => {
  baseActiva = "mapa";
  document.getElementById("btn-base-mapa").classList.add("activo");
  document.getElementById("btn-base-sat").classList.remove("activo");
  actualizarBase();
});
document.getElementById("btn-base-sat").addEventListener("click", () => {
  baseActiva = "satelite";
  document.getElementById("btn-base-sat").classList.add("activo");
  document.getElementById("btn-base-mapa").classList.remove("activo");
  actualizarBase();
});
document.getElementById("btn-ubicarme").addEventListener("click", ubicarme);

let boundsRed = null;
for (const items of rutasPorLinea.values()) {
  for (const it of items) {
    const b = L.polyline(it.latlngs).getBounds();
    boundsRed = boundsRed ? boundsRed.extend(b) : b;
  }
}
document.getElementById("btn-encuadre").addEventListener("click", () => {
  if (estado.enfocada) desenfocar();
  mapa.flyToBounds(boundsRed, { padding: [30, 30], duration: 0.8 });
});

/* click en el mapa vacio: quitar foco */
mapa.on("click", () => { if (estado.enfocada) desenfocar(); });

/* ── Tema: botón ──────────────────────────────────────────────── */
function reestilarChips() {
  for (const [id, li] of filasPorId) {
    const c = colorLinea(lineaPorId.get(id));
    const chip = li.querySelector(".chip");
    chip.style.setProperty("--c", c);
    chip.style.setProperty("--chip-fg", colorChipTexto(c));
  }
}
document.getElementById("btn-tema").addEventListener("click", () => {
  aplicarTema(temaActual() === "dark" ? "light" : "dark");
  actualizarBase();
  reestilarTodo();
  reestilarParadas();
  reestilarChips();
  if (estado.enfocada) armarAnimacion(estado.enfocada);
});
reestilarChips(); // el tema inicial puede ser oscuro

/* ── Panel móvil ──────────────────────────────────────────────── */
const panel = document.getElementById("panel");
document.getElementById("btn-panel").addEventListener("click", () => {
  panel.classList.toggle("abierto");
});
function cerrarPanelMovil() { panel.classList.remove("abierto"); }
mapa.on("dragstart", cerrarPanelMovil);

/* ── Stats + arranque ─────────────────────────────────────────── */
(function initStats() {
  const nRutas = LINEAS_DATA.reduce((acc, l) => acc + l.rutas.length, 0);
  document.getElementById("stats-row").innerHTML =
    `<span><strong>${LINEAS_DATA.length}</strong> líneas</span>` +
    `<span><strong>${nRutas}</strong> recorridos</span>` +
    `<span><strong>${PARADAS_DATA.length}</strong> paradas</span>`;
})();

mapa.fitBounds(boundsRed, { padding: [24, 24] });
aplicarFiltrosParadas();
actualizarPanelFoco();
