-- Contrareembolso: capturas de los comprobantes de transferencia de cada cobro.
-- Lista JSON de URLs de imagen (las mismas fotos que se suben en las consultas).
ALTER TABLE cobros ADD COLUMN comprobantes TEXT NOT NULL DEFAULT '[]';
