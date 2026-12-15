-- Les représentations appartiennent au catalogue : on ne garde que leur identifiant,
-- et une copie de ce qu'il faut pour afficher une réservation sans interroger le catalogue.

-- Places vendues par représentation. La jauge est recopiée du catalogue à chaque réservation.
CREATE TABLE performance_stock (
    performance_id uuid PRIMARY KEY,
    capacity       integer NOT NULL CHECK (capacity > 0),
    booked         integer NOT NULL DEFAULT 0 CHECK (booked >= 0)
);

CREATE TABLE booking (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reference      text NOT NULL UNIQUE,
    performance_id uuid NOT NULL,
    event_slug     text NOT NULL,
    event_title    text NOT NULL,
    starts_at      timestamptz NOT NULL,
    venue          text NOT NULL,
    city           text NOT NULL,
    customer_name  text NOT NULL,
    customer_email text NOT NULL,
    status         text NOT NULL CHECK (status IN ('CONFIRMED', 'CANCELLED')),
    total_cents    integer NOT NULL CHECK (total_cents >= 0),
    created_at     timestamptz NOT NULL DEFAULT now(),
    cancelled_at   timestamptz
);

CREATE INDEX booking_performance_id_idx ON booking (performance_id);
CREATE INDEX booking_customer_email_idx ON booking (lower(customer_email));

CREATE TABLE booking_line (
    booking_id       uuid NOT NULL REFERENCES booking (id) ON DELETE CASCADE,
    tier             text NOT NULL,
    quantity         integer NOT NULL CHECK (quantity > 0),
    unit_price_cents integer NOT NULL CHECK (unit_price_cents >= 0),
    PRIMARY KEY (booking_id, tier)
);
