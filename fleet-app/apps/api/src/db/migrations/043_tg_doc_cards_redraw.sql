-- Redraw the drivers' cards once (received reports always show ✅).
UPDATE tg_doc_cards SET refreshed = false;
