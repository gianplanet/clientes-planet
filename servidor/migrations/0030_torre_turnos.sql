-- Torre de control: turno fijo de cada chofer.
-- Los que salen siempre en el mismo turno van a ese grupo aunque salgan un rato más tarde.
-- Los que no tienen turno fijo se ubican por la hora en que salieron (mañana antes de las 11,
-- mediodía de 11 a 14, tarde desde las 14). Se cambia desde la ficha del chofer en la torre.
CREATE TABLE IF NOT EXISTS torre_turnos (
  cid     TEXT PRIMARY KEY,
  nombre  TEXT NOT NULL DEFAULT '',
  turno   TEXT NOT NULL,              -- Mañana | Mediodía | Tarde
  quien   TEXT NOT NULL DEFAULT '',
  cuando  INTEGER NOT NULL DEFAULT 0
);

-- Los del mediodía que pasó Gian el 10/12/2026 (la mañana no tiene choferes fijos)
INSERT OR IGNORE INTO torre_turnos (cid, nombre, turno, quien, cuando) VALUES
  ('1302', 'Alan Branchetti', 'Mediodía', 'gian', 1796914800000),
  ('1307', 'Christian Fernandez', 'Mediodía', 'gian', 1796914800000),
  ('1310', 'David Maciel', 'Mediodía', 'gian', 1796914800000),
  ('1299', 'Marcelo Erramundegui', 'Mediodía', 'gian', 1796914800000),
  ('1305', 'Lucas Roa', 'Mediodía', 'gian', 1796914800000),
  ('1358', 'Sonia Abraham', 'Mediodía', 'gian', 1796914800000),
  ('1244', 'Federico Prato', 'Mediodía', 'gian', 1796914800000);
