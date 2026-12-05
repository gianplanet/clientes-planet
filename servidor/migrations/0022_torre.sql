-- Torre de control: seguimiento de choferes en vivo con datos de Lightdata (En mano RUT).
--
-- Quién la ve: gente de Planet o de "Solo secciones" con torre = 1 (se tilda en Usuarios).
ALTER TABLE usuarios ADD COLUMN torre INTEGER NOT NULL DEFAULT 0;

-- Una fila por día. Se reescribe en cada lectura (cada 5 minutos) para escribir poco:
--   choferes  JSON { idChofer: { nombre, asig, camino, ent, ne, ..., ultimo, primer } }
--   nombres   JSON { idChofer: nombre } (de Ruteate, una vez por día)
--   revisados JSON [idChofer] choferes cuyos no entregados ya se buscaron
--   pendientes JSON [idChofer] choferes con no entregados nuevos que quedaron para la próxima lectura
CREATE TABLE IF NOT EXISTS torre_dia (
  fecha       TEXT PRIMARY KEY,                 -- "aaaa-mm-dd" (Argentina)
  choferes    TEXT NOT NULL DEFAULT '{}',
  nombres     TEXT NOT NULL DEFAULT '{}',
  revisados   TEXT NOT NULL DEFAULT '[]',
  pendientes  TEXT NOT NULL DEFAULT '[]',
  desde       INTEGER NOT NULL DEFAULT 0,       -- primera lectura del día (ms)
  ultima      INTEGER NOT NULL DEFAULT 0,       -- última lectura buena (ms)
  intento     INTEGER NOT NULL DEFAULT 0,       -- último intento, bueno o no (ms)
  segundos    REAL NOT NULL DEFAULT 0,          -- cuánto tardó Lightdata en la última
  vacias      INTEGER NOT NULL DEFAULT 0,       -- lecturas seguidas sin nadie en la calle
  cortado     INTEGER NOT NULL DEFAULT 0,       -- 1 = ya no queda nadie: no se lee más hoy
  mensaje     TEXT NOT NULL DEFAULT ''          -- último error o aviso del lector
);

-- Lo que fue pasando (para Actividad y para el detalle del chofer)
CREATE TABLE IF NOT EXISTS torre_eventos (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha   TEXT NOT NULL,
  cuando  INTEGER NOT NULL,                     -- ms
  cid     TEXT NOT NULL,
  nombre  TEXT NOT NULL,
  tipo    TEXT NOT NULL,                        -- ent | ne | ini | fin
  texto   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS torre_eventos_fecha ON torre_eventos (fecha, id);

-- No entregados con su ficha (observación y fotos del chofer)
CREATE TABLE IF NOT EXISTS torre_ne (
  fecha      TEXT NOT NULL,
  did        TEXT NOT NULL,
  cid        TEXT NOT NULL,
  chofer     TEXT NOT NULL,
  estado     TEXT NOT NULL,                     -- No entregado | No entregado 2da visita | Rechazado…
  direccion  TEXT NOT NULL DEFAULT '',
  localidad  TEXT NOT NULL DEFAULT '',
  cliente    TEXT NOT NULL DEFAULT '',
  hora       TEXT NOT NULL DEFAULT '',          -- "hh:mm" del no entregado
  quien      TEXT NOT NULL DEFAULT '',          -- quién lo cargó en Lightdata
  lat        TEXT NOT NULL DEFAULT '',
  lon        TEXT NOT NULL DEFAULT '',
  obs        TEXT NOT NULL DEFAULT '[]',        -- JSON: observaciones del chofer ese día
  fotos      TEXT NOT NULL DEFAULT '[]',        -- JSON: direcciones de las fotos
  cumple     TEXT NOT NULL DEFAULT '',          -- si | revisar | no
  motivo     TEXT NOT NULL DEFAULT '',
  nuevo      INTEGER NOT NULL DEFAULT 0,        -- 1 = pasó mientras la torre miraba
  detectado  INTEGER NOT NULL DEFAULT 0,        -- ms
  PRIMARY KEY (fecha, did)
);

-- Quién sigue a cada chofer (queda de un día para el otro)
CREATE TABLE IF NOT EXISTS torre_asignaciones (
  cid      TEXT PRIMARY KEY,
  usuario  TEXT NOT NULL,
  cuando   INTEGER NOT NULL
);

-- Estado de cada alerta: "lo estoy viendo" y resuelta (las alertas se calculan con los datos)
CREATE TABLE IF NOT EXISTS torre_alertas (
  fecha         TEXT NOT NULL,
  alerta        TEXT NOT NULL,
  tomada_por    TEXT NOT NULL DEFAULT '',
  tomada_en     INTEGER NOT NULL DEFAULT 0,
  resuelta_por  TEXT NOT NULL DEFAULT '',
  resuelta_en   INTEGER NOT NULL DEFAULT 0,
  accion        TEXT NOT NULL DEFAULT '',
  nota          TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (fecha, alerta)
);

-- Última vez que cada uno miró la torre (para "Mirando la torre")
CREATE TABLE IF NOT EXISTS torre_vistos (
  usuario  TEXT PRIMARY KEY,
  cuando   INTEGER NOT NULL
);
