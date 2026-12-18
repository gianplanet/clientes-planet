-- Torre de control: memoria por paquete y filtro de lecturas raras
-- paquetes: { did: [chofer que lo tiene, origen ('h' de hoy | 'a' de otro día | chofer de quien vino), desde] }
-- filtro: { total: asignados de la última lectura, raro: 1 si la última lectura se dejó en espera }
ALTER TABLE torre_dia ADD COLUMN paquetes TEXT NOT NULL DEFAULT '{}';
ALTER TABLE torre_dia ADD COLUMN filtro TEXT NOT NULL DEFAULT '{}';
