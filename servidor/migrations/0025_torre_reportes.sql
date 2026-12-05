-- Torre de control: reporte de fin de ruta para el chofer.
-- Quien sigue al chofer lo revisa y lo pide; la PC de Planet (que tiene el WhatsApp)
-- toma los pendientes, saca la imagen y la manda.
--   clave  identificador al azar de la tarjeta (/reporte/<clave>), para que no se pueda adivinar
--   datos  JSON con los números del momento en que se pidió (la tarjeta no cambia después)
--   estado pendiente | enviado | error
CREATE TABLE IF NOT EXISTS torre_reportes (
  fecha       TEXT NOT NULL,
  cid         TEXT NOT NULL,
  clave       TEXT NOT NULL UNIQUE,
  chofer      TEXT NOT NULL,
  datos       TEXT NOT NULL,
  estado      TEXT NOT NULL DEFAULT 'pendiente',
  pedido_por  TEXT NOT NULL,
  pedido_en   INTEGER NOT NULL,
  enviado_en  INTEGER NOT NULL DEFAULT 0,
  detalle     TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (fecha, cid)
);
