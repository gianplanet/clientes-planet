-- Torre de control: zona de cada chofer, sacada del listado de Lightdata por fecha de asignación.
-- Se lee de a una página por corrida (para no cargar Lightdata) y se guarda por día.
--   zonas      JSON { idChofer: { zona: "SUR 7", region: "SUR", envios: { "SUR 7": 20, "SUR 8": 3 } } }
--   zonas_job  JSON { pagina, cuentas } mientras se está leyendo; '' si no hay lectura en curso
--   zonas_en   cuándo se terminó la última lectura de zonas (ms)
ALTER TABLE torre_dia ADD COLUMN zonas TEXT NOT NULL DEFAULT '{}';
ALTER TABLE torre_dia ADD COLUMN zonas_job TEXT NOT NULL DEFAULT '';
ALTER TABLE torre_dia ADD COLUMN zonas_en INTEGER NOT NULL DEFAULT 0;
