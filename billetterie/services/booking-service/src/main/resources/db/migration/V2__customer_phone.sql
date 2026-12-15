-- Téléphone facultatif du client, transmis à Stripe avec son nom et son e-mail.
ALTER TABLE booking ADD COLUMN customer_phone text;
