-- Une réservation bloque ses places 15 minutes (PENDING) le temps du paiement en ligne.
-- Payée : CONFIRMED. Délai dépassé : EXPIRED, et les places reviennent en vente.
ALTER TABLE booking DROP CONSTRAINT booking_status_check;
ALTER TABLE booking ADD CONSTRAINT booking_status_check
    CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'));
ALTER TABLE booking ADD COLUMN expires_at timestamptz;
ALTER TABLE booking ADD COLUMN confirmed_at timestamptz;

-- Les réservations d'avant restent confirmées.
UPDATE booking SET confirmed_at = created_at WHERE status = 'CONFIRMED';

-- Le balayage des places bloquées ne lit que les réservations en attente.
CREATE INDEX booking_pending_expires_idx ON booking (expires_at) WHERE status = 'PENDING';
