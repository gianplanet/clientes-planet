-- Devoluciones: el encargado escanea el QR de cada paquete que se le devuelve al
-- cliente y los datos (dirección, localidad, destinatario) salen de Lightdata.
--
-- Quién la ve: gente de Planet o de "Solo secciones" con devoluciones = 1 (se tilda en Usuarios).
ALTER TABLE usuarios ADD COLUMN devoluciones INTEGER NOT NULL DEFAULT 0;

-- Una fila por paquete y por día. encontrado = 0: Lightdata no lo trajo (se reintenta
-- o se completa a mano).
CREATE TABLE IF NOT EXISTS devoluciones (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  fecha         TEXT NOT NULL,                  -- "aaaa-mm-dd" (Argentina)
  codigo        TEXT NOT NULL,                  -- lo leído: "did:900001" (directo) o "num:40000000001"
  did           TEXT NOT NULL DEFAULT '',       -- número interno de Lightdata
  idml          TEXT NOT NULL DEFAULT '',
  cliente       TEXT NOT NULL DEFAULT '',
  domicilio     TEXT NOT NULL DEFAULT '',
  localidad     TEXT NOT NULL DEFAULT '',
  cp            TEXT NOT NULL DEFAULT '',
  destinatario  TEXT NOT NULL DEFAULT '',
  estado        TEXT NOT NULL DEFAULT '',       -- estado en Lightdata al escanearlo
  encontrado    INTEGER NOT NULL DEFAULT 0,
  usuario       TEXT NOT NULL DEFAULT '',
  creado        INTEGER NOT NULL                -- ms
);
CREATE UNIQUE INDEX IF NOT EXISTS devoluciones_codigo ON devoluciones (fecha, codigo);
-- El mismo paquete leído de dos formas (el QR y el número a mano) es uno solo
CREATE UNIQUE INDEX IF NOT EXISTS devoluciones_did ON devoluciones (fecha, did) WHERE did <> '';
