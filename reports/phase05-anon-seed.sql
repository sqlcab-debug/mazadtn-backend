CREATE SCHEMA IF NOT EXISTS mazadtn;
DROP TABLE IF EXISTS mazadtn.users CASCADE;
CREATE TABLE mazadtn.users (id UUID PRIMARY KEY, email TEXT, phone TEXT, phone_mobile TEXT, phone_landline TEXT,
  first_name TEXT, last_name TEXT, postal_address TEXT, email_verification_token TEXT, password_reset_token TEXT, phone_verification_code TEXT);
DROP TABLE IF EXISTS mazadtn.sellers CASCADE;
CREATE TABLE mazadtn.sellers (id UUID PRIMARY KEY, email TEXT, tax_id TEXT, manager_first_name TEXT, manager_last_name TEXT, address TEXT, tax_card_url TEXT);
DROP TABLE IF EXISTS mazadtn.payments CASCADE;
CREATE TABLE mazadtn.payments (id UUID PRIMARY KEY, winner_user_id UUID, winner_email TEXT, winner_name TEXT);
DROP TABLE IF EXISTS mazadtn.app_settings CASCADE;
CREATE TABLE mazadtn.app_settings (key TEXT PRIMARY KEY, value TEXT);
-- Seed PII réaliste
INSERT INTO mazadtn.users VALUES
 ('aaaaaaaa-0000-0000-0000-000000000001','ali.trabelsi@gmail.com','+21620111222','+21620111222','+21671222333','Ali','Trabelsi','12 rue de Tunis','tok-verif-1','tok-reset-1','123456'),
 ('aaaaaaaa-0000-0000-0000-000000000002','sonia.b@yahoo.fr','+21624999888',NULL,NULL,'Sonia','BenSalah','Sfax centre',NULL,NULL,NULL);
INSERT INTO mazadtn.sellers VALUES
 ('bbbbbbbb-0000-0000-0000-000000000001','contact@ste-sqlfm.tn','1699688/F','Mohamed','Miladi','Zone ind. Zarzis','https://media.mazadtn.com/uploads/documents/x.pdf');
INSERT INTO mazadtn.payments VALUES
 ('cccccccc-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000001','ali.trabelsi@gmail.com','Ali Trabelsi');
INSERT INTO mazadtn.app_settings VALUES
 ('brevo_api_key','xkeysib-REALSECRET123'),('email.enabled','true'),('sms.enabled','true'),('growth.externalCalls.enabled','false');
