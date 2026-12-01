-- Perfil del chofer: cada chofer de colectas puede tener su usuario (team = 'chofer')
-- y ver solo sus colectas del día. Lo crea la oficina desde Colectas → Choferes.
ALTER TABLE usuarios ADD COLUMN col_chofer_id INTEGER;

-- Lo que hace el chofer sobre cada colecta
ALTER TABLE col_colectas ADD COLUMN visto_en INTEGER NOT NULL DEFAULT 0;        -- la abrió en su celular (ms)
ALTER TABLE col_colectas ADD COLUMN problema TEXT NOT NULL DEFAULT '';          -- lo que avisó ("no tiene paquetes")
ALTER TABLE col_colectas ADD COLUMN problema_en INTEGER NOT NULL DEFAULT 0;

-- Última ubicación conocida de cada chofer (una fila por chofer: se pisa, no se acumula).
--   origen: 'portal' (el chofer con la página abierta) | 'lightdata' (último escaneo)
CREATE TABLE IF NOT EXISTS col_ubicaciones (
  chofer_id  INTEGER PRIMARY KEY,
  lat        REAL NOT NULL,
  lng        REAL NOT NULL,
  precision  REAL,
  origen     TEXT NOT NULL DEFAULT 'portal',
  cuando     INTEGER NOT NULL                         -- ms
);
