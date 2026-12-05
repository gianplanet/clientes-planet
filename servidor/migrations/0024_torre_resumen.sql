-- Torre de control: para el resumen de cada día se guarda quién seguía a cada chofer ese día
-- (las asignaciones cambian; el resumen de un día viejo tiene que mostrar las de ese día).
ALTER TABLE torre_dia ADD COLUMN asignaciones TEXT NOT NULL DEFAULT '{}';
