-- =====================================================================
-- 086 — GRANT de whatsapp_links_conexao para o papel de serviço
-- =====================================================================
-- db/083 deu a tabela só para khub_app/orvyn_app, mas resolve_whatsapp_link
-- (SECURITY DEFINER) pertence ao khub_service. Resultado em produção
-- (28/11): a página pública /w/<token> respondia 500 "permission denied for
-- table whatsapp_links_conexao" e o cliente não via o QR Code.
-- Mesmo padrão de db/060 (tabelas públicas também para o papel de serviço).
--
-- Rollback: REVOKE ALL ON whatsapp_links_conexao FROM khub_service, orvyn_service;
-- =====================================================================
DO $$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['khub_service','orvyn_service'] LOOP
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
   EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON whatsapp_links_conexao TO %I', r);
  END IF;
 END LOOP;
END $$;
