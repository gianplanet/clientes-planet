-- Colectas: último paquete de cada colecta, confirmación y ruta de cada chofer.

-- Hora del último paquete colectado (Lightdata). El primero es "retiro":
-- la diferencia es cuánto tardó el chofer en el cliente.
ALTER TABLE col_colectas ADD COLUMN ultimo_paq TEXT NOT NULL DEFAULT '';

-- Confirmación: '' (sin confirmar) | 'confirmada' | 'rechazada'.
-- La marca la oficina (después de hablar con el cliente) o el chofer desde el celular.
ALTER TABLE col_colectas ADD COLUMN confirmacion TEXT NOT NULL DEFAULT '';
ALTER TABLE col_colectas ADD COLUMN conf_motivo TEXT NOT NULL DEFAULT '';
ALTER TABLE col_colectas ADD COLUMN conf_por TEXT NOT NULL DEFAULT '';
ALTER TABLE col_colectas ADD COLUMN conf_en INTEGER;

-- Ruta: orden de la colecta en el recorrido del chofer ese día (0 = sin ordenar)
-- y si después de esta vuelve al depósito a descargar.
ALTER TABLE col_colectas ADD COLUMN orden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE col_colectas ADD COLUMN vuelta INTEGER NOT NULL DEFAULT 0;
