-- Torre de control: novedades de los choferes (se le rompió el auto, accidente, se retira antes…)
-- y el aviso por WhatsApp al grupo de reprogramadores, que manda la PC de Planet.
--   mensaje       el texto que sale, armado al cargarla (con los paquetes en camino)
--   aviso_estado  '' (sin aviso) | pendiente | enviado | error
CREATE TABLE IF NOT EXISTS torre_novedades (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha         TEXT NOT NULL,
  cid           TEXT NOT NULL,
  chofer        TEXT NOT NULL,
  tipo          TEXT NOT NULL,
  detalle       TEXT NOT NULL DEFAULT '',
  en_camino     INTEGER NOT NULL DEFAULT 0,
  mensaje       TEXT NOT NULL DEFAULT '',
  cargo         TEXT NOT NULL,
  cargado_en    INTEGER NOT NULL,
  aviso_estado  TEXT NOT NULL DEFAULT '',
  aviso_en      INTEGER NOT NULL DEFAULT 0,
  aviso_detalle TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS torre_novedades_fecha ON torre_novedades (fecha, id);
