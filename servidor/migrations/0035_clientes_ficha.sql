-- Ficha única de clientes (módulo Comercial): se carga una vez y la usan las demás áreas.
--
-- Quién la edita: admins y gente de Planet o de "Solo secciones" con comercial = 1.
ALTER TABLE usuarios ADD COLUMN comercial INTEGER NOT NULL DEFAULT 0;

-- estado: 'activo' | 'inactivo' (un inactivo no se ofrece para consultas nuevas)
ALTER TABLE clientes ADD COLUMN estado TEXT NOT NULL DEFAULT 'activo';
-- Cómo nos llega la mercadería: 'colecta' | 'traen' | 'moovex' | 'working' | 'externa'
-- (logística externa: le llevamos nosotros) | 'sin' (no le hacemos colecta) | '' (sin definir)
ALTER TABLE clientes ADD COLUMN llegada TEXT NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN corte TEXT NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN cuit TEXT NOT NULL DEFAULT '';
-- Dato de la ficha; los clientes de Contrareembolso todavía se definen en cobros.js
ALTER TABLE clientes ADD COLUMN contrareembolso INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clientes ADD COLUMN actualizado_por TEXT NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN actualizado_en INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS cliente_contactos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  cliente_id INTEGER NOT NULL,
  nombre     TEXT NOT NULL DEFAULT '',
  telefono   TEXT NOT NULL DEFAULT '',
  email      TEXT NOT NULL DEFAULT '',
  para       TEXT NOT NULL DEFAULT ''            -- "Colectas", "Pagos", "Reclamos"…
);
CREATE INDEX IF NOT EXISTS idx_cliente_contactos ON cliente_contactos (cliente_id);
-- El contacto que ya tenía cada ficha pasa a ser el primero de la lista
INSERT INTO cliente_contactos (cliente_id, nombre, telefono, email)
  SELECT id, contacto, telefono, email FROM clientes WHERE contacto <> '' OR telefono <> '' OR email <> '';

-- Dónde se le colecta. Varios clientes pueden compartir un punto (y un cliente tener varios).
CREATE TABLE IF NOT EXISTS cliente_puntos (
  cliente_id INTEGER NOT NULL,
  punto_id   INTEGER NOT NULL,
  PRIMARY KEY (cliente_id, punto_id)
);
CREATE INDEX IF NOT EXISTS idx_cliente_puntos_punto ON cliente_puntos (punto_id);
