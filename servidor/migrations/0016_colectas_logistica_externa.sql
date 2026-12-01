-- Colectas: logísticas externas. En Lightdata figuran como "quien retiró" los
-- paquetes que se les pasan:
--   externa = 1 → los llevamos nosotros (Mensajeria JM): es un viaje del chofer y se
--                 paga como colecta; va a la colecta de ese punto, no a la del cliente.
--   externa = 2 → vienen a buscarlos (Punto Alas): no es colecta, se ignora.
ALTER TABLE col_choferes ADD COLUMN externa INTEGER NOT NULL DEFAULT 0;

-- Paquetes que una logística externa "retiró", por cliente de Lightdata, mientras
-- se traen los clientes; al final se suman en la colecta de esa logística.
CREATE TABLE IF NOT EXISTS col_ld_externas (
  fecha       TEXT NOT NULL,
  id_cliente  INTEGER NOT NULL,
  did         INTEGER NOT NULL,
  quien       TEXT NOT NULL,
  retiro      TEXT NOT NULL,
  paquetes    INTEGER NOT NULL,
  PRIMARY KEY (fecha, id_cliente, did)
);
