-- GPS propio: la app de Android del chofer manda su ubicación todo el turno
-- (cada ~30 segundos o ~100 metros, también con la pantalla apagada).
-- Con estos puntos se arman los viajes del día: colecta (casa o base →
-- vendedores → base, puede haber varios) y reparto (base → entregas).
--
-- Se acumulan (no se pisan). La app los manda en tandas y puede repetir
-- una tanda si se cortó la señal: la clave (chofer, cuando) evita duplicados.
CREATE TABLE IF NOT EXISTS gps_puntos (
  chofer_id  INTEGER NOT NULL,                 -- col_choferes.id
  cuando     INTEGER NOT NULL,                 -- ms, hora del celular al tomar el punto
  lat        REAL NOT NULL,
  lng        REAL NOT NULL,
  precision  INTEGER,                          -- metros
  velocidad  REAL,                             -- km/h, si el celular la da
  bateria    INTEGER,                          -- %
  recibido   INTEGER NOT NULL,                 -- ms, cuándo llegó al servidor
  PRIMARY KEY (chofer_id, cuando)
);
