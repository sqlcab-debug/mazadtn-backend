DO $$ DECLARE bad int; BEGIN
  -- PII users anonymisée
  SELECT count(*) INTO bad FROM mazadtn.users WHERE email NOT LIKE '%@example.invalid';
  IF bad>0 THEN RAISE EXCEPTION 'FAIL users.email non anonymisé: %', bad; END IF;
  SELECT count(*) INTO bad FROM mazadtn.users WHERE first_name IN ('Ali','Sonia') OR last_name IN ('Trabelsi','BenSalah');
  IF bad>0 THEN RAISE EXCEPTION 'FAIL noms non anonymisés: %', bad; END IF;
  SELECT count(*) INTO bad FROM mazadtn.users WHERE email_verification_token IS NOT NULL OR password_reset_token IS NOT NULL OR phone_verification_code IS NOT NULL;
  IF bad>0 THEN RAISE EXCEPTION 'FAIL tokens non neutralisés: %', bad; END IF;
  -- sellers
  SELECT count(*) INTO bad FROM mazadtn.sellers WHERE tax_id='1699688/F' OR tax_card_url IS NOT NULL OR email='contact@ste-sqlfm.tn';
  IF bad>0 THEN RAISE EXCEPTION 'FAIL sellers PII: %', bad; END IF;
  -- payments
  SELECT count(*) INTO bad FROM mazadtn.payments WHERE winner_email='ali.trabelsi@gmail.com' OR winner_name='Ali Trabelsi';
  IF bad>0 THEN RAISE EXCEPTION 'FAIL payments winner PII: %', bad; END IF;
  -- secrets neutralisés + sinks OFF
  SELECT count(*) INTO bad FROM mazadtn.app_settings WHERE key='brevo_api_key' AND value<>'__NEUTRALIZED_NONPROD__';
  IF bad>0 THEN RAISE EXCEPTION 'FAIL secret non neutralisé'; END IF;
  SELECT count(*) INTO bad FROM mazadtn.app_settings WHERE key IN ('email.enabled','sms.enabled') AND value<>'false';
  IF bad>0 THEN RAISE EXCEPTION 'FAIL sinks non OFF: %', bad; END IF;
  -- INTÉGRITÉ RÉFÉRENTIELLE : la FK winner_user_id doit toujours pointer un user existant (ids inchangés)
  SELECT count(*) INTO bad FROM mazadtn.payments p LEFT JOIN mazadtn.users u ON u.id=p.winner_user_id WHERE u.id IS NULL;
  IF bad>0 THEN RAISE EXCEPTION 'FAIL intégrité référentielle rompue: %', bad; END IF;
  RAISE NOTICE 'OK anonymisation : PII masquée, tokens/secrets neutralisés, sinks OFF, intégrité FK préservée';
END $$;
SELECT u.email AS masked_email_example FROM mazadtn.users u LIMIT 1;
SELECT 'ANON_VERIFY_PASS' AS result;
