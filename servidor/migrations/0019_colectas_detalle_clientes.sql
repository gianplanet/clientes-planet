-- Colectas en lugares con varios clientes (ej. Working Depot): de qué cliente de
-- Lightdata es cada parte de los paquetes, para mostrar el detalle ("A 12 · B 5").
ALTER TABLE col_colectas ADD COLUMN ld_detalle TEXT NOT NULL DEFAULT '';
