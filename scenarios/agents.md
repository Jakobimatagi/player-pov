# Coaches' own AI agents

A coach connects Claude, or any app that takes MCP connectors, and tells it to write plays. The agent works as that coach, on that coach's team, inside a much smaller set of rights.

| Part                | Where                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------- |
| Tools               | `src/agent`, built into the Edge Function `supabase/functions/mcp`                      |
| Sign-in             | Supabase Auth's OAuth server. The coach answers at `/oauth/consent` (`src/agents`)      |
| Lock, seats, saving | `supabase/migrations/20261231210000_agent_access.sql`, tests in `agent_access.test.sql` |
| Off switch          | **Team → Agents**, `/team/agents`                                                       |
| Address             | `https://www.schemehq.app/mcp` (a rewrite in `vercel.json` to the function)             |
| Typing a play       | **Play as text** on `/diagram`, for a browser agent or a coach who would rather type    |

## What a coach does, and how an agent does it

| Job                                         | Best way                                                 |
| ------------------------------------------- | -------------------------------------------------------- |
| See folders, plays and drawings             | Connector: `list_playbook`                               |
| Read a saved play                           | Connector: `get_play`                                    |
| Read a drawing                              | Connector: `get_drawing`                                 |
| See formations, built in and the team's own | Connector: `list_formations`                             |
| See the depth chart                         | Connector: `get_depth_chart`, by jersey number, no names |
| Write a new play                            | Connector: `check_play`, then `save_draft_play`          |
| Change a draft                              | Connector: `change_draft_play`                           |
| Fill in the 3 A's and 3 R's                 | Connector: `save_position_answers`                       |
| Draw in a folder                            | Browser: **Play as text**                                |
| Make, rename and fill folders               | Browser                                                  |
| Save a team formation                       | Browser                                                  |
| Build a scout pack                          | Browser                                                  |
| Edit the roster sheet and depth chart       | Browser                                                  |
| See who did their homework                  | Browser                                                  |
| Read a course                               | Browser                                                  |
| Publish or unpublish a play                 | The coach                                                |
| Assign plays or homework                    | The coach                                                |
| Invite, change or remove people             | The coach                                                |
| Delete plays or folders                     | The coach                                                |
| Pay or change the plan                      | The coach                                                |
| Judge a play in 3D                          | Not yet: nothing on that page says in words what happens |
| Chart from game film                        | Not yet: marks are drawn on a canvas over the picture    |

A browser agent uses the coach's own login, so the lock below does not hold it. Its own app asks the coach before it acts.

## What an agent can and can't reach

- An agent's token carries a `client_id`. Before every Data API request, `api_gate.check_request` refuses such a token unless the path is `/rpc/agent_*`. New tables and functions are closed to agents until someone names one `agent_*`.
- Stored files have their own policy, because Storage does not go through the Data API.
- The `billing`, `invite-member` and `admin-stats` functions each read the caller's team or role through the Data API first, so an agent's token should be refused there too. That is from reading the code: they could not run on the local copy this was built on, so try it with a real agent token during setup. **A new Edge Function that skips that step must refuse a token with a `client_id` itself.**
- The `agent_*` functions run as the coach, under the same row-level security as the app. They return no player names, notes or accounts. They save drafts only.
- The `mcp` function holds no service-role key.

## Setup, in this order

The order matters. With the OAuth server on and the lock missing, a connected agent could do everything its coach can.

1. Merge, and let the deploy apply the migration. Check the lock is there:

   ```sql
   select 'pgrst.db_pre_request=api_gate.check_request' = any (setconfig)
   from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
   where r.rolname = 'authenticator';
   ```

2. Build and deploy the function. `APP_URL` is already set for billing.

   ```bash
   npm run build:connector
   supabase secrets set MCP_URL=https://www.schemehq.app/mcp --project-ref bfaopibbbldsxvjprfdx
   supabase functions deploy mcp --project-ref bfaopibbbldsxvjprfdx --no-verify-jwt
   ```

3. In Supabase, under **Authentication → OAuth Server**: turn it on, set the authorization path to `/oauth/consent`, and allow dynamic client registration, which is how Claude introduces itself. The Site URL has to be `https://www.schemehq.app`.
4. In Vercel, set `VITE_AGENTS_ENABLED=true` and redeploy. The Agents tab and the consent page appear.
5. Give a coach a seat:

   ```sql
   insert into public.agent_seats (team_id, user_id, expires_at)
   values ('<team id>', '<coach user id>', null);
   ```

6. Connect from Claude and run the scenarios below.

To turn it all off: switch the OAuth server off first, then run `supabase/down/20261231210000_agent_access.sql`.

**If the app's API ever fails for everyone after step 1**, the check is the first thing to look at, since every request runs it: `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';` takes it out. Do that only with the OAuth server off.

## Scenario 1: connect and write a play

1. As a coach with a seat, open **Team → Agents**, copy the address, and add it in Claude as a custom connector.
2. Log in, check the page names `claude.ai`, and press **Allow**.
3. Ask: “In Scheme HQ, write Trips Flood from Gun Trips Right against Cover 3 and save it.”

**Expected:** the play is in the playbook as a draft with a link to it. Players don't see it until the coach publishes it.

## Scenario 2: what is refused

- Ask it to publish, delete or invite: it has no tool for that.
- Ask it to change a published play: refused, and it says to unpublish or save a copy.
- As a coach with no seat: it connects, and says agent access isn't turned on.
- As a player: the consent page says only coaches can connect an agent.

## Scenario 3: turn it off

Press **Disconnect** on **Team → Agents**, then ask the agent for anything.

**Expected:** it is refused right away, not when its token runs out, and it has to ask the coach again.

## Scenario 4: type a play

1. Open `/diagram`, press **Play as text**, and replace the text with:

   ```
   Offense: Gun Trips Right
   Z: post 12
   X: up 10, out 5
   LT: block up 1
   Defense: Cover 3 Shell
   ```

2. Press **Apply text to drawing**.

**Expected:** both sides are drawn, X's route bends, and Undo takes it all back in one step. A line that can't be read changes nothing and says which line and why.

## Not built yet

- Selling seats. `agent_seats` is filled by hand until there is a price.
- A limit on how many calls or plays an agent can make in a day.
- A mark in the playbook on plays an agent wrote. The version records it (`compiler_version = 'agent'`), and no page shows it.
