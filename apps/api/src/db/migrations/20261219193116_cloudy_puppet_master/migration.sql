-- Hand-add the key-id aggregate, the purge function, and the app_rls privileges they need (add-owner-mcp-oauth D4). Drizzle emits the three policies below from the schema; it cannot emit functions or GRANT/REVOKE statements. After regeneration, restore everything after the generated policies.
-- Both functions are SECURITY DEFINER with a pinned search_path, become owned by app_rls in docker/postgres/rls-function-owner.sql, and refuse to run until then, so an unprovisioned database fails closed instead of reading only the rows that RLS shows to app.
-- stead_stored_credential_key_ids returns distinct key ids only: no ciphertext, owner id, or row id.
-- stead_purge_stored_credentials deletes the rows whose key_id is in its argument and returns counts for each kind. It refuses unless the transaction-local purge marker is set, and when an owner identity or the system marker is set.
-- app_rls gets SELECT (both functions) and DELETE (the purge) on stored_credentials and no other write privilege.
CREATE POLICY "stored_credentials_owner" ON "stored_credentials" AS PERMISSIVE FOR ALL TO public USING ("stored_credentials"."owner_user_id" is not null and "stored_credentials"."owner_user_id" = current_setting('app.current_user_id', true)) WITH CHECK ("stored_credentials"."owner_user_id" is not null and "stored_credentials"."owner_user_id" = current_setting('app.current_user_id', true));--> statement-breakpoint
CREATE POLICY "stored_credentials_rekey_select" ON "stored_credentials" AS PERMISSIVE FOR SELECT TO public USING ("stored_credentials"."owner_user_id" is not null and current_setting('app.credential_rekey', true) = '1');--> statement-breakpoint
CREATE POLICY "stored_credentials_rekey_update" ON "stored_credentials" AS PERMISSIVE FOR UPDATE TO public USING ("stored_credentials"."owner_user_id" is not null and current_setting('app.credential_rekey', true) = '1') WITH CHECK ("stored_credentials"."owner_user_id" is not null and current_setting('app.credential_rekey', true) = '1');
--> statement-breakpoint
CREATE FUNCTION stead_stored_credential_key_ids()
RETURNS SETOF text
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
BEGIN
  -- Inside SECURITY DEFINER, current_user is the function owner.
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r WHERE r.rolname = current_user AND r.rolbypassrls
  ) THEN
    RAISE EXCEPTION 'stead_stored_credential_key_ids is not provisioned'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY SELECT DISTINCT c.key_id FROM stored_credentials c;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stead_stored_credential_key_ids() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stead_stored_credential_key_ids() TO app;--> statement-breakpoint
CREATE FUNCTION stead_purge_stored_credentials(missing_key_ids text[])
RETURNS TABLE (credential_kind text, deleted_rows bigint)
LANGUAGE plpgsql
SECURITY DEFINER
VOLATILE
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('app.credential_purge', true), '') <> '1' THEN
    RAISE EXCEPTION 'the stored Credential purge needs its marker'
      USING ERRCODE = '42501';
  END IF;

  IF coalesce(current_setting('app.current_user_id', true), '') <> ''
    OR coalesce(current_setting('app.credential_system', true), '') = '1' THEN
    RAISE EXCEPTION 'the stored Credential purge runs with no identity and no system marker'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles r WHERE r.rolname = current_user AND r.rolbypassrls
  ) THEN
    RAISE EXCEPTION 'stead_purge_stored_credentials is not provisioned'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    WITH removed AS (
      DELETE FROM stored_credentials c
      WHERE c.key_id = ANY (missing_key_ids)
      RETURNING c.kind
    )
    SELECT r.kind, count(*)::bigint FROM removed r GROUP BY r.kind;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stead_purge_stored_credentials(text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stead_purge_stored_credentials(text[]) TO app;--> statement-breakpoint
GRANT SELECT, DELETE ON stored_credentials TO app_rls;
