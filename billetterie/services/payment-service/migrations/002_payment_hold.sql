-- Les places d'une réservation ne sont bloquées que 15 minutes : la session Stripe est fermée à l'échéance,
-- et un paiement arrivé trop tard (places déjà remises en vente) est remboursé d'office (LATE_REFUNDED).
ALTER TABLE payment DROP CONSTRAINT payment_status_check;
ALTER TABLE payment ADD CONSTRAINT payment_status_check
    CHECK (status IN ('PENDING', 'SUCCEEDED', 'EXPIRED', 'REFUNDED', 'DUPLICATE_REFUNDED', 'LATE_REFUNDED'));

-- E-mail du client : pour le prévenir d'un remboursement décidé par la tâche de fond, sans lui.
ALTER TABLE payment ADD COLUMN customer_email text;
-- Fin du blocage des places : la session Stripe est fermée à ce moment-là.
ALTER TABLE payment ADD COLUMN hold_expires_at timestamptz;
-- Quand le service de réservation a confirmé la réservation payée.
ALTER TABLE payment ADD COLUMN booking_confirmed_at timestamptz;

UPDATE payment SET booking_confirmed_at = paid_at WHERE status IN ('SUCCEEDED', 'REFUNDED');

-- Ce que la tâche de fond doit encore suivre.
CREATE INDEX payment_to_follow ON payment (created_at)
    WHERE status = 'PENDING' OR (status = 'SUCCEEDED' AND booking_confirmed_at IS NULL);
