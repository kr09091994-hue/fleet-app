-- These trucks run on Motive (owner's list, Dec 23 2026): Motive is their source of mileage, GPS, safety events and HOS.
UPDATE equipment SET eld_provider = 'Motive', updated_at = now()
 WHERE deleted_at IS NULL AND type IN ('tractor','straight_truck')
   AND unit_number IN ('777','100','123','121','444','125','117','103','702','118','301','120','113','0026','772','128');
