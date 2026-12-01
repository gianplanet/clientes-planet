-- Colectas: lo que antes se llevaba en la planilla "Colectas 2026".
--
-- Quién lo ve: los de "solo Colectas" (team = 'colectas') y la gente de
-- Planet con colectas = 1 (se marca en Admin → Usuarios).
ALTER TABLE usuarios ADD COLUMN colectas INTEGER NOT NULL DEFAULT 0;

-- Choferes que hacen colectas. Si cobra_colecta = 0, la colecta no tiene
-- costo aparte (p. ej. el que ya sale a repartir en moto).
CREATE TABLE IF NOT EXISTS col_choferes (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre         TEXT NOT NULL,
  vehiculo       TEXT NOT NULL DEFAULT 'moto',      -- 'moto' | 'auto' | 'camioneta'
  flete          INTEGER NOT NULL DEFAULT 0,        -- 1 = flete (no es de Planet)
  cobra_colecta  INTEGER NOT NULL DEFAULT 0,        -- 1 = cada colecta se le paga aparte
  telefono       TEXT NOT NULL DEFAULT '',
  activo         INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_col_choferes_nombre ON col_choferes (lower(nombre));

-- Puntos de colecta: un cliente puede tener más de uno (NUME en Belgrano y en Morón).
-- dias: letras de los días que colecta, de "LMXJVS" (lunes a sábado).
CREATE TABLE IF NOT EXISTS col_puntos (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente          TEXT NOT NULL,
  direccion        TEXT NOT NULL DEFAULT '',
  localidad        TEXT NOT NULL DEFAULT '',
  km               REAL,                             -- desde la base
  peaje            INTEGER NOT NULL DEFAULT 0,
  corte            TEXT NOT NULL DEFAULT '',         -- "13:00" o '' (sin corte)
  horario          TEXT NOT NULL DEFAULT '',         -- hora habitual de la colecta, "11:00"
  llegada          TEXT NOT NULL DEFAULT '',         -- hora estimada de llegada a la base, "12:00"
  dias             TEXT NOT NULL DEFAULT '',
  chofer_id        INTEGER,                          -- chofer habitual
  costo            INTEGER NOT NULL DEFAULT 0,       -- lo que se paga si el chofer cobra la colecta
  notas            TEXT NOT NULL DEFAULT '',
  lightdata_nombre TEXT NOT NULL DEFAULT '',         -- cómo se llama en Lightdata, si es distinto
  lat              REAL,
  lng              REAL,
  activo           INTEGER NOT NULL DEFAULT 1,
  actualizado_por  TEXT NOT NULL DEFAULT '',
  actualizado_en   INTEGER NOT NULL DEFAULT 0        -- ms
);

-- Cuadro de costo por distancia (referencia para el costo de un punto nuevo)
CREATE TABLE IF NOT EXISTS col_tarifas (
  km_hasta   REAL NOT NULL,
  vehiculo   TEXT NOT NULL,
  monto      INTEGER NOT NULL,
  PRIMARY KEY (km_hasta, vehiculo)
);
INSERT OR IGNORE INTO col_tarifas (km_hasta, vehiculo, monto) VALUES
  (5, 'moto', 5000),  (5, 'auto', 7000),   (5, 'camioneta', 10000),
  (10, 'moto', 7000), (10, 'auto', 10000), (10, 'camioneta', 15000),
  (20, 'moto', 7000), (20, 'auto', 15000), (20, 'camioneta', 20000),
  (50, 'auto', 40000), (50, 'camioneta', 50000);

-- Días ya armados: la lista de un día se arma una sola vez con los puntos
-- que colectan ese día; después se edita a mano (una colecta quitada no vuelve).
CREATE TABLE IF NOT EXISTS col_dias (
  fecha      TEXT PRIMARY KEY,                       -- "aaaa-mm-dd"
  armado_por TEXT NOT NULL DEFAULT '',
  armado_en  INTEGER NOT NULL DEFAULT 0,
  ld_sync    INTEGER NOT NULL DEFAULT 0              -- última vez que se trajo de Lightdata (ms)
);

-- Una fila por colecta. Los datos del punto se copian al crearla, así un
-- cambio de dirección no reescribe el historial.
CREATE TABLE IF NOT EXISTS col_colectas (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha            TEXT NOT NULL,                    -- "aaaa-mm-dd"
  punto_id         INTEGER,
  cliente          TEXT NOT NULL,
  direccion        TEXT NOT NULL DEFAULT '',
  localidad        TEXT NOT NULL DEFAULT '',
  km               REAL,
  corte            TEXT NOT NULL DEFAULT '',
  horario          TEXT NOT NULL DEFAULT '',         -- hora programada de la colecta
  llegada_prog     TEXT NOT NULL DEFAULT '',         -- hora estimada de llegada a la base
  chofer_id        INTEGER,
  chofer           TEXT NOT NULL DEFAULT '',         -- nombre al momento de la colecta
  vehiculo         TEXT NOT NULL DEFAULT '',
  estado           TEXT NOT NULL DEFAULT 'pendiente', -- 'pendiente' | 'retirada' | 'hecha' | 'no'
  motivo           TEXT NOT NULL DEFAULT '',         -- si no se hizo
  retiro           TEXT NOT NULL DEFAULT '',         -- hora en que la retiró en el cliente
  llegada          TEXT NOT NULL DEFAULT '',         -- hora real de llegada a la base (hecha)
  paquetes         INTEGER,
  costo            INTEGER NOT NULL DEFAULT 0,
  costo_manual     INTEGER NOT NULL DEFAULT 0,       -- 1 = no se recalcula al cambiar de chofer
  recupero         INTEGER NOT NULL DEFAULT 0,
  obs              TEXT NOT NULL DEFAULT '',
  -- Lo que se completa solo desde el Informe de Colecta de Lightdata:
  -- auto = 1 mientras retiro/llegada/paquetes vengan de ahí (se siguen
  -- actualizando); si alguien los cambia a mano, pasa a 0 y no se pisan.
  auto             INTEGER NOT NULL DEFAULT 0,
  ld_did           INTEGER,                          -- un envío de la tanda (para ver cuándo se puso En planta)
  ld_chofer        TEXT NOT NULL DEFAULT '',         -- quién la retiró según Lightdata
  actualizado_por  TEXT NOT NULL DEFAULT '',
  actualizado_en   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_col_colectas_fecha ON col_colectas (fecha);

-- Historial: cada cambio, con quién y cuándo (no se borra)
CREATE TABLE IF NOT EXISTS col_cambios (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  colecta_id INTEGER NOT NULL,
  campo      TEXT NOT NULL,
  antes      TEXT,
  despues    TEXT,
  usuario    TEXT NOT NULL,
  cuando     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_col_cambios_colecta ON col_cambios (colecta_id, id);
