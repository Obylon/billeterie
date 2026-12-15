-- Une ligne par session Stripe Checkout ouverte pour une réservation.
-- L'e-mail n'est pas gardé : le service de réservation reste la référence.
CREATE TABLE payment (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_reference   text        NOT NULL,
    amount_cents        integer     NOT NULL CHECK (amount_cents > 0),
    status              text        NOT NULL CHECK (status IN ('PENDING', 'SUCCEEDED', 'EXPIRED', 'REFUNDED', 'DUPLICATE_REFUNDED')),
    checkout_session_id text        NOT NULL UNIQUE,
    payment_intent_id   text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    paid_at             timestamptz,
    refunded_at         timestamptz
);

-- Une réservation n'est payée qu'une fois : un second paiement réussi (deux onglets) est remboursé d'office.
CREATE UNIQUE INDEX payment_paid_once ON payment (booking_reference) WHERE status IN ('SUCCEEDED', 'REFUNDED');
CREATE INDEX payment_by_booking ON payment (booking_reference, created_at DESC);
