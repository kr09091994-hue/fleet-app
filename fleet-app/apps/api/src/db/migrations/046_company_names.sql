-- Our three companies, written the same way everywhere: Atlantic Union Inc, Atlantic Union Express, Dreamline.
UPDATE equipment SET company = 'Atlantic Union Inc' WHERE company IN ('Atlantic Union', 'Atlantic Union INC', 'Atlantic Union Inc.', 'ATLANTIC UNION INC');
UPDATE equipment SET company = 'Atlantic Union Express' WHERE company IN ('AU Express', 'ATLANTIC UNION EXPRESS', 'Atlantic Union Express Inc');
UPDATE equipment SET company = 'Dreamline' WHERE company IN ('DREAMLINE', 'Dreamline Group', 'Dreamline Group Inc');
-- From the owner's company list (Dec 29): these trucks run under Atlantic Union Inc.
UPDATE equipment SET company = 'Atlantic Union Inc' WHERE deleted_at IS NULL AND type IN ('tractor', 'straight_truck') AND unit_number IN ('243', '6104', '1515');
