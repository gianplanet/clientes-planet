-- Ficha de clientes: "Lo traen ellos" y "No le hacemos colecta" pasan a ser una sola
-- opción, "Sin colecta". Working deja de ser una forma de llegada: es un lugar de colecta
-- (ya cargado en Colectas) que comparten varios clientes, con corte a las 14:00.
-- llegada queda: 'colecta' | 'sin' | 'moovex' | 'externa' | '' (sin definir)
UPDATE clientes SET llegada = 'sin' WHERE llegada = 'traen';

INSERT OR IGNORE INTO cliente_puntos (cliente_id, punto_id)
  SELECT c.id, p.id FROM clientes c JOIN col_puntos p ON p.cliente = 'Working' AND p.activo = 1
  WHERE c.llegada = 'working';
UPDATE clientes SET llegada = 'colecta', corte = '14:00' WHERE llegada = 'working';
UPDATE col_puntos SET localidad = 'San Martín' WHERE cliente = 'Working';
UPDATE col_colectas SET localidad = 'San Martín' WHERE cliente = 'Working' AND estado = 'pendiente';
