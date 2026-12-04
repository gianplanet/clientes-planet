-- Rendiciones de Cobros: lo que se le rinde a cada cliente (efectivo y
-- transferencias cobradas, menos lo que Planet le cobra por cada envío).
-- Precios sin IVA, como en la planilla "Tarifas Planet".

-- Zona de Lightdata del envío ("Caba 1", "Norte 1B"…) para saber su tarifa
ALTER TABLE cobros ADD COLUMN zona TEXT NOT NULL DEFAULT '';
-- Quién recibió la transferencia: 'planet' (se rinde) o 'cliente' (ya la tiene él)
ALTER TABLE cobros ADD COLUMN transf_a TEXT NOT NULL DEFAULT 'planet';
-- En qué rendición se le rindió al cliente (0 = todavía no)
ALTER TABLE cobros ADD COLUMN rendicion_id INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_cobros_rendicion ON cobros (cliente, rendicion_id, dia);

-- Tarifa por cliente y nivel de zona (mismo partido, cercano, lejano, GBA 3)
CREATE TABLE IF NOT EXISTS cob_tarifas (
  cliente  TEXT NOT NULL,
  nivel    TEXT NOT NULL,                 -- 'mismo' | 'cercano' | 'lejano' | 'gba3'
  precio   REAL NOT NULL DEFAULT 0,       -- pesos, sin IVA
  PRIMARY KEY (cliente, nivel)
);
INSERT OR IGNORE INTO cob_tarifas (cliente, nivel, precio) VALUES
  ('HAPPE', 'mismo', 4123.97), ('HAPPE', 'cercano', 5776.86), ('HAPPE', 'lejano', 7429.75), ('HAPPE', 'gba3', 8669.42),
  ('Tienda Directa.ar', 'mismo', 4050), ('Tienda Directa.ar', 'cercano', 6450), ('Tienda Directa.ar', 'lejano', 8860), ('Tienda Directa.ar', 'gba3', 9500),
  ('BigOutlet', 'mismo', 3710.74), ('BigOutlet', 'cercano', 5363.64), ('BigOutlet', 'lejano', 7181.82), ('BigOutlet', 'gba3', 7802.47);

-- Zona de Lightdata (en minúsculas) → nivel de tarifa. De "Zonas para Facturar".
CREATE TABLE IF NOT EXISTS cob_zonas (
  zona   TEXT PRIMARY KEY,
  nivel  TEXT NOT NULL
);
INSERT OR IGNORE INTO cob_zonas (zona, nivel) VALUES
  ('caba 1', 'mismo'),
  ('caba 2', 'mismo'),
  ('caba 3', 'mismo'),
  ('caba 4', 'mismo'),
  ('caba 5', 'mismo'),
  ('caba 6', 'mismo'),
  ('caba 7', 'mismo'),
  ('caba 8', 'mismo'),
  ('norte 1a', 'cercano'),
  ('norte 1b', 'cercano'),
  ('norte 1c', 'lejano'),
  ('norte 2', 'cercano'),
  ('norte 3', 'cercano'),
  ('norte 4', 'lejano'),
  ('norte 5', 'lejano'),
  ('norte 6', 'lejano'),
  ('norte 7', 'lejano'),
  ('oeste 1', 'cercano'),
  ('oeste 2a', 'cercano'),
  ('oeste 2b', 'lejano'),
  ('oeste 3', 'lejano'),
  ('oeste 4', 'lejano'),
  ('oeste 5', 'lejano'),
  ('oeste 6', 'lejano'),
  ('oeste 7', 'lejano'),
  ('oeste 8', 'lejano'),
  ('oeste 9', 'lejano'),
  ('sur 1a', 'cercano'),
  ('sur 1b', 'lejano'),
  ('sur 2', 'cercano'),
  ('sur 3', 'lejano'),
  ('sur 4', 'lejano'),
  ('sur 5', 'lejano'),
  ('sur 6', 'lejano'),
  ('sur 7', 'lejano'),
  ('sur 8', 'lejano'),
  ('sur 9', 'lejano');

-- Cada rendición hecha: qué cliente, qué días y cuánto, con quién y cuándo
CREATE TABLE IF NOT EXISTS cob_rendiciones (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente               TEXT NOT NULL,
  desde                 TEXT NOT NULL,          -- "aaaa-mm-dd" (día de entrega)
  hasta                 TEXT NOT NULL,
  envios                INTEGER NOT NULL DEFAULT 0,
  efectivo              INTEGER NOT NULL DEFAULT 0,
  transferencia         INTEGER NOT NULL DEFAULT 0,   -- recibidas por Planet
  transferencia_cliente INTEGER NOT NULL DEFAULT 0,   -- las recibió el cliente (no se rinden)
  costo                 INTEGER NOT NULL DEFAULT 0,   -- lo que Planet cobra por los envíos
  neto                  INTEGER NOT NULL DEFAULT 0,   -- efectivo + transferencia - costo
  hecha_por             TEXT NOT NULL,
  hecha_en              INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cob_rendiciones_cliente ON cob_rendiciones (cliente, id);

-- Envíos NO entregados de los clientes con cobro: se le cobran al cliente si el
-- chofer fue (primera visita: no entregado, 2ª visita, rechazado o dirección
-- incorrecta, asignado a un chofer y no al depósito). Una sola vez por envío;
-- si después se entrega, ese envío ya no se vuelve a cobrar.
CREATE TABLE IF NOT EXISTS cob_visitas (
  did           INTEGER PRIMARY KEY,                -- id del envío en Lightdata
  cliente       TEXT NOT NULL,
  tracking      TEXT NOT NULL DEFAULT '',
  chofer        TEXT NOT NULL DEFAULT '',           -- el que fue a la visita
  zona          TEXT NOT NULL DEFAULT '',
  estado        INTEGER NOT NULL DEFAULT 0,         -- estado de esa visita (6, 10, 15, 22)
  fecha         TEXT NOT NULL DEFAULT '',           -- "dd/mm/aaaa hh:mm" de la visita
  dia           TEXT NOT NULL DEFAULT '',           -- día de la visita ('' = todavía no hubo)
  final         INTEGER NOT NULL DEFAULT 0,         -- 1 = ya no cambia (no hace falta volver a mirarlo)
  no_cobrar     INTEGER NOT NULL DEFAULT 0,         -- 1 = se sacó a mano de la rendición
  rendicion_id  INTEGER NOT NULL DEFAULT 0,
  revisado_en   INTEGER NOT NULL DEFAULT 0          -- ms
);
CREATE INDEX IF NOT EXISTS idx_cob_visitas_cliente ON cob_visitas (cliente, rendicion_id, dia);
