# Transporte Público 2026 — Comodoro Rivadavia · Visualizador de líneas y paradas

Mapa interactivo con las 21 líneas de colectivo y las 979 paradas de
transporte público de Comodoro Rivadavia, sobre cartografía ARGENMAP del
Instituto Geográfico Nacional (IGN).

**Ver el visualizador en vivo:** https://datospublicosmcr.github.io/recorridos2026/

## Qué tiene

- 21 líneas (41 recorridos ida/vuelta/circulares), cada una con color propio
  y sentido de circulación animado al enfocarla.
- Capa de 979 paradas con filtros por refugio, cartel y poste.
- Geolocalización: mostrá tu posición y las paradas más cercanas.
- Tema claro/oscuro (con ARGENMAP oscuro oficial del IGN) y vista satelital.
- Responsive: funciona igual en escritorio y celular.

## Estructura del repositorio

```
docs/                 el visualizador — esta carpeta es la que sirve GitHub Pages
  index.html
  css/estilos.css
  js/app.js
  data/lineas.js       recorridos, generados desde kmz_lineas/
  data/paradas.js      paradas, generadas desde el KML 2023
  LEEME.txt

kmz_lineas/            fuente: recorridos en KMZ (Google Earth Pro), uno por línea/sentido
paradas-transporte-publico-2023.kml   fuente: paradas con calle, esquina, poste, cartel, refugio
numeros_lineas.xlsx     fuente: nombres/carteles por línea
palette.json            paleta de 21 colores por línea (claro/oscuro), validada para daltonismo
build_data.py            script que regenera docs/data/*.js a partir de las fuentes
```

## Actualizar los datos

Si cambian los recorridos o las paradas, reemplazá los archivos fuente y
corré:

```
python build_data.py
```

Esto regenera `docs/data/lineas.js` y `docs/data/paradas.js`. Los colores
por línea salen de `palette.json`.

> La línea "9A Barrio Arenales" figura en `numeros_lineas.xlsx` pero no
> tiene KMZ de recorrido, por eso no aparece en el visualizador.

## Fuentes de datos

- Base cartográfica: [ARGENMAP](https://www.ign.gob.ar), Instituto
  Geográfico Nacional (IGN), con datos de OpenStreetMap.
- Imagen satelital: Esri World Imagery.
- Recorridos: Dirección General de Transporte (DGT).
- Paradas 2023: Dirección General de Modernización e Investigación
  Territorial (DGMIT) / Dirección General de Transporte (DGT).
