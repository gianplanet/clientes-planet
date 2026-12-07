-- Torre de control: el WhatsApp de cada chofer, para el reporte de fin de ruta.
-- La lista de verdad está en la PC de Planet (Agentes de ia\whatsapp\choferes.csv). La PC le
-- pasa a la torre quién de los choferes del día tiene número, así se ve antes de mandar.
-- Si falta, se carga desde la torre y la PC lo anota en choferes.csv.
--   telefono  549 + característica + número ('' = no tiene)
--   enviar    0 = en choferes.csv dice enviar = no
--   origen    lista (vino de choferes.csv) | torre (lo cargó alguien de la torre; gana sobre la lista)
--   anotado   0 = cargado en la torre y todavía no escrito en choferes.csv
CREATE TABLE IF NOT EXISTS torre_telefonos (
  cid       TEXT PRIMARY KEY,
  nombre    TEXT NOT NULL DEFAULT '',
  telefono  TEXT NOT NULL DEFAULT '',
  enviar    INTEGER NOT NULL DEFAULT 1,
  origen    TEXT NOT NULL DEFAULT 'lista',
  cargo     TEXT NOT NULL DEFAULT '',
  cuando    INTEGER NOT NULL DEFAULT 0,
  anotado   INTEGER NOT NULL DEFAULT 1
);
