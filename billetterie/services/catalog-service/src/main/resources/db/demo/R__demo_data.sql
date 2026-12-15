-- Jeu de démonstration : artistes, spectacles et salles sont fictifs.
-- Les dates partent du jour de la première installation.
-- Si ce fichier change, Flyway le rejoue : les spectacles déjà présents sont conservés tels quels.

INSERT INTO venue (name, address, city) VALUES
    ('La Verrière',            '12 quai des Fondeurs',       'Lyon'),
    ('Théâtre du Passage',     '4 rue des Trois-Clés',       'Paris'),
    ('Salle Ondine',           '88 boulevard du Canal',      'Paris'),
    ('Le Grand Hangar',        '1 allée des Docks',          'Nantes'),
    ('Opéra des Arcades',      '2 place des Arcades',        'Bordeaux'),
    ('Parc de la Citadelle',   'Esplanade de la Citadelle',  'Lille'),
    ('Le Petit Rideau',        '27 rue de la Lanterne',      'Marseille'),
    ('Halle aux Cordes',       '9 cours de la Corderie',     'Marseille')
ON CONFLICT (name, city) DO NOTHING;

UPDATE venue v SET capacity = c.capacity
FROM (VALUES
    ('La Verrière', 'Lyon', 650),
    ('Théâtre du Passage', 'Paris', 420),
    ('Salle Ondine', 'Paris', 280),
    ('Le Grand Hangar', 'Nantes', 900),
    ('Opéra des Arcades', 'Bordeaux', 1100),
    ('Parc de la Citadelle', 'Lille', 8000),
    ('Le Petit Rideau', 'Marseille', 90),
    ('Halle aux Cordes', 'Marseille', 350)
) AS c (name, city, capacity)
WHERE v.name = c.name AND v.city = c.city;

CREATE TEMP TABLE demo_event (
    slug text, title text, performer text, category text, duration integer, featured boolean,
    venue text, first_day integer, dates integer, every_days integer, hour time,
    low integer, high integer, description text
) ON COMMIT DROP;

INSERT INTO demo_event VALUES
('marees-hautes', 'Marées hautes', 'Nora Velin', 'CONCERT', 110, true, 'La Verrière', 9, 2, 1, '20:30', 3200, 5400,
 'Nora Velin revient avec dix morceaux écrits face à la mer. Un piano droit, deux batteries et une section de cordes installée au milieu du public.'),
('le-dernier-metro-fantome', 'Le Dernier Métro fantôme', 'Compagnie Les Aiguilleurs', 'THEATRE', 125, true, 'Théâtre du Passage', 4, 12, 2, '20:00', 1800, 4200,
 'Six voyageurs montent dans une rame qui n''est plus sur aucun plan. Une comédie noire où chaque station rejoue une décision qu''ils croyaient oubliée.'),
('grand-jour', 'Grand Jour', 'Vingt-deux artistes, trois scènes', 'FESTIVAL', 600, true, 'Parc de la Citadelle', 58, 3, 1, '14:00', 4500, 6900,
 'Trois jours de musique du début d''après-midi à minuit. La scène principale regarde la ville, la petite scène accueille les premiers concerts.'),
('tout-va-tres-bien', 'Tout va très bien', 'Ismaël Corto', 'HUMOUR', 80, true, 'Le Petit Rideau', 6, 5, 1, '21:00', 1900, 2900,
 'Ismaël Corto a tenu un an sans se plaindre. Il raconte ce que ça lui a coûté, et surtout ce que ça a coûté à ses voisins.'),
('la-nuit-des-miroirs', 'La Nuit des miroirs', 'Orchestre et chœur des Arcades', 'OPERA', 170, true, 'Opéra des Arcades', 21, 4, 3, '19:30', 2500, 12000,
 'Une reine fait recouvrir tous les miroirs du palais. Opéra en trois actes, chanté en français et surtitré, avec quatre-vingts interprètes sur scène.'),
('contrepoids', 'Contrepoids', 'Ballet Saillant', 'DANSE', 70, true, 'Le Grand Hangar', 14, 3, 1, '20:30', 2200, 3800,
 'Neuf interprètes reliés par des cordes et des poulies. Quand l''un tombe, un autre s''élève.'),
('neon-pastoral', 'Néon pastoral', 'Les Moissons électriques', 'CONCERT', 100, true, 'Le Grand Hangar', 27, 1, 1, '20:00', 2800, 3600,
 'Vielle à roue, boîtes à rythmes et chœurs à cinq voix. Le groupe joue son troisième album dans l''ordre, sans pause.'),
('la-visite', 'La Visite', 'Mise en scène d''Anouk Ferrand', 'THEATRE', 95, true, 'Salle Ondine', 17, 8, 3, '20:30', 1600, 3500,
 'Une agente immobilière fait visiter un appartement encore habité. Personne n''ose lui dire que l''annonce est une erreur.'),
('seule-en-tongs', 'Seule en tongs', 'Maud Pervenche', 'HUMOUR', 75, false, 'Salle Ondine', 3, 4, 7, '19:00', 1700, 2600,
 'Un GR, une tente prêtée et une très mauvaise lecture de carte. Le récit d''une randonnée qui devait durer deux jours.'),
('basse-continue', 'Basse continue', 'Trio Lanterne', 'CONCERT', 90, false, 'Théâtre du Passage', 11, 1, 1, '18:00', 1500, 2400,
 'Contrebasse, viole de gambe et électronique. Un programme qui va du XVIIe siècle à la semaine dernière.'),
('les-heures-creuses', 'Les Heures creuses', 'Collectif Minuit moins dix', 'THEATRE', 105, false, 'La Verrière', 12, 6, 1, '20:00', 1400, 3000,
 'La vie d''une station-service entre deux et cinq heures du matin, jouée en temps réel par quatre comédiens.'),
('quai-sonore', 'Quai sonore', 'Quatorze groupes sur les docks', 'FESTIVAL', 480, false, 'Le Grand Hangar', 73, 2, 1, '16:00', 3500, 5500,
 'Deux soirées dans les anciens docks, une programmation qui alterne rock, dub et musiques du littoral.'),
('le-jardin-de-cendre', 'Le Jardin de cendre', 'Maîtrise des Arcades', 'OPERA', 120, false, 'Opéra des Arcades', 40, 3, 2, '20:00', 2000, 9500,
 'Opéra de chambre pour sept voix et douze instruments, d''après un conte où les plantes gardent la mémoire des incendies.'),
('pas-de-cote', 'Pas de côté', 'Lina Osei et invités', 'DANSE', 60, false, 'Halle aux Cordes', 19, 2, 1, '20:00', 1500, 2800,
 'Un solo qui devient un duo, puis un groupe. Chaque soir, des danseurs amateurs de la ville rejoignent la pièce.'),
('rouge-gorge', 'Rouge-gorge', 'Sacha Lemoine', 'CONCERT', 95, false, 'Halle aux Cordes', 32, 2, 1, '20:30', 2600, 3900,
 'Une voix, une guitare baryton et beaucoup de silence. Sacha Lemoine joue pour la première fois en formation réduite.'),
('reunion-de-crise', 'Réunion de crise', 'Bastien Roque', 'HUMOUR', 85, false, 'La Verrière', 24, 3, 1, '20:30', 1800, 2700,
 'Vous êtes tous convoqués. Ordre du jour : la machine à café, la planète et le départ de Sylvie.')
;

INSERT INTO event (slug, title, performer, category, description, duration_minutes, featured)
SELECT slug, title, performer, category, description, duration, featured
FROM demo_event
ON CONFLICT (slug) DO NOTHING;

-- Seuls les spectacles sans représentation en reçoivent : rejouer le script ne crée pas de doublon.
INSERT INTO performance (event_id, venue_id, starts_at)
SELECT e.id, v.id,
       ((current_date + d.first_day + n * d.every_days) + d.hour) AT TIME ZONE 'Europe/Paris'
FROM demo_event d
JOIN event e ON e.slug = d.slug
JOIN venue v ON v.name = d.venue
CROSS JOIN LATERAL generate_series(0, d.dates - 1) AS n
WHERE NOT EXISTS (SELECT 1 FROM performance p WHERE p.event_id = e.id);

INSERT INTO price_tier (performance_id, name, amount_cents)
SELECT p.id, tier.name, tier.amount_cents
FROM demo_event d
JOIN event e ON e.slug = d.slug
JOIN performance p ON p.event_id = e.id
CROSS JOIN LATERAL (VALUES
    ('Tarif plein', d.high),
    ('Tarif réduit', d.low)
) AS tier (name, amount_cents)
ON CONFLICT (performance_id, name) DO NOTHING;
