-- Owner role: the business owner, with access to everything.
ALTER TABLE user_roles DROP CONSTRAINT IF EXISTS user_roles_role_check;
ALTER TABLE user_roles ADD CONSTRAINT user_roles_role_check
  CHECK (role IN ('owner','driver','yard','fleet_assistant','dispatcher','mechanic','manager','admin'));
