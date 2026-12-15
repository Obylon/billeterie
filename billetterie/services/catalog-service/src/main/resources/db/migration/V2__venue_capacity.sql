-- Jauge de la salle : le nombre de places que le service de réservation peut vendre par représentation.
ALTER TABLE venue ADD COLUMN capacity integer NOT NULL DEFAULT 300 CHECK (capacity > 0);
