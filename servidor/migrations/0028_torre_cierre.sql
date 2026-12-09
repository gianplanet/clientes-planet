-- Torre de control: cierre del día.
-- Cuando termina el reparto, la torre vuelve a mirar la ficha de los no entregados que figuraban
-- incompletos (el chofer a veces sube la foto o la observación después) y deja el día cerrado:
-- esos son los números que sirven para liquidar.
--   hubo_calle      1 = hoy hubo choferes con paquetes en camino (sin eso no se corta: a las 8
--                   puede haber restos del día anterior y nadie en la calle todavía)
--   cierre          '' | revisando | cerrado
--   cierre_en       cuándo quedó cerrado (ms)
--   cierre_intento  última corrida del cierre (ms), para no pedir fichas más de una vez cada 5 minutos
ALTER TABLE torre_dia ADD COLUMN hubo_calle INTEGER NOT NULL DEFAULT 0;
ALTER TABLE torre_dia ADD COLUMN cierre TEXT NOT NULL DEFAULT '';
ALTER TABLE torre_dia ADD COLUMN cierre_en INTEGER NOT NULL DEFAULT 0;
ALTER TABLE torre_dia ADD COLUMN cierre_intento INTEGER NOT NULL DEFAULT 0;
-- revisado: cuándo se volvió a mirar la ficha al cierre (ms; 0 = no hizo falta o todavía no)
ALTER TABLE torre_ne ADD COLUMN revisado INTEGER NOT NULL DEFAULT 0;
