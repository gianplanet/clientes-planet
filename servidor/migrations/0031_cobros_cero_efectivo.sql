-- Contrareembolso: las entregas de $0 no tienen plata que cobrar. Quedan pagadas
-- en efectivo a nombre del sistema (las nuevas ya entran así; ver cobros.js).
UPDATE cobros SET forma = 'efectivo', pago_efectivo = 0, pago_transferencia = 0,
       marcado_por = 'sistema', marcado_en = CAST(strftime('%s', 'now') AS INTEGER) * 1000
 WHERE monto = 0 AND forma IN ('', 'debe') AND rendicion_id = 0;
