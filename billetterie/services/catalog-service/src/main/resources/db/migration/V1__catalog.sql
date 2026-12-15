CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TABLE venue (
    id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name    text NOT NULL,
    address text NOT NULL,
    city    text NOT NULL,
    UNIQUE (name, city)
);

CREATE TABLE event (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug             text NOT NULL UNIQUE,
    title            text NOT NULL,
    performer        text NOT NULL,
    category         text NOT NULL,
    description      text NOT NULL,
    duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
    featured         boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT event_category_check
        CHECK (category IN ('CONCERT', 'THEATRE', 'FESTIVAL', 'HUMOUR', 'OPERA', 'DANSE'))
);

CREATE TABLE performance (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id  uuid NOT NULL REFERENCES event (id) ON DELETE CASCADE,
    venue_id  uuid NOT NULL REFERENCES venue (id),
    starts_at timestamptz NOT NULL,
    UNIQUE (event_id, venue_id, starts_at)
);

CREATE INDEX performance_starts_at_idx ON performance (starts_at);
CREATE INDEX performance_venue_id_idx ON performance (venue_id);

CREATE TABLE price_tier (
    performance_id uuid NOT NULL REFERENCES performance (id) ON DELETE CASCADE,
    name           text NOT NULL,
    amount_cents   integer NOT NULL CHECK (amount_cents >= 0),
    PRIMARY KEY (performance_id, name)
);
