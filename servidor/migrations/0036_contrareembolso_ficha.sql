-- Contrareembolso toma sus clientes de la ficha (casilla "Trabaja con contrareembolso").
-- cobro_clave: con qué nombre están guardados sus cobros, tarifas y rendiciones. No cambia
--   nunca, aunque después se renombre el cliente: así no se toca lo ya rendido.
-- cobro_nombres: otros nombres que tuvo (separados por coma), para seguir buscándolo en Lightdata.
-- cobro_desde: día en que se tildó. Lo entregado antes no se reclama como deuda.
ALTER TABLE clientes ADD COLUMN cobro_clave TEXT NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN cobro_nombres TEXT NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN cobro_desde TEXT NOT NULL DEFAULT '';
-- Los tres de siempre conservan su clave
UPDATE clientes SET cobro_clave = 'Tienda Directa.ar', contrareembolso = 1 WHERE nombre = 'ALAMIA';
UPDATE clientes SET cobro_clave = 'BigOutlet', contrareembolso = 1 WHERE nombre = 'BIGOUTLET';
UPDATE clientes SET cobro_clave = 'HAPPE', contrareembolso = 1 WHERE nombre = 'HAPPE';
UPDATE clientes SET cobro_clave = nombre, cobro_desde = date('now', '-3 hours') WHERE contrareembolso = 1 AND cobro_clave = '';
