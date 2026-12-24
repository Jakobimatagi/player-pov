-- Rollback of 20261223153430_game_team_colors.sql.
begin;
alter table public.film
  drop column if exists our_team,
  drop column if exists our_color,
  drop column if exists their_color;
commit;
