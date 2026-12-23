-- A game's team names and jersey colours, set by the coach when loading it, so every coach on
-- the staff charts it with the same two colours (they split the players into the two teams).
-- The opponent's name is already in `opponent`. Colours are #rrggbb. Row access is unchanged:
-- the film table's existing policies cover the new columns.
-- Rollback (not applied by supabase db push): supabase/down/20261223153430_game_team_colors.sql

begin;

alter table public.film
  add column our_team text check (our_team is null or length(our_team) <= 80),
  add column our_color text check (our_color is null or our_color ~ '^#[0-9a-fA-F]{6}$'),
  add column their_color text check (their_color is null or their_color ~ '^#[0-9a-fA-F]{6}$');

commit;
