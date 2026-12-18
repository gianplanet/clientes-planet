-- Colectas · Depósito: el encargado marca cuándo entra y cuándo sale cada chofer
-- que viene a descargar, y la tele del depósito lo muestra en vivo.

-- Cada descarga: un chofer que entró al depósito (y, cuando se fue, salió).
-- paquetes y clientes = lo que traía al entrar (sus colectas retiradas del día).
CREATE TABLE IF NOT EXISTS col_descargas (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha      TEXT NOT NULL,                 -- día (hora de Argentina)
  chofer_id  INTEGER NOT NULL,              -- col_choferes.id
  entro      INTEGER NOT NULL,              -- ms
  salio      INTEGER,                       -- ms; NULL mientras está descargando
  paquetes   INTEGER,
  clientes   TEXT NOT NULL DEFAULT '',
  entro_por  TEXT NOT NULL DEFAULT '',
  salio_por  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS col_descargas_fecha ON col_descargas (fecha);

-- Link de la tele: quien lo tiene ve el tablero (solo lectura). Uno solo; se cambia desde Colectas.
CREATE TABLE IF NOT EXISTS col_tele (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  clave   TEXT NOT NULL,
  creado  INTEGER NOT NULL
);
