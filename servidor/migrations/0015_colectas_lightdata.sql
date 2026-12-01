-- Colectas: cómo figura cada chofer en Lightdata, cuando no coincide con su nombre
-- ("Alejadro Polimeni", "Mensajeria JM"). Con eso se reconoce quién retiró cada colecta.
ALTER TABLE col_choferes ADD COLUMN lightdata_nombre TEXT NOT NULL DEFAULT '';
