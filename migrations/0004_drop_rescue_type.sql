-- The rescues contract no longer has a type: it recorded membership of an
-- outside body, which the site does not mention.
ALTER TABLE rescues DROP COLUMN type;
