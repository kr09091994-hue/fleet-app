-- Invoices say what kind of service they were for (shop repair or road service) and where.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS service_type text NOT NULL DEFAULT 'shop';
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_service_type_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_service_type_check CHECK (service_type IN ('shop','road_service','other'));
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS service_location text;
