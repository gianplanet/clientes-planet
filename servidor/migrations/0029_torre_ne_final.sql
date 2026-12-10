-- Torre de control: cómo terminó cada no entregado.
-- Un no entregado puede entregarse después: el mismo chofer en una 2da visita, u otro chofer si se lo
-- pasaron. Entonces ya no cuenta como no entregado del primero (ni alerta ni efectividad), pero queda anotado.
--   final        '' (sigue no entregado o no se sabe) | entregado | mirar (ya no está en su ruta: ver la ficha)
--                | otro (lo tiene otro chofer y todavía no se entregó; se vuelve a mirar al cerrar el día)
--   final_quien  quién lo entregó
--   final_hora   "hh:mm" de la entrega
ALTER TABLE torre_ne ADD COLUMN final TEXT NOT NULL DEFAULT '';
ALTER TABLE torre_ne ADD COLUMN final_quien TEXT NOT NULL DEFAULT '';
ALTER TABLE torre_ne ADD COLUMN final_hora TEXT NOT NULL DEFAULT '';
