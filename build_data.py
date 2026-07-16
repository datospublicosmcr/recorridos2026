# -*- coding: utf-8 -*-
"""
Procesa los datos crudos del transporte de Comodoro Rivadavia y genera
los archivos de datos JS que consume el visualizador.

Entradas:
  - kmz_lineas/*.kmz            (recorridos dibujados en Google Earth Pro)
  - paradas-transporte-publico-2023.kml
  - numeros_lineas.xlsx         (nombres/carteles; curados abajo con tildes)

Salidas:
  - docs/data/lineas.js   -> const LINEAS_DATA = [...]
  - docs/data/paradas.js  -> const PARADAS_DATA = [...]

Se generan como constantes JS (no JSON via fetch) para que el visualizador
funcione abierto con doble clic (file://) o servido por GitHub Pages desde docs/.
"""
import json
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

BASE = Path(__file__).parent
KMZ_DIR = BASE / "kmz_lineas"
PARADAS_KML = BASE / "paradas-transporte-publico-2023.kml"
OUT_DIR = BASE / "docs" / "data"

NS = {"kml": "http://www.opengis.net/kml/2.2"}

# ---------------------------------------------------------------------------
# Metadatos curados: numero de linea -> nombre (de numeros_lineas.xlsx, con
# tildes restituidas) y archivo kmz -> etiqueta de sentido/ramal.
# La linea 9A del Excel no tiene KMZ, queda excluida.
# ---------------------------------------------------------------------------
LINEAS_META = {
    "1":  "Centro - Abasolo",
    "2":  "Centro - Abasolo",
    "3":  "Bº Industrial - Centro",
    "4":  "Bº Industrial - Centro",
    "5":  "Bº Industrial - Centro",
    "5U": "Bº Industrial - Las Orquídeas (Universidad)",
    "6":  "Circular Centro - Mosconi - Stella Maris",
    "7":  "Centro - Laprida",
    "8":  "Palazzo - Standart",
    "9":  "Centro - Industrial",
    "12": "Centro - Moure",
    "13": "Zona Norte",
    "14": "Bella Vista Sur - Fracción 14/15 - Cerro Solo",
    "15": "Los Tres Pinos - Cordón Forestal",
    "16": "Centro - Saavedra",
    "17": "Directo Ciudadela",
    "18": "Standart - Restinga Alí - Fortín Chacabuco",
    "19": "Directo Caleta",
    "20": "Stella Maris - Hospital Alvear",
    "21": "Ciudadela - Don Bosco",
    "22": "Standart - Fortín Chacabuco - Don Bosco",
}

# archivo -> (linea, etiqueta de recorrido, tipo de sentido)
# tipo: 'ida' | 'vuelta' | 'circular' | 'unico'  (para estilo de animacion)
RUTAS_META = {
    "linea_01_ida.kmz":                      ("1", "Ida", "ida"),
    "linea_01_vuelta.kmz":                   ("1", "Vuelta", "vuelta"),
    "linea_02_ida.kmz":                      ("2", "Ida", "ida"),
    "linea_02_vuelta.kmz":                   ("2", "Vuelta", "vuelta"),
    "linea_03_ida.kmz":                      ("3", "Ida", "ida"),
    "linea_03_vuelta.kmz":                   ("3", "Vuelta", "vuelta"),
    "linea_04_ida.kmz":                      ("4", "Ida", "ida"),
    "linea_04_vuelta.kmz":                   ("4", "Vuelta", "vuelta"),
    "linea_05_ida.kmz":                      ("5", "Ida", "ida"),
    "linea_05_vuelta.kmz":                   ("5", "Vuelta", "vuelta"),
    "linea_05_universidad_ida_y_vuelta.kmz": ("5U", "Ida y vuelta", "circular"),
    "linea_06_circular_ah.kmz":              ("6", "Circular antihoraria (AH)", "circular"),
    "linea_06_circular_h.kmz":               ("6", "Circular horaria (H)", "circular"),
    "linea_07_ida.kmz":                      ("7", "Ida", "ida"),
    "linea_07_vuelta.kmz":                   ("7", "Vuelta", "vuelta"),
    "linea_08_ah_s-palazzo.kmz":             ("8", "Standart → Palazzo", "ida"),
    "linea_08_h_palazzo-s.kmz":              ("8", "Palazzo → Standart", "vuelta"),
    "linea_09_ida.kmz":                      ("9", "Ida", "ida"),
    "linea_09_vuelta.kmz":                   ("9", "Vuelta", "vuelta"),
    "linea_12_ida.kmz":                      ("12", "Ida", "ida"),
    "linea_12_vuelta.kmz":                   ("12", "Vuelta", "vuelta"),
    "linea_13_ida.kmz":                      ("13", "Ida", "ida"),
    "linea_13_vuelta.kmz":                   ("13", "Vuelta", "vuelta"),
    "linea_14_ida.kmz":                      ("14", "Ida", "ida"),
    "linea_14_vuelta.kmz":                   ("14", "Vuelta", "vuelta"),
    "linea_15_ida.kmz":                      ("15", "Ida", "ida"),
    "linea_15_vuelta.kmz":                   ("15", "Vuelta", "vuelta"),
    "linea_16_saav_ida.kmz":                 ("16", "Ida", "ida"),
    "linea_16_saav_vuelta.kmz":              ("16", "Vuelta", "vuelta"),
    "linea_17_ida.kmz":                      ("17", "Ida", "ida"),
    "linea_17_vuelta.kmz":                   ("17", "Vuelta", "vuelta"),
    "linea_18_ida.kmz":                      ("18", "Ida", "ida"),
    "linea_18_vuelta.kmz":                   ("18", "Vuelta", "vuelta"),
    "linea_19_ida.kmz":                      ("19", "Ida", "ida"),
    "linea_19_vuelta.kmz":                   ("19", "Vuelta", "vuelta"),
    "linea_20_hospitales_norte.kmz":         ("20", "Hospitales Norte", "ida"),
    "linea_20_hospitales_sur.kmz":           ("20", "Hospitales Sur", "vuelta"),
    "linea_21_este.kmz":                     ("21", "Este", "ida"),
    "linea_21_oeste.kmz":                    ("21", "Oeste", "vuelta"),
    "linea_22_chaca_ida.kmz":                ("22", "Ida", "ida"),
    "linea_22_chaca_vuelta.kmz":             ("22", "Vuelta", "vuelta"),
}

# Carteles especificos por recorrido (cuando el Excel diferencia por sentido)
CARTELES_RUTA = {
    ("6", "Circular antihoraria (AH)"): "Centro - Stella Maris - Mosconi - Centro",
    ("6", "Circular horaria (H)"):      "Centro - Mosconi - Stella Maris - Centro",
    ("8", "Standart → Palazzo"):        "Standart - Palazzo",
    ("8", "Palazzo → Standart"):        "Palazzo - Standart",
}

ORDEN_LINEAS = ["1", "2", "3", "4", "5", "5U", "6", "7", "8", "9", "12", "13",
                "14", "15", "16", "17", "18", "19", "20", "21", "22"]

# Paleta categórica (ver validacion en el reporte de build). Asignada de forma
# que lineas numericamente vecinas reciban tonos bien separados.
PALETA = {}  # se completa desde palette.json si existe, sino fallback
PALETTE_FILE = BASE / "palette.json"


def parse_coords_text(text):
    """'lon,lat,alt lon,lat,alt ...' -> [[lat, lng], ...] redondeado a 6 dec."""
    pts = []
    for token in text.split():
        parts = token.split(",")
        if len(parts) >= 2:
            lon, lat = float(parts[0]), float(parts[1])
            pts.append([round(lat, 6), round(lon, 6)])
    # dedup de puntos consecutivos identicos tras el redondeo
    out = [pts[0]] if pts else []
    for p in pts[1:]:
        if p != out[-1]:
            out.append(p)
    return out


def extract_paths_from_kmz(path):
    """Devuelve lista de caminos [[lat,lng],...] de LineStrings y LinearRings."""
    with zipfile.ZipFile(path) as zf:
        kml_name = next(n for n in zf.namelist() if n.lower().endswith(".kml"))
        root = ET.fromstring(zf.read(kml_name))
    paths = []
    for tag in ("LineString", "LinearRing"):
        for geom in root.iter(f"{{{NS['kml']}}}{tag}"):
            coords_el = geom.find(f"{{{NS['kml']}}}coordinates")
            if coords_el is not None and coords_el.text and coords_el.text.strip():
                pts = parse_coords_text(coords_el.text)
                if len(pts) >= 2:
                    paths.append(pts)
    return paths


def build_lineas():
    lineas = {lid: {"id": lid, "nombre": LINEAS_META[lid], "rutas": []}
              for lid in ORDEN_LINEAS}
    problemas = []
    for fname, (lid, etiqueta, tipo) in RUTAS_META.items():
        f = KMZ_DIR / fname
        if not f.exists():
            problemas.append(f"FALTA {fname}")
            continue
        paths = extract_paths_from_kmz(f)
        if not paths:
            problemas.append(f"SIN GEOMETRIA {fname}")
            continue
        n_puntos = sum(len(p) for p in paths)
        cartel = CARTELES_RUTA.get((lid, etiqueta))
        ruta = {
            "id": f"{lid}-{re.sub(r'[^a-z0-9]+', '-', etiqueta.lower())}",
            "sentido": etiqueta,
            "tipo": tipo,
            "paths": paths,
        }
        if cartel:
            ruta["cartel"] = cartel
        lineas[lid]["rutas"].append(ruta)
        print(f"  {fname}: {len(paths)} tramo(s), {n_puntos} puntos")
    resultado = [lineas[lid] for lid in ORDEN_LINEAS if lineas[lid]["rutas"]]
    return resultado, problemas


DESC_FIELDS = {
    "id": r"ID:\s*</strong>\s*([^<]*)",
    "calle": r"Calle:\s*</strong>\s*([^<]*)",
    "esquina": r"Esquina:\s*</strong>\s*([^<]*)",
    "poste": r"Poste:\s*</strong>\s*([^<]*)",
    "cartel": r"Cartel:\s*</strong>\s*([^<]*)",
    "refugio": r"Reg?ufio:\s*</strong>\s*([^<]*)",  # 'Regufio' sic en la fuente
}


def si_no(v):
    return v.strip().lower() in ("si", "sí", "s")


def build_paradas():
    root = ET.fromstring(PARADAS_KML.read_text(encoding="utf-8"))
    paradas = []
    sin_coord = 0
    for pm in root.iter(f"{{{NS['kml']}}}Placemark"):
        point = pm.find(f".//{{{NS['kml']}}}Point/{{{NS['kml']}}}coordinates")
        if point is None or not (point.text and point.text.strip()):
            sin_coord += 1
            continue
        lon, lat = point.text.strip().split(",")[:2]
        desc_el = pm.find(f"{{{NS['kml']}}}description")
        desc = desc_el.text if desc_el is not None and desc_el.text else ""
        campos = {}
        for key, rx in DESC_FIELDS.items():
            m = re.search(rx, desc)
            campos[key] = m.group(1).strip() if m else ""
        name_el = pm.find(f"{{{NS['kml']}}}name")
        pid = campos["id"] or (name_el.text.strip() if name_el is not None and name_el.text else "")
        paradas.append({
            "id": int(pid) if pid.isdigit() else pid,
            "lat": round(float(lat), 6),
            "lng": round(float(lon), 6),
            "calle": campos["calle"],
            "esquina": campos["esquina"],
            "poste": si_no(campos["poste"]),
            "cartel": si_no(campos["cartel"]),
            "refugio": si_no(campos["refugio"]),
        })
    return paradas, sin_coord


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    paleta = {}
    if PALETTE_FILE.exists():
        paleta = json.loads(PALETTE_FILE.read_text(encoding="utf-8"))

    print("Procesando lineas...")
    lineas, problemas = build_lineas()
    for l in lineas:
        c = paleta.get(l["id"], {})
        l["color"] = c.get("light", "#888888")
        l["colorDark"] = c.get("dark", l["color"])
    print(f"  -> {len(lineas)} lineas, {sum(len(l['rutas']) for l in lineas)} recorridos")
    for p in problemas:
        print(f"  !! {p}")

    print("Procesando paradas...")
    paradas, sin_coord = build_paradas()
    con_refugio = sum(1 for p in paradas if p["refugio"])
    print(f"  -> {len(paradas)} paradas ({con_refugio} con refugio, {sin_coord} sin coordenadas)")

    lineas_js = ("// Generado por build_data.py — no editar a mano.\n"
                 "// Recorridos de colectivos de Comodoro Rivadavia (fuente: kmz_lineas/*.kmz)\n"
                 "const LINEAS_DATA = " + json.dumps(lineas, ensure_ascii=False, separators=(",", ":")) + ";\n")
    (OUT_DIR / "lineas.js").write_text(lineas_js, encoding="utf-8")

    paradas_js = ("// Generado por build_data.py — no editar a mano.\n"
                  "// Paradas de transporte publico 2023 (fuente: paradas-transporte-publico-2023.kml)\n"
                  "const PARADAS_DATA = " + json.dumps(paradas, ensure_ascii=False, separators=(",", ":")) + ";\n")
    (OUT_DIR / "paradas.js").write_text(paradas_js, encoding="utf-8")

    print(f"OK -> {OUT_DIR / 'lineas.js'} ({(OUT_DIR / 'lineas.js').stat().st_size // 1024} KB)")
    print(f"OK -> {OUT_DIR / 'paradas.js'} ({(OUT_DIR / 'paradas.js').stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
